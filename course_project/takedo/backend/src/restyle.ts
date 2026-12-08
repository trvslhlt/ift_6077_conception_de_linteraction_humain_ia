import {existsSync, readdirSync, readFileSync, renameSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import type {Snapshot, Track} from "../../shared/protocol.ts"
import {analyse, type DetectedKey} from "./analysis.ts"
import type {Catalog} from "./catalog.ts"
import {chordHits, parseKey, parseProgression} from "./compose.ts"
import {type Hit, hitOf} from "./generate.ts"
import {DrumRoles, expandPattern, type Knowledge, padRoleOf} from "./knowledge.ts"
import {effectsText, type Role, roleOf, type Space, type StyleEffect, type StyleEffects} from "./mixProfiles.ts"
import {playing} from "./blend.ts"
import {soundOf} from "./soundFit.ts"

// Style templates (2026-11-26, the producer: "the genre style directions should have much more strict defaults; randomly
// choosing instruments and melodies that should fit, piecemeal, is not working"). A style is one file in
// knowledge/style/: each part's exact sound, register, rhythm and level, the tempo range, the master's character, and the
// producer's rules learned from sessions. Applied by code as one unit: every playing part of a role the template has
// moves onto the template's sound, its notes carried over (moved by octaves into the register, chords held when the
// template says so), the old part fading out and parked; a part the style needs that the song lacks is written from the
// template (chords only: melodies aren't invented). Tempo and the master stay workers' pieces, with exact goals.

export const TemplateRoles = ["drums", "bass", "chords", "lead"] as const
export type TemplateRole = typeof TemplateRoles[number]
export type PartSpec = {
    sound?: string                              // a sound (soundfont or preset) its new track plays
    kit?: { name: string, pads: Array<{ role: string, sample: string }> }   // or a drum kit of samples (a Playfield)
    keep?: boolean                              // or the song's own part stays on its sound, only its tone and level glide
    // or one of openDAW's synths at these settings (2026-11-27, the producer: the early lofi sessions' bass as the default,
    // low attack, smooth, sustained and warm: their Cubed with the squelch taken out). A part already on that synth is
    // kept, its settings gliding there; else a new track on it plays the old part's notes. voice: a DX7 voice for a Tubular
    // ("SynprezFM_08/DL RHODES4", knowledge/dx7), loaded before the settings (2026-12-04, the producer's lofi pad); a part
    // already on a Tubular plays some other voice, so it isn't kept.
    synth?: { device: string, name: string, settings: Record<string, number>, voice?: string }
    phrase_bars?: number                        // lead: its phrase's length in bars (the harmony repeating under it)
    level_db?: number                           // the level it ends at (a keep without one stays where it is)
    range?: [number, number]                    // pitched parts: every note moved by octaves into it (chords as a whole)
    // hold: each chord rings until the next one (repeats merged); a bar of sixteenths ("..x...x...x...x."): each chord
    // (or a written bass's root) struck on its x's (X an accent, o an octave up), each hit hit_beats long (2026-12-05, the producer: reggae's guitar "should be muted and playing
    // on the 'and'": a skank, short stabs on the off-beat eighths).
    rhythm?: "hold" | "as played" | string
    hit_beats?: number
    velocity?: number                           // 0..1: every note at it (a soft attack)
    groove?: string                             // drums: a pattern entry
    add?: { major: string, minor: string }      // chords: the progression written when the song has no chords
    tone?: { low_cut: number, high_cut: number } // a high- and low-pass on the part (Hz; 20 and 20000 for none)
    heard?: boolean                             // its level and tone came from the producer's approval (learnPart)
    // The sound's own character, on its track after its role's chain (2026-12-06, the producer: "many of the issues i
    // hear in each template is that the sounds have no character (off the shelf midi sounds)"): a role's chain is one
    // for every part in it, a guitar and a pluck layer alike; this one is for this sound.
    effects?: StyleEffect[]
}
// A layer: a part every song in the style gets on top of its roles, written by code from the harmony (2026-12-04, the
// producer: "every style or genre should have default instruments and layers defined, then those can be deviated from
// as needed"). pad: the chords held in its range; arp: the chords' tones one at a time, rising, on the steps of a bar
// marked x in pattern (16 a bar).
export type Layer = PartSpec & { name: string, kind: "pad" | "arp", pattern?: string }
export type Template = { style: string, about: string, tempo: [number, number], parts: Partial<Record<TemplateRole, PartSpec>>,
    layers?: Layer[], master: string, space: Space, effects: StyleEffects,   // master: its character in words; space and effects: mixProfiles.ts
    key?: string }   // the key its chords are written in on a song with none to read ("D minor"; A minor when not given)

// The producer's rules, learned from their corrections in sessions (2026-11-26, the producer: apply them at once, but
// only corrections, never the experimental, exploratory combinations): knowledge/rules.json, for one style or every one
// (style null), about one role or the whole song (role null), with their words and the date.
// not_sound: the sound the correction rejected for that style and part (2026-11-26, the producer: "that harmonica sound is
// horrible for hip hop", the boombap template's Muted Trumpet; the rule alone left the template playing it next time).
export type Rule = { style: string | null, role: TemplateRole | null, text: string, said: string, date: string, not_sound?: string,
    layer?: string }   // a style's layer it's about (its name), the role then null
export const loadRules = (path: string): Rule[] =>
    existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { rules: Rule[] }).rules : []
export const rulesFor = (path: string, styles: ReadonlyArray<string>): Rule[] =>
    loadRules(path).filter(rule => rule.style === null || styles.includes(rule.style))
// A knowledge file written whole and then moved into place, so a crash or a reader never sees half of it.
const writeJson = (path: string, value: unknown): void => {
    const temporary = `${path}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`)
    renameSync(temporary, path)
}
// replacing: rules this one refines (learned earlier in the same session), removed.
export const addRule = (path: string, rule: Rule, replacing: ReadonlyArray<Rule> = []): void => {
    const same = (a: Rule, b: Rule) => a.style === b.style && a.role === b.role && a.layer === b.layer && a.text === b.text
    const rules = loadRules(path).filter(other => !same(other, rule) && !replacing.some(old => same(old, other)))
    writeJson(path, {rules: [...rules, rule]})
}
export const ruleLine = (rule: Rule): string =>
    `${rule.text} (${rule.style ?? "every style"}${rule.role !== null ? `, ${rule.role}` : ""}${rule.layer !== undefined ? `, the ${rule.layer} layer` : ""}; the producer, ${rule.date}: "${rule.said}")`

// A template part changed by the producer's approval of a fix ("much better"): the fields given, written at once.
// A layer as the producer approved it (2026-12-04: the lofi pad's fix, Bowed Glass with its top cut, was learned onto
// the template's chords, the Rhodes, there being no way to name a layer).
export const learnLayer = (dir: string, style: string, name: string, change: Partial<PartSpec>): string | null => {
    const path = join(dir, `${style}.json`)
    if (!existsSync(path)) {return `no template for ${style}`}
    const template = JSON.parse(readFileSync(path, "utf8")) as Template
    const layer = (template.layers ?? []).find(candidate => candidate.name.toLowerCase() === name.toLowerCase())
    if (layer === undefined) {return `the ${style} template has no layer ${name}; its layers are ${(template.layers ?? []).map(candidate => candidate.name).join(", ")}`}
    Object.assign(layer, change, change.level_db !== undefined || change.tone !== undefined ? {heard: true} : {})
    writeJson(path, template)
    return null
}

export const learnPart = (dir: string, style: string, role: TemplateRole, change: Partial<PartSpec>): string | null => {
    const path = join(dir, `${style}.json`)
    if (!existsSync(path)) {return `no template for ${style}`}
    const template = JSON.parse(readFileSync(path, "utf8")) as Template
    // A new sound replaces a kit or keeping the song's own part.
    const {kit: _kit, keep: _keep, synth: _synth, ...before} = template.parts[role] ?? {}
    template.parts[role] = {...(change.sound !== undefined ? before : template.parts[role] ?? {}), ...change,
        ...(change.level_db !== undefined || change.tone !== undefined ? {heard: true} : {})}
    const part = template.parts[role]!
    if (part.sound === undefined && part.kit === undefined && part.keep !== true && part.synth === undefined) {return `a new ${role} part needs its sound`}
    writeJson(path, template)
    return null
}

// A kit's groove as it plays now, by drum role (2026-12-08, session 75676e3b: the producer edited the jazz kit by hand, the
// ride's pattern moved to the closed hat, and asked to keep it): its playing region's hits, a pad's role by its sample's
// name (Playfield) or by General MIDI (a soundfont kit). The notes no role reads are named, not kept.
export const grooveOf = (track: Track, snapshot: Snapshot): { hits: Array<[number, string, number]>, beats: number, unread: number[] } | null => {
    const notes = partNotes(track, snapshot)
    if (notes === null) {return null}
    const content = track.device?.content
    const pads = content !== undefined && "pads" in content ? content.pads : null
    const roleOfNote = (pitch: number): string | null => pads !== null
        ? padRoleOf(pads.find(pad => pad.note === pitch)?.name ?? "")
        : Object.entries(DrumRoles).find(([, role]) => role.gm === pitch)?.[0] ?? null
    const unread = new Set<number>()
    const hits = notes.hits.flatMap(([beat, pitch, , velocity]): Array<[number, string, number]> => {
        const role = roleOfNote(pitch)
        if (role === null) {unread.add(pitch); return []}
        return [[Number(beat.toFixed(4)), role, Number(velocity.toFixed(2))]]
    }).sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]))
    return {hits, beats: notes.beats, unread: [...unread]}
}

// The producer's groove for a style, kept: a pattern of its own (knowledge/pattern/<style>-producer[-n].json, theirs by
// its checked field) and the template's drums on it, their sound or kit kept. Returns the pattern's key, or a problem.
export const learnGroove = (knowledgeDir: string, style: string, groove: { hits: Array<[number, string, number]>, beats: number },
                            said: string, session: string, date: string): string => {
    const path = join(knowledgeDir, "style", `${style}.json`)
    if (!existsSync(path)) {return `no template for ${style}`}
    const template = JSON.parse(readFileSync(path, "utf8")) as Template
    if (template.parts.drums === undefined) {return `the ${style} template has no drums`}
    let name = `${style}-producer`
    for (let n = 2; existsSync(join(knowledgeDir, "pattern", `${name}.json`)); n++) {name = `${style}-producer-${n}`}
    const key = `pattern/${name}`
    writeJson(join(knowledgeDir, "pattern", `${name}.json`), {key, kind: "pattern",
        summary: `${style} drums, ${groove.beats / 4} bars, the producer's own: kept from their hand edit ("${said}")`,
        tags: [style, "drums", "producer"], devices: [], links: template.parts.drums.groove === undefined ? [] : [template.parts.drums.groove],
        checked: {how: "heard", by: `the producer (session ${session})`, date}, sources: [],
        body: [`The producer's own groove for ${style}, kept as they edited it by hand.`],
        pattern: {type: "drums", beats: groove.beats, hits: groove.hits}})
    template.parts.drums = {...template.parts.drums, groove: key}
    writeJson(path, template)
    return key
}

export const loadTemplates = (dir: string): Map<string, Template> => {
    const templates = new Map<string, Template>()
    if (!existsSync(dir)) {return templates}
    for (const file of readdirSync(dir).filter(name => name.endsWith(".json"))) {
        const template = JSON.parse(readFileSync(join(dir, file), "utf8")) as Template
        templates.set(template.style, template)
    }
    return templates
}

// A template whose part plays a sound a rule rejects gets another (pick: the library's best for the role and style, never
// a rejected one); the template on disk stays as it is until the producer approves a fix (learnPart).
export const withoutRejected = (template: Template, rules: ReadonlyArray<Rule>,
                                pick: (role: TemplateRole, avoid: string[]) => string | null): Template => {
    const parts = {...template.parts}
    const notes: string[] = []
    for (const [role, spec] of Object.entries(parts) as Array<[TemplateRole, PartSpec]>) {
        const avoid = rules.filter(rule => rule.style === template.style && rule.role === role && rule.not_sound !== undefined)
            .map(rule => rule.not_sound!)
        if (spec.sound === undefined || !avoid.includes(spec.sound)) {continue}
        const other = pick(role, avoid)
        parts[role] = other === null ? {...spec, sound: undefined, keep: true} : {...spec, sound: other}
        notes.push(`its ${role} is ${other ?? "the song's own"}, never ${spec.sound} (the producer rejected it)`)
    }
    // A layer on a sound the producer rejected for it is left out (learn names a better one when they approve a fix).
    const layers = (template.layers ?? []).filter(layer => {
        const rejected = rules.some(rule => rule.style === template.style && rule.layer?.toLowerCase() === layer.name.toLowerCase() && rule.not_sound === layer.sound)
        if (rejected) {notes.push(`no ${layer.name} layer (the producer rejected ${layer.sound} for it)`)}
        return !rejected
    })
    // Its description names the old sound ("a muted trumpet phrase on top"), and the Team Lead tells the producer from it.
    return {...template, parts, layers, ...(notes.length > 0 ? {about: `${template.about}; but ${notes.join("; ")}`} : {})}
}

// A part of the template made on a new track: the edit, its old part (null: a new part), and the level it ends at.
// keep: no new track (code null): the old part itself glides to the tone and level.
export type Move = { role: TemplateRole | "layer", old: Track | null, name: string, code: string | null, says: string, level_db: number, handover: boolean,
    keep?: boolean, tone?: { low_cut: number, high_cut: number },
    // the song's other playing parts of its role, faded out and parked with old: one new part a role, not one each
    // (2026-12-07, session 9acbe0b3: "go to house" with two drum tracks and the pad, pianos, strings and vibes playing
    // made two 909 kits and four Bright Grand Pianos, 72 devices on, and the audio broke up for 3 s in every 5)
    also?: Track[],
    // a kept part's instrument settings to glide to (field paths), and the Revamp already on it to tone (its strip's)
    settings?: Array<{ param: string, value: number }>, revamp?: string }

// The bar (0: the first bar of the change) each move's new part enters on, over a change of overBars bars: about one a
// bar across all but its last two (two a bar over its first half put two parts, 9 effects and 9 sends on one bar line,
// and broke up for 0.6 s), drums, then bass, chords, lead and the layers, each fading in over the bars left, so all
// reach their level as the change ends (2026-12-07, the producer: a style's changes landed all at once; session 9f8aecd3:
// DnB's seven parts were made in one go and its 15 effects and 11 sends within 6 s, and the audio broke up as they
// landed; the producer: one part at a time makes the change easier for listeners to follow, too). A part kept on its
// own sound, or a change at once, starts on the first bar.
const EntryOrder: Record<Move["role"], number> = {drums: 0, bass: 1, chords: 2, lead: 3, layer: 4}
export const entryBars = (moves: ReadonlyArray<Move>, overBars: number): number[] => {
    const span = Math.max(Math.floor(overBars / 2), overBars - 2)
    const entering = moves.map((move, index) => ({move, index})).filter(({move}) => move.code !== null && !move.handover)
        .sort((a, b) => EntryOrder[a.move.role] - EntryOrder[b.move.role] || a.index - b.index)
    const bars = moves.map(() => 0)
    entering.forEach(({index}, nth) => {bars[index] = span === 0 || entering.length <= 1 ? 0 : Math.floor(nth * span / entering.length)})
    return bars
}

// What a template part's tracks are named: after its sound or kit, so a later restyle knows them ("Fretless Bass").
// Drums on a sound are named for their style too ("Funk Room Kit"): styles share a kit sound with different grooves.
export const partName = (spec: PartSpec, style?: string): string | null => {
    const sound = spec.sound?.split("/").pop()
    if (spec.kit !== undefined) {return spec.kit.name}
    if (spec.synth !== undefined) {return spec.synth.name}
    if (sound === undefined) {return null}
    return spec.groove !== undefined && style !== undefined ? `${style.charAt(0).toUpperCase()}${style.slice(1)} ${sound}` : sound
}
const named = (track: Track, name: string | null): boolean => name !== null && (track.name === name || track.name.startsWith(`${name} `))

// Chords: most of its onsets start three or more notes together.
export const stacked = (track: Track): boolean => {
    const notes = track.regions.flatMap(region => region.notes ?? [])
    if (notes.length === 0) {return true}
    const starts = new Map<string, number>()
    notes.forEach(([pos]) => starts.set(pos, (starts.get(pos) ?? 0) + 1))
    return [...starts.values()].filter(count => count >= 3).length / starts.size >= 0.5
}

// A part's role: the template's own part when it's named after that part's sound (a low Rhodes chord is still chords),
// else what it plays (mixProfiles.ts).
export const roleFor = (track: Track, template: Template): TemplateRole | null => {
    const own = TemplateRoles.find(role => {
        const spec = template.parts[role]
        return spec !== undefined && named(track, partName(spec, template.style))
    })
    if (own !== undefined) {return own}
    const role = roleOf(track)
    // A single line is the melody, whatever its track's name (2026-12-04: "Lo-fi Keys", Bach's melody, read as chords by
    // its name, was held as a Rhodes pad and every layer built from it).
    if (role === "chords" && !stacked(track)) {return "lead"}
    return role === "drums" ? "drums" : role === "bass" ? "bass" : role === "chords" || role === "pad" ? "chords" : role === "lead" ? "lead" : null
}

// A part's role for the style's space and effects: the template's own parts and layers by name, as it made them (a held
// chord wall low in the range read as a bass by its notes, 2026-12-04: shoegaze's fuzz guitar got the bass's compressor
// and none of its fuzz or reverb; an arpeggio layer read as the lead got the lead's echo); anything else read from the part.
export const templateRoles = (template: Template) => (track: Track): Role => {
    const part = TemplateRoles.find(role => {
        const spec = template.parts[role]
        return spec !== undefined && named(track, partName(spec, template.style))
    })
    if (part !== undefined) {return part}
    const layer = (template.layers ?? []).find(candidate => named(track, candidate.name))
    if (layer !== undefined) {return layer.kind === "pad" ? "pad" : "other"}
    return roleOf(track)
}

// A track's own chain in the template (PartSpec.effects): its part's or layer's, by name as it made them.
export const templateChains = (template: Template) => (track: Track): StyleEffect[] => {
    const part = TemplateRoles.map(role => template.parts[role]).find(spec => spec !== undefined && named(track, partName(spec, template.style)))
    return part?.effects ?? (template.layers ?? []).find(layer => named(track, layer.name))?.effects ?? []
}

// A lead for a song that has none (2026-12-04, the producer: "a lead should be added if one is missing and it should
// relate to other melodic elements that are already present"): a short motif over the song's own harmony, phrased in
// fours (a call, its answer, the call again, a held close), each note on the beat a tone of the chord sounding then,
// the nearest to the note before (so the line moves by small steps), the notes between the beats steps of the key.
const Call: Array<[number, number]> = [[0, 1], [1.5, 0.5], [2, 1], [3, 1]]
const Answer: Array<[number, number]> = [[0.5, 0.5], [1, 1], [2.5, 1.5]]
const Close: Array<[number, number]> = [[0, 1], [1, 3]]
const ScaleSteps: Record<"major" | "minor", number[]> = {major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10]}
// The template's key, for a song with none to read.
export const defaultKey = (template: Template): DetectedKey | null => {
    const key = parseKey(template.key ?? "A minor")
    return key === null ? null : {tonic: key.name.split(" ")[0], mode: key.mode, confidence: 0, runnerUp: ""}
}

// loopBeats: the phrase's length; the harmony (harmonyBeats long) repeats under it. A phrase of 8 bars or more is a
// first half and its varied repeat (2026-12-04, the producer: "double the length of the lead melody and vary the second
// half a little bit"): the first half's last bar holds open (a tone of the chord, not its root), the second half
// begins with the first half's call and answer again (retuned to the chords under them), then a new call and the close.
export const leadLine = (harmony: ReadonlyArray<Hit>, loopBeats: number, beatsPerBar: number, [low, high]: [number, number],
                         key: { tonic: string, mode: "major" | "minor" } | null, velocity = 0.7, harmonyBeats = loopBeats): Hit[] => {
    const onsets = [...new Set(harmony.map(([beat]) => beat))].sort((a, b) => a - b)
    if (onsets.length === 0 || low > high) {return []}
    const within = (beat: number) => harmonyBeats > 0 ? ((beat % harmonyBeats) + harmonyBeats) % harmonyBeats : beat
    const startOf = (beat: number) => [...onsets].reverse().find(onset => onset <= within(beat) + 1e-6) ?? onsets[onsets.length - 1]
    const chordAt = (beat: number): number[] => {
        const start = startOf(beat)
        return [...new Set(harmony.filter(hit => hit[0] === start).map(([, pitch]) => pitch % 12))]
    }
    const parsed = key === null ? null : parseKey(`${key.tonic} ${key.mode}`)
    const scale = parsed === null || key === null ? null : ScaleSteps[key.mode].map(step => (parsed.tonic + step) % 12)
    const inRange = (classes: ReadonlyArray<number>) => {
        const out: number[] = []
        for (let pitch = low; pitch <= high; pitch++) {if (classes.includes(pitch % 12)) {out.push(pitch)}}
        return out
    }
    const nearest = (candidates: number[], to: number, avoid?: number) => candidates
        .filter(pitch => pitch !== avoid || candidates.length === 1)
        .reduce((best, pitch) => Math.abs(pitch - to) < Math.abs(best - to) ? pitch : best, candidates.find(pitch => pitch !== avoid) ?? candidates[0])
    const scaleBeats = beatsPerBar / 4
    const bars = Math.max(1, Math.round(loopBeats / beatsPerBar))
    const hits: Hit[] = []
    let previous = Math.round(low + (high - low) * 0.6)
    let direction = 1
    const half = bars >= 8 ? Math.floor(bars / 2) : 0
    for (let bar = 0; bar < bars; bar++) {
        // The second half's start: the first half's call and answer again, each note moved to the nearest tone of the
        // chord under it now when it isn't one (an off-beat step stays if it's in the key).
        if (half > 0 && bar >= half && bar < half + 2) {
            const shift = half * beatsPerBar
            for (const [beat, pitch, length, hitVelocity] of hits.filter(hit => hit[0] >= (bar - half) * beatsPerBar - 1e-6 && hit[0] < (bar - half + 1) * beatsPerBar - 1e-6)) {
                const tones = inRange(chordAt(beat + shift))
                const fits = chordAt(beat + shift).includes(pitch % 12) || (!Number.isInteger((beat % beatsPerBar) / scaleBeats) && scale?.includes(pitch % 12))
                const moved = fits || tones.length === 0 ? pitch : nearest(tones, pitch)
                hits.push([beat + shift, moved, length, hitVelocity])
                previous = moved
            }
            continue
        }
        const open = half > 0 && bar === half - 1
        const shape = bars === 1 ? Call : bar % 4 === 3 || (bar === bars - 1 && bars % 4 !== 0 && bar % 2 === 1) ? Close : bar % 2 === 1 ? Answer : Call
        for (const [at, length] of shape) {
            const beat = bar * beatsPerBar + at * scaleBeats
            const onBeat = Number.isInteger(at)
            const tones = inRange(chordAt(beat))
            if (tones.length === 0) {continue}
            let pitch: number
            if (!onBeat && scale !== null) {
                // A step of the key from the note before, the way the line is going.
                const steps = inRange(scale)
                const next = direction > 0 ? steps.find(candidate => candidate > previous) : [...steps].reverse().find(candidate => candidate < previous)
                pitch = next ?? nearest(tones, previous)
            } else if (shape === Close && at > 0) {
                // The close lands on the chord's root when it can.
                const root = harmony.filter(hit => hit[0] === startOf(beat))
                    .reduce((lowest, hit) => hit[1] < lowest ? hit[1] : lowest, 127) % 12
                // The first half's close holds open instead: another tone of the chord.
                const landing = open ? tones.filter(tone => tone % 12 !== root) : inRange([root])
                pitch = nearest(landing.length > 0 ? landing : tones, previous)
            } else {
                pitch = nearest(tones, previous + direction * 2, previous)
            }
            if (pitch >= high - 2) {direction = -1} else if (pitch <= low + 2) {direction = 1} else if (Math.abs(pitch - previous) > 4) {direction = -direction}
            previous = pitch
            hits.push([beat, pitch, length * scaleBeats, velocity])
        }
    }
    return hits
}

// Notes moved by octaves into a range: a chord (notes starting together) as a whole, so its shape stays.
export const intoRange = (hits: ReadonlyArray<Hit>, [low, high]: [number, number]): Hit[] => {
    const groups = new Map<number, Hit[]>()
    hits.forEach(hit => groups.set(hit[0], [...groups.get(hit[0]) ?? [], hit]))
    return [...groups.values()].flatMap(group => {
        const pitches = group.map(([, pitch]) => pitch)
        let shift = 0
        while (Math.min(...pitches) + shift < low) {shift += 12}
        while (Math.max(...pitches) + shift > high && Math.min(...pitches) + shift - 12 >= low) {shift -= 12}
        return group.map(([beat, pitch, beats, velocity]): Hit => [beat, Math.max(0, Math.min(127, pitch + shift)), beats, velocity])
    }).sort((a, b) => a[0] - b[0] || a[1] - b[1])
}

// Chords held: each chord rings until the next different one (a repeat of the same chord merges into it), the last
// until the loop's end.
export const held = (hits: ReadonlyArray<Hit>, loopBeats: number): Hit[] => {
    const onsets = [...new Set(hits.map(([beat]) => beat))].sort((a, b) => a - b)
    const chordAt = (beat: number) => hits.filter(hit => hit[0] === beat).map(([, pitch]) => pitch).sort((a, b) => a - b).join(",")
    const starts = onsets.filter((beat, index) => index === 0 || chordAt(beat) !== chordAt(onsets[index - 1]))
    return starts.flatMap((beat, index) => {
        const end = index + 1 < starts.length ? starts[index + 1] : loopBeats
        return hits.filter(hit => hit[0] === beat).map(([, pitch, , velocity]): Hit => [beat, pitch, Number((end - beat - 0.05).toFixed(4)), velocity])
    })
}

// Chords (or a bass line) struck on sixteenths (x a hit, X an accent, o a hit an octave up: a disco bass's octaves),
// a bar or more of them: each held note re-struck on the steps it spans, each hit `length` beats long (a reggae skank:
// "..x...x...x...x.", 0.25; a house bass on the off-beats: "..x...x...x...x.").
export const onRhythm = (hits: ReadonlyArray<Hit>, loopBeats: number, pattern: string, length: number): Hit[] =>
    held(hits, loopBeats).flatMap(([beat, pitch, beats, velocity]): Hit[] => {
        const out: Hit[] = []
        for (let step = Math.ceil(beat * 4 - 1e-6); step / 4 < beat + beats; step++) {
            const mark = pattern[step % pattern.length]
            if (mark === "x" || mark === "X" || mark === "o") {
                out.push([step / 4 || 0, mark === "o" ? Math.min(127, pitch + 12) : pitch, length, mark === "X" ? Math.min(1, Math.round((velocity + 0.2) * 100) / 100) : velocity])
            }
        }
        return out
    })
export const isRhythm = (rhythm: string | undefined): rhythm is string => rhythm !== undefined && /^[xXo.]+$/.test(rhythm) && /[xo]/i.test(rhythm)

// A bass line under a harmony: each bar its lowest note (sounding at the bar's start, else first played in it), moved
// by octaves to the bottom of the range, held until it changes.
export const roots = (hits: ReadonlyArray<Hit>, loopBeats: number, beatsPerBar: number, [low]: [number, number]): Hit[] => {
    const bars = Math.max(1, Math.ceil(loopBeats / beatsPerBar))
    const lowest = (bar: number): number | null => {
        const start = bar * beatsPerBar
        const sounding = hits.filter(([beat, , beats]) => beat <= start && beat + beats > start)
        const inBar = hits.filter(([beat]) => beat >= start && beat < start + beatsPerBar)
        const pitches = (sounding.length > 0 ? sounding : inBar).map(([, pitch]) => pitch)
        return pitches.length === 0 ? null : Math.min(...pitches)
    }
    const line: Hit[] = []
    let last: number | null = null
    for (let bar = 0; bar < bars; bar++) {
        const pitch: number | null = lowest(bar) ?? last
        if (pitch === null) {continue}
        const placed = low + (((pitch - low) % 12) + 12) % 12
        const end = Math.min(loopBeats, (bar + 1) * beatsPerBar)
        const previous = line.at(-1)
        if (previous !== undefined && previous[1] === placed && previous[0] + previous[2] + 0.05 >= bar * beatsPerBar) {
            previous[2] = Number((end - previous[0] - 0.05).toFixed(4))
        } else {
            line.push([bar * beatsPerBar, placed, Number((end - bar * beatsPerBar - 0.05).toFixed(4)), 0.7])
        }
        last = pitch
    }
    return line
}

// Chords for a melody, a bar each (2026-12-04, session bbb6b0ee: a melody alone made lofi got the template's own
// progression, or its own notes held as "chords", and every layer copied the melody): the key's seventh chord whose tones
// cover most of the bar's notes, by how long they sound (the 7th counts less); a tie keeps the last chord, else the
// earlier in the key's list (the tonic first). The progression, one chord a bar, for chordHits.
const Diatonic = {major: ["Imaj7", "IVmaj7", "vi7", "V7", "ii7", "iii7"], minor: ["i7", "VImaj7", "iv7", "v7", "IIImaj7", "VII7"]}
export const harmonize = (melody: ReadonlyArray<Hit>, loopBeats: number, beatsPerBar: number, key: { tonic: string, mode: "major" | "minor" }): string | null => {
    const parsed = parseProgression({progression: Diatonic[key.mode].map(numeral => `${numeral}:4`).join(" "), key: `${key.tonic} ${key.mode}`,
        voicing: "close", register: "mid", rhythm: "hold"})
    if (typeof parsed === "string") {return null}
    const bars = Math.max(1, Math.ceil(loopBeats / beatsPerBar))
    const chosen: number[] = []
    for (let bar = 0; bar < bars; bar++) {
        const [start, end] = [bar * beatsPerBar, (bar + 1) * beatsPerBar]
        const weights = new Map<number, number>()
        melody.forEach(([beat, pitch, beats]) => {
            const heard = Math.min(end, beat + beats) - Math.max(start, beat)
            if (heard > 0) {weights.set(pitch % 12, (weights.get(pitch % 12) ?? 0) + heard)}
        })
        const score = (index: number): number => [...weights].reduce((sum, [pc, weight]) => {
            const at = parsed[index].classes.indexOf(pc)
            return sum + (at < 0 ? -0.5 * weight : at === 3 ? 0.6 * weight : weight)
        }, 0)
        const last = chosen.at(-1)
        let best = last ?? 0
        parsed.forEach((_, index) => {if (score(index) > score(best) + 1e-9) {best = index}})
        chosen.push(weights.size === 0 && last !== undefined ? last : best)
    }
    return chosen.map(index => `${Diatonic[key.mode][index]}:${beatsPerBar}`).join(" ")
}

// The harmony's tones one at a time, rising through the range, on the bar's steps marked x (16 a bar): at each step the
// chord sounding then (else the last one), its pitch classes laid out upward from the range's bottom.
export const arpeggio = (hits: ReadonlyArray<Hit>, loopBeats: number, beatsPerBar: number, [low, high]: [number, number], pattern: string): Hit[] => {
    const steps = [...pattern].map((mark, index) => mark === "x" ? index : -1).filter(index => index >= 0)
    const step = beatsPerBar / pattern.length
    const out: Hit[] = []
    let chord: number[] = [], turn = 0
    for (let bar = 0; bar * beatsPerBar < loopBeats; bar++) {
        for (const index of steps) {
            const beat = bar * beatsPerBar + index * step
            if (beat >= loopBeats) {break}
            const classes = [...new Set(hits.filter(([start, , beats]) => start <= beat && start + beats > beat).map(([, pitch]) => pitch % 12))]
            if (classes.length > 0) {
                const tones = classes.map(pc => low + ((pc - low) % 12 + 12) % 12).sort((a, b) => a - b)
                chord = [...tones, ...tones.map(tone => tone + 12)].filter(tone => tone <= high)
            }
            if (chord.length === 0) {continue}
            out.push([Number(beat.toFixed(4)), chord[turn % chord.length], Number((step * 1.8).toFixed(4)), 0.5])
            turn++
        }
    }
    return out
}

// A part's notes as it plays now: the hits of its playing region and the region's loop length in beats.
const partNotes = (track: Track, snapshot: Snapshot): { hits: Hit[], beats: number } | null => {
    const bpb = snapshot.timeline.signature[0]
    const region = playing(track, snapshot)
    if (region === null || region.notes === undefined || region.notes.length === 0) {return null}
    const at = (pos: string) => hitOf([pos, 0, 0, 0], bpb)[0]
    const beats = region.loop !== null ? region.loop * bpb : Math.max(bpb, at(region.to) - at(region.from))
    return {hits: region.notes.map(note => hitOf(note, bpb)).filter(([beat]) => beat < beats), beats}
}

// The song's harmony as it plays now, for a part written over it by code (a pad asked for, coordinator.ts addPad): a
// playing part that stacks chords, else chords fitted to a playing single line in the song's key. Null when there's none.
export const harmonyOf = (snapshot: Snapshot): { hits: Hit[], beats: number } | null => {
    const bpb = snapshot.timeline.signature[0]
    const playing = snapshot.tracks.filter(track => track.kind === "notes" && !track.mix.mute && track.mix.volume > -59.5
        && roleOf(track) !== "drums" && track.device?.drums !== true)
    for (const track of playing.filter(stacked)) {
        const notes = partNotes(track, snapshot)
        if (notes !== null) {return notes}
    }
    const key = analyse(snapshot).key
    if (key === null) {return null}
    for (const track of [...playing.filter(track => roleOf(track) === "lead"), ...playing.filter(track => roleOf(track) !== "lead" && roleOf(track) !== "bass")]) {
        const notes = partNotes(track, snapshot)
        const progression = notes === null ? null : harmonize(notes.hits, notes.beats, bpb, key)
        if (progression === null) {continue}
        const written = chordHits({progression, key: `${key.tonic} ${key.mode}`, voicing: "open", register: "mid", rhythm: "hold"}, bpb)
        if (typeof written !== "string") {return written}
    }
    return null
}

// The level a sound ends at: the producer's own (a kept sound's tuning), else the template's.
// A part's level in the style's mix: the template's when it gives one (2026-12-04: a kept sound's library level, its
// audition level heard alone, -6 by default, had overridden the template for 57 parts, shoegaze's guitar wall at -6 for
// its -12 and four kits at 0 dB), else a kept sound's library level, else -10.
export const levelOf = (knowledge: Knowledge, spec: PartSpec): number => {
    if (spec.level_db !== undefined) {return spec.level_db}
    const entry = spec.sound === undefined ? null : knowledge.library?.entry(spec.sound)
    return entry?.verdict === "kept" ? entry.tuning.level_db : -10
}

// The moves a template makes on the project as it is (a full snapshot, with notes), and what it leaves alone.
export const restyleMoves = (template: Template, snapshot: Snapshot, knowledge: Knowledge, catalog: Catalog, fading: boolean,
                             leaveOut: ReadonlyArray<string> = []): { moves: Move[], left: string[], bars: number | null } | string => {
    const bpb = snapshot.timeline.signature[0]
    const moves: Move[] = [], left: string[] = []
    // On a song with nothing in it, every part spans the song: the lead's phrase, the harmony's if longer (2026-12-05, the
    // producer: "the drums should run throughout most of the lofi song"; the 808 was one bar, the chords, bass and pad
    // four, under an eight-bar lead). Null otherwise: a part goes where the song's parts are (knowledge.ts, defaultSpan).
    // Known before any part is made: a kit with no notes yet is replaced first.
    let song: number | null = null
    const chords = template.parts.chords, lead = template.parts.lead
    if (snapshot.tracks.every(track => track.regions.length === 0) && chords?.add !== undefined) {
        const key = analyse(snapshot).key ?? defaultKey(template)
        const written = key === null ? null : chordHits({progression: chords.add[key.mode], key: `${key.tonic} ${key.mode}`, voicing: "open", register: "mid", rhythm: "hold"}, bpb)
        const leading = lead !== undefined && lead.keep !== true && !leaveOut.some(out => out.toLowerCase() === "lead")
        if (written !== null && typeof written !== "string") {song = Math.max(Math.ceil(written.beats / bpb), leading ? lead.phrase_bars ?? 0 : 0)}
    }
    // hits: pitched notes, or for a kit [beat, role, beats, velocity] with the role in the pitch's place.
    const made = (role: TemplateRole | "layer", old: Track | null, notes: { hits: Array<[number, number, number, number]> | Array<[number, string, number, number]>, beats: number },
                  layer?: Layer): string | null => {
        const spec: PartSpec = layer ?? template.parts[role as TemplateRole]!
        // Named after its sound, so a later restyle (and soundFit) knows what it plays: "Fretless Bass", "Lofi 808".
        const base = layer?.name ?? partName(spec, template.style)!
        const taken = snapshot.tracks.filter(other => named(other, base)).length + moves.filter(move => move.name.startsWith(base)).length
        const name = taken === 0 ? base : `${base} ${taken + 1}`
        // A layer at its template level: a kept sound's library level (-6, any sound's default) put the 2026-12-04 lofi
        // pad and kalimba above the drums and bass.
        const level = layer !== undefined ? layer.level_db ?? -20 : levelOf(knowledge, spec)
        // Every part fades in over the bars given, the drums too (2026-11-26, the producer: the lofi drums jumped in), a
        // part the song lacked as well.
        const handover = !fading
        const tone = spec.tone !== undefined ? {tone: spec.tone} : {}
        const spans = song === null ? {} : {from_bar: 1, bars: Math.max(song, Math.ceil(notes.beats / bpb))}
        const plan = spec.synth !== undefined
            ? knowledge.synth({device: spec.synth.device, settings: spec.synth.settings, voice: spec.synth.voice, name, start_db: handover ? level : -60, ...tone,
                notes: {notes: notes.hits, loop_bars: Math.max(1, Math.ceil(notes.beats / bpb)), ...spans}}, snapshot)
            : spec.kit !== undefined
            ? knowledge.kit({name, pads: spec.kit.pads, volume_db: handover ? level : -60, ...tone,
                notes: {hits: notes.hits.map(([beat, role, , velocity]) => [beat, role, velocity]), beats: notes.beats, ...spans}}, snapshot)
            : knowledge.soundfont({sound: spec.sound, name, start_db: handover ? level : -60, ...tone, placed: layer !== undefined || spec.range !== undefined,
                notes: {notes: notes.hits, loop_bars: Math.max(1, Math.ceil(notes.beats / bpb)), ...spans}}, snapshot)
        if (typeof plan === "string") {return `${layer?.name ?? role}: ${plan}`}
        moves.push({role, old, name, code: plan.code, says: plan.says, level_db: level, handover})
        return null
    }
    // The template's kit on its groove, in place of the song's drums or (old null) where it has none.
    const drums = (old: Track | null): string | null => {
        const spec = template.parts.drums!
        if (spec.kit !== undefined) {
            const entry = knowledge.get([spec.groove!])[0]
            const view = entry !== undefined && "pattern" in entry ? entry.pattern : undefined
            const pattern = view === undefined ? undefined : expandPattern(view)
            if (pattern === undefined || typeof pattern === "string" || pattern.type !== "drums") {return `drums: ${spec.groove} isn't a drum pattern`}
            return made("drums", old, {hits: pattern.hits.map(([beat, drum, velocity]): [number, string, number, number] => [beat, drum, 0.25, velocity]), beats: pattern.beats})
        }
        const kit = {...(old ?? {}), ref: "new", name: spec.sound, device: {key: "Soundfont", name: spec.sound, enabled: true}} as Track
        const groove = knowledge.patternHits(spec.groove!, kit, {}, bpb)
        if (typeof groove === "string") {return `drums: ${groove}`}
        return made("drums", old, {hits: groove.hits, beats: groove.beats})
    }
    // A part faded to silence and not parked isn't playing (2026-12-04, restart scenario: the backend restarted mid
    // crossfade, so the old TR-808 reached -60 dB but was never parked, and "keep going" replaced it with a second
    // kit). Not the template's own parts and layers, which fade in from silence.
    const ours = (track: Track) => TemplateRoles.some(role => template.parts[role] !== undefined && named(track, partName(template.parts[role]!, template.style)))
        || (template.layers ?? []).some(layer => named(track, layer.name))
    const playingParts = snapshot.tracks.filter(track => track.kind === "notes" && !track.mix.mute && (track.mix.volume > -59.5 || ours(track)))
    const covered = new Set<TemplateRole>()
    let melody: { hits: Hit[], beats: number } | null = null
    let harmony: { hits: Hit[], beats: number } | null = null, rootLine: { hits: Hit[], beats: number } | null = null
    for (const track of playingParts) {
        // The style's own layer (below), not a part to restyle.
        if ((template.layers ?? []).some(layer => named(track, layer.name))) {continue}
        const role = roleFor(track, template)
        const spec = role === null ? undefined : template.parts[role]
        if (role === null || spec === undefined) {left.push(`${track.ref} ${track.name}: ${role ?? roleOf(track)} isn't in the ${template.style} template`); continue}
        // A pitched track with nothing playing covers nothing: the template writes that part (2026-12-05: an ambient song
        // from a project whose regions were cleared kept its empty Cubed as the bass, and got no bass line). A kit with no
        // notes is the drums' to replace (below).
        if (role !== "drums" && spec.keep !== true && partNotes(track, snapshot) === null) {left.push(`${track.ref} ${track.name}: no notes playing`); continue}
        // A role already made new from another part: this one fades out with that part, no second new track.
        const making = moves.find(move => move.role === role && move.code !== null && move.old !== null)
        if (making !== undefined) {
            making.also = [...making.also ?? [], track]
            left.push(`${track.ref} ${track.name}: fading out with ${making.old!.name}, the template's ${role} is one part`)
            continue
        }
        covered.add(role)
        if (role === "chords" && harmony === null) {harmony = partNotes(track, snapshot)}
        if (role === "lead" && melody === null) {melody = partNotes(track, snapshot)}
        // The song's own part kept (or already on the template's synth): its tone, level and settings glide there, once.
        const onSynth = spec.synth !== undefined && spec.synth.voice === undefined && track.device?.key === spec.synth.device
        if (spec.keep === true || onSynth) {
            // Toned already: its Revamp's low-pass where the template puts it (every part has a flat strip Revamp now,
            // 2026-11-27: "a Revamp on it means it's done" skipped every kept bass, and the lofi bass stayed acid).
            const revamp = track.effects.find(effect => effect.key === "Revamp")
            const lowPass = revamp?.params?.find(param => param.ref.endsWith(".lowPass/frequency"))?.value
            if (spec.tone !== undefined && typeof lowPass === "number" && lowPass <= spec.tone.high_cut * 1.05) {left.push(`${track.ref} ${track.name}: kept, already toned`); continue}
            const settings = onSynth ? Object.entries(spec.synth!.settings).map(([param, value]) => ({param, value})) : []
            moves.push({role, old: track, name: track.name, code: null, keep: true, handover: !fading, level_db: spec.level_db ?? track.mix.volume,
                says: `${track.name} kept on its own sound${settings.length > 0 ? `, set as ${spec.synth!.name}` : ""}${spec.tone !== undefined ? `, low-passed to ${spec.tone.high_cut} Hz` : ""}`,
                ...(spec.tone !== undefined ? {tone: spec.tone} : {}), ...(settings.length > 0 ? {settings} : {}), ...(revamp?.ref !== undefined ? {revamp: revamp.ref} : {})})
            continue
        }
        // Drums by their name only: the same kit sound on another style's groove isn't this style's drums.
        if ((role !== "drums" && spec.sound !== undefined && soundOf(track, catalog, knowledge.library)?.sound === spec.sound) || named(track, partName(spec, template.style))) {
            left.push(`${track.ref} ${track.name}: already the template's ${partName(spec, template.style)}`)
            continue
        }
        if (role === "drums") {
            if (spec.groove === undefined) {left.push(`${track.ref} ${track.name}: the template has no groove`); continue}
            const problem = drums(track)
            if (problem !== null) {return problem}
            continue
        }
        const notes = partNotes(track, snapshot)
        if (notes === null) {left.push(`${track.ref} ${track.name}: no notes playing`); continue}
        let hits = spec.range === undefined ? notes.hits : intoRange(notes.hits, spec.range)
        if (spec.rhythm === "hold") {hits = held(hits, notes.beats)}
        if (isRhythm(spec.rhythm)) {hits = onRhythm(hits, notes.beats, spec.rhythm, spec.hit_beats ?? 0.25)}
        if (spec.velocity !== undefined) {hits = hits.map(([beat, pitch, beats]): Hit => [beat, pitch, beats, spec.velocity!])}
        const problem = made(role, track, {hits, beats: notes.beats})
        if (problem !== null) {return problem}
    }
    // Chords the style needs and the song lacks, in its key.
    if (!covered.has("chords") && chords?.add !== undefined) {
        // A song with no notes has no key to read: the template's (2026-12-04, session 2826ccf5: "create a song in the lofi
        // style" made only the drums, the rest left to workers, after the style's mix, so without its effects).
        const key = analyse(snapshot).key ?? defaultKey(template)
        if (key === null) {
            left.push("chords: no key to write them in")
        } else {
            const progression = (melody === null ? null : harmonize(melody.hits, melody.beats, bpb, key)) ?? chords.add[key.mode]
            const written = chordHits({progression, key: `${key.tonic} ${key.mode}`, voicing: "open", register: "mid",
                rhythm: chords.rhythm === "hold" || isRhythm(chords.rhythm) ? "hold" : "x.......x.......", velocity: chords.velocity}, bpb)
            if (typeof written === "string") {return `chords: ${written}`}
            const struck = isRhythm(chords.rhythm) ? onRhythm(written.hits, written.beats, chords.rhythm, chords.hit_beats ?? 0.25) : written.hits
            // The bass under it from its roots (a voiced chord's lowest note isn't its root: voice leading inverts it).
            const parsed = parseProgression({progression, key: `${key.tonic} ${key.mode}`, voicing: "close", register: "low", rhythm: "hold"})
            let beat = 0
            harmony = written
            rootLine = typeof parsed === "string" ? null : {beats: written.beats, hits: parsed.map((chord): Hit => {
                const hit: Hit = [beat, 36 + (chord.bass ?? chord.root) % 12, chord.beats, 0.7]
                beat += chord.beats
                return hit
            })}
            const problem = made("chords", null, {hits: chords.range === undefined ? struck : intoRange(struck, chords.range), beats: written.beats})
            if (problem !== null) {return problem}
        }
    }
    // The parts the style is made of that the song lacks, written by code with the rest (2026-12-04, the producer, on a
    // melody alone made lofi: "it took way too long for changes to come in... lofi should have a set of instruments and
    // sounds etc. ready to go"; the template made only the Rhodes, and workers wrote the drums and bass, the beat whole
    // only after 2.5 minutes). Drums: the template's kit on its groove; bass: the harmony's lowest note each bar, held.
    if (!covered.has("drums") && template.parts.drums?.groove !== undefined) {
        const problem = drums(null)
        if (problem !== null) {return problem}
    }
    const bass = template.parts.bass
    if (!covered.has("bass") && bass !== undefined && bass.keep !== true) {
        const under = rootLine ?? harmony
        if (under === null) {
            left.push("bass: no harmony to write it from")
        } else {
            // On the template's rhythm when it gives one (an off-beat house bass, a funk line's sixteenths), else held.
            const line = roots(under.hits, under.beats, bpb, bass.range ?? [33, 57])
            const struck = isRhythm(bass.rhythm) ? onRhythm(line, under.beats, bass.rhythm, bass.hit_beats ?? 0.25) : line
            const problem = made("bass", null, {hits: bass.velocity === undefined ? struck : struck.map(([beat, pitch, beats]): Hit => [beat, pitch, beats, bass.velocity!]), beats: under.beats})
            if (problem !== null) {return problem}
        }
    }
    // A lead the style has and the song lacks, from the harmony now in place (the song's chords, or the template's).
    if (!covered.has("lead") && lead !== undefined && lead.keep !== true && !leaveOut.some(out => out.toLowerCase() === "lead")) {
        if (harmony === null) {
            left.push("lead: no harmony to write it from")
        } else {
            const phrase = Math.max(harmony.beats, (lead.phrase_bars ?? 0) * bpb)
            const line = leadLine(harmony.hits, phrase, bpb, lead.range ?? [60, 84], analyse(snapshot).key ?? defaultKey(template), lead.velocity ?? 0.7, harmony.beats)
            if (line.length > 0) {
                const problem = made("lead", null, {hits: line, beats: phrase})
                if (problem !== null) {left.push(`lead: left out, ${problem.replace(/^[^:]*: /, "")}`)}
            }
        }
    }
    // The style's layers, each once (one named for it already there is kept), unless left out.
    for (const layer of template.layers ?? []) {
        if (leaveOut.some(out => layer.name.toLowerCase().includes(out.toLowerCase()) || layer.kind === out.toLowerCase())) {left.push(`${layer.name}: left out`); continue}
        if (snapshot.tracks.some(track => named(track, layer.name))) {left.push(`${layer.name}: already there`); continue}
        if (harmony === null) {left.push(`${layer.name}: no harmony to write it from`); continue}
        const range = layer.range ?? [55, 79]
        let hits = layer.kind === "pad" ? held(intoRange(harmony.hits, range), harmony.beats) : arpeggio(harmony.hits, harmony.beats, bpb, range, layer.pattern ?? "x.x.x.x.x.x.x.x.")
        if (layer.velocity !== undefined) {hits = hits.map(([beat, pitch, beats]): Hit => [beat, pitch, beats, layer.velocity!])}
        // A layer that can't be made (its sound rejected in the producer's library) is left out, not the whole style
        // (2026-12-04: shoegaze's Halo Pad, rejected, stopped every part, and the Team Lead said they were moving).
        const problem = made("layer", null, {hits, beats: harmony.beats}, layer)
        if (problem !== null) {left.push(`${layer.name}: left out, ${problem.replace(/^[^:]*: /, "")}`)}
    }
    return {moves, left, bars: song}
}

const chainText = (effects: ReadonlyArray<StyleEffect> | undefined): string =>
    effects === undefined || effects.length === 0 ? "" : `, its own character: ${effects.map(effect => `${effect.says} (${effect.device})`).join(", ")}`
// The template as the Team Lead and workers read it: its parts, master and the producer's rules.
export const templateText = (template: Template, rules: ReadonlyArray<Rule>): string => [
    `${template.style}: ${template.about}. Tempo ${template.tempo[0]}–${template.tempo[1]} BPM.`,
    ...TemplateRoles.flatMap(role => {
        const spec = template.parts[role]
        return spec === undefined ? [] : [`${role}: ${spec.keep ? "the song's own part, kept" : spec.synth !== undefined ? `${spec.synth.name} (${spec.synth.device}: ${Object.entries(spec.synth.settings).map(([path, value]) => `${path} ${value}`).join(", ")}; a part already on ${spec.synth.device} is kept and set so)` : spec.kit !== undefined ? `${spec.kit.name} (${spec.kit.pads.map(pad => pad.sample).join(", ")})` : spec.sound}${spec.tone ? `, low cut ${spec.tone.low_cut} Hz, high cut ${spec.tone.high_cut} Hz` : ""}${spec.groove ? `, groove ${spec.groove}` : ""}${spec.range ? `, notes ${spec.range[0]}–${spec.range[1]}` : ""}${spec.rhythm === "hold" ? ", chords held" : isRhythm(spec.rhythm) ? `, ${role === "bass" ? "notes" : "chords"} struck on ${spec.rhythm}, each ${spec.hit_beats ?? 0.25} beats long` : ""}${chainText(spec.effects)}`]
    }),
    ...(template.layers ?? []).map(layer => `layer ${layer.name}: ${layer.sound ?? layer.synth?.name}, ${layer.kind === "pad" ? "the chords held" : `the chords' tones rising on ${layer.pattern}`}, notes ${(layer.range ?? [55, 79]).join("–")}${chainText(layer.effects)}`),
    `master: ${template.master}`,
    `space: ${template.space.summary}`,
    `effects (by code, once the parts are in): ${effectsText(template.effects)}`,
    ...rules.map(rule => `the producer's rule: ${ruleLine(rule)}`)
].join("\n")
