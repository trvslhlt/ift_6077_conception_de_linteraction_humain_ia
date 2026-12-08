import {strict as assert} from "node:assert"
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {describe, it} from "node:test"
import {Genres, type Note, type Snapshot} from "../../shared/protocol.ts"
import {DelayTimes, effectSteps, isReverb, ownEcho, ownReverb, roleOf, type Space, styleSteps} from "./mixProfiles.ts"
import {genresIn} from "./soundStyles.ts"
import {type CatalogParameter, loadCatalog} from "./catalog.ts"
import {loadKnowledge} from "./knowledge.ts"
import {addRule, arpeggio, grooveOf, learnGroove, entryBars, harmonize, held, onRhythm, intoRange, roleFor, stacked, leadLine, learnPart, levelOf, loadRules, loadTemplates, restyleMoves, rulesFor, templateChains, templateRoles, TemplateRoles, withoutRejected, type Move} from "./restyle.ts"
import {loadSamples} from "./samples.ts"

// Style templates (restyle.ts) on the lofi scenario's starting project (01_good_base: a TR-808 loop and a Cubed acid line,
// E minor, 119 BPM). Run from backend/: node --test src/restyle.test.ts

const Takedo = join(import.meta.dirname, "..", "..")
const catalog = loadCatalog(join(Takedo, "catalog", "devices.json"), join(Takedo, "catalog", "generated.json"))
const samples = loadSamples(join(Takedo, "samples"))
const knowledge = loadKnowledge(join(Takedo, "knowledge"), catalog, () => {}, samples)
const templates = loadTemplates(join(Takedo, "knowledge", "style"))
const base = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "good-base.json"), "utf8")) as Snapshot

describe("style templates", () => {
    it("bring a style's new parts in about one a bar across all but the change's last two, drums first (2026-12-07, session 9f8aecd3)", () => {
        const move = (role: Move["role"], code: string | null = "x", handover = false): Move => ({role, old: null, name: role, code, says: "", level_db: -10, handover})
        const moves = [move("layer"), move("lead"), move("chords"), move("bass"), move("drums"), move("layer"), move("layer"), move("bass", null)]
        assert.deepEqual(entryBars(moves, 8), [3, 2, 1, 0, 0, 4, 5, 0], "drums, bass, chords, lead, layers; a kept part at once")
        assert.deepEqual(entryBars(moves, 16), [8, 6, 4, 2, 0, 10, 12, 0], "spread wider over a slower change")
        assert.deepEqual(entryBars(moves, 0), moves.map(() => 0), "at once: every part on the first bar")
        assert.deepEqual(entryBars([move("drums", "x", true), move("bass")], 8), [0, 0], "a handover (no fade) isn't staggered")
    })
    it("name sounds that exist, and grooves and progressions that write", () => {
        assert.ok(templates.size >= 2)
        for (const template of templates.values()) {
            for (const role of TemplateRoles) {
                const spec = template.parts[role]
                if (spec === undefined) {continue}
                assert.equal([spec.sound, spec.kit, spec.keep, spec.synth].filter(given => given !== undefined).length, 1, `${template.style} ${role}: a sound, a kit, a synth or keep`)
                if (spec.sound !== undefined) {assert.notEqual(samples.sound(spec.sound), null, `${template.style} ${role}: no sound ${spec.sound}`)}
                spec.kit?.pads.forEach(pad => assert.notEqual(samples.find(pad.sample), null, `${template.style} ${role}: no sample ${pad.sample}`))
                if (spec.groove !== undefined) {assert.ok(knowledge.applicable().some(line => line.key === spec.groove) || knowledge.get([spec.groove])[0] !== undefined)}
            }
            assert.ok((template.layers ?? []).length >= 2, `${template.style}: its default layers`)
            for (const layer of template.layers ?? []) {
                assert.equal([layer.sound, layer.synth].filter(given => given !== undefined).length, 1, `${template.style} ${layer.name}: a sound or a synth`)
                if (layer.sound !== undefined) {assert.notEqual(samples.sound(layer.sound), null, `${template.style} ${layer.name}: no sound ${layer.sound}`)}
                if (layer.synth?.voice !== undefined) {
                    const [cartridge, name] = layer.synth.voice.split("/")
                    assert.ok(knowledge.voices()[cartridge]?.includes(name), `${template.style} ${layer.name}: no DX7 voice ${layer.synth.voice}`)
                }
                assert.ok(layer.kind === "pad" || /^[x.]{16}$/.test(layer.pattern ?? ""), `${template.style} ${layer.name}: a pattern of 16 steps`)
            }
            assert.ok(template.tempo[0] < template.tempo[1])
        }
    })
    it("put each part at the template's level, not the sound library's audition level", () => {
        const shoegaze = templates.get("shoegaze")!
        assert.equal(knowledge.library?.entry("GeneralUser GS/Distortion Guitar")?.verdict, "kept")
        assert.equal(levelOf(knowledge, shoegaze.parts.chords!), -12)
        assert.equal(levelOf(knowledge, {sound: "GeneralUser GS/Distortion Guitar"}), knowledge.library!.entry("GeneralUser GS/Distortion Guitar")!.tuning.level_db)
    })
    it("play no sound the producer rejected in their library (2026-12-04: shoegaze's Halo Pad stopped the whole style)", () => {
        for (const template of templates.values()) {
            const sounds = [...TemplateRoles.map(role => template.parts[role]?.sound), ...(template.layers ?? []).map(layer => layer.sound)]
            for (const sound of sounds.filter((given): given is string => given !== undefined)) {
                assert.notEqual(knowledge.library?.entry(sound)?.verdict, "rejected", `${template.style}: ${sound} is rejected in the sound library`)
            }
        }
    })
    it("are the styles everything else knows: the protocol's, a mix profile each, found in the producer's words", () => {
        assert.deepEqual([...templates.keys()].sort(), [...Genres].sort())
        for (const template of templates.values()) {
            assert.ok(template.space?.summary && template.space.roles.drums !== undefined && DelayTimes.includes(template.space.delay.time), `${template.style}: no space`)
            assert.ok((template.effects.master ?? []).length > 0, `${template.style}: no master effects`)
            assert.deepEqual(genresIn(`make it ${template.style}`), [template.style])
        }
        assert.deepEqual(genresIn("turn it into r&b"), ["rnb"])
        assert.deepEqual(genresIn("a lo-fi hip hop beat"), ["lofi", "boombap"])
    })
    it("arpeggiates the chord sounding at each marked step, rising through the range", () => {
        // C major over bar 1, A minor over bar 2; steps on each beat.
        const chords: [number, number, number, number][] = [[0, 60, 4, 0.5], [0, 64, 4, 0.5], [0, 67, 4, 0.5], [4, 57, 4, 0.5], [4, 60, 4, 0.5], [4, 64, 4, 0.5]]
        const out = arpeggio(chords, 8, 4, [60, 76], "x...x...x...x...")
        assert.deepEqual(out.map(([beat]) => beat), [0, 1, 2, 3, 4, 5, 6, 7])
        assert.deepEqual(out.slice(0, 4).map(([, pitch]) => pitch), [60, 64, 67, 72])
        assert.ok(out.slice(4).every(([, pitch]) => [0, 4, 9].includes(pitch % 12)), "bar 2 plays A minor's tones")
        assert.ok(out.every(([, pitch]) => pitch >= 60 && pitch <= 76))
        assert.deepEqual(arpeggio([], 8, 4, [60, 76], "x...x...x...x..."), [])
    })
    it("reads a part's role by what it plays: a single line is the lead, whatever its name", () => {
        const lofi = templates.get("lofi")!
        const bass = base.tracks.find(track => track.ref === "t2")!
        const line = {...bass, name: "Lo-fi Keys", regions: bass.regions.map(region => ({...region,
            notes: (region.notes ?? []).map(([pos, pitch, length, velocity]) => [pos, pitch + 24, length, velocity] as Note)}))}
        assert.equal(stacked(line), false)
        assert.equal(roleFor(line, lofi), "lead")
        assert.equal(roleFor(bass, lofi), "bass")
        assert.equal(roleFor(base.tracks.find(track => track.ref === "t1")!, lofi), "drums")
        const chords = {...line, regions: line.regions.map(region => ({...region, notes: (region.notes ?? []).flatMap(([pos, pitch, length, velocity]) =>
            [0, 4, 7].map(above => [pos, pitch + above, length, velocity] as Note))}))}
        assert.equal(stacked(chords), true)
        assert.equal(roleFor(chords, lofi), "chords")
    })
    it("moves notes by octaves into a range, a chord as a whole", () => {
        assert.deepEqual(intoRange([[0, 76, 1, 0.5], [0, 79, 1, 0.5], [1, 28, 1, 0.5]], [50, 74]),
            [[0, 64, 1, 0.5], [0, 67, 1, 0.5], [1, 52, 1, 0.5]])
    })
    it("strikes held notes on a rhythm of sixteenths: x a hit, X an accent, o an octave up (a disco bass)", () => {
        assert.deepEqual(onRhythm([[0, 36, 3.95, 0.7]], 4, "x.o.X...", 0.25),
            [[0, 36, 0.25, 0.7], [0.5, 48, 0.25, 0.7], [1, 36, 0.25, 0.9], [2, 36, 0.25, 0.7], [2.5, 48, 0.25, 0.7], [3, 36, 0.25, 0.9]])
    })
    it("holds chords until the next different one, repeats merged", () => {
        const choppy: Array<[number, number, number, number]> = [[0, 60, 0.25, 0.8], [0, 64, 0.25, 0.8], [1, 60, 0.25, 0.8], [1, 64, 0.25, 0.8], [4, 62, 0.25, 0.8], [4, 65, 0.25, 0.8]]
        assert.deepEqual(held(choppy, 8), [[0, 60, 3.95, 0.8], [0, 64, 3.95, 0.8], [4, 62, 3.95, 0.8], [4, 65, 3.95, 0.8]])
    })
    it("takes the good base to lofi: an 808 kit fading in, the song's own bass kept and warmed, held Rhodes chords added", () => {
        const made = restyleMoves(templates.get("lofi")!, base, knowledge, catalog, true)
        assert.equal(typeof made, "object", String(made))
        if (typeof made === "string") {return}
        const byRole = Object.fromEntries(made.moves.map(move => [move.role, move]))
        assert.equal(byRole.drums.old?.name, "TR-808")
        assert.match(byRole.drums.says, /Lofi 808: a new kit track/)
        assert.ok(!byRole.drums.handover)
        assert.match(byRole.drums.code!, /"volume_db":-60/)
        assert.match(byRole.drums.code!, /"lowPass\/frequency":6000/)
        assert.equal(byRole.bass.old?.name, "Cubed")
        assert.ok(byRole.bass.keep)
        assert.equal(byRole.bass.code, null)
        assert.deepEqual(byRole.bass.tone, {low_cut: 30, high_cut: 600})
        assert.equal(byRole.chords.old, null)
        assert.match(byRole.chords.says, /Chorused Tine EP/)
        // The chords held (each at least a bar) and soft.
        const notesOf = (code: string) => (JSON.parse(code.split("\n")[0].replace(/^const args = /, "").replace(/;$/, "")).notes.notes) as Array<[number, number, number, number]>
        assert.ok(notesOf(byRole.chords.code!).every(([, pitch, beats, velocity]) => pitch >= 50 && pitch <= 74 && beats >= 3.9 && velocity === 0.45))
        assert.deepEqual(made.moves.map(move => move.name).sort(), ["Chorused Tine EP", "Cubed", "Lofi 808", "Lofi Kalimba", "Lofi Pad", "Vibraphone"])
        // The song had no lead: the style's, a line over the Rhodes chords (each note on the beat one of the chord's tones).
        const chordNotes = notesOf(byRole.chords.code!)
        const lead = notesOf(byRole.lead.code!)
        assert.equal(byRole.lead.old, null)
        assert.ok(lead.length >= 8, JSON.stringify(lead))
        assert.ok(lead.filter(([beat]) => Number.isInteger(beat)).every(([beat, pitch]) => {
            const start = Math.max(...chordNotes.map(([at]) => at).filter(at => at <= beat))
            return chordNotes.filter(([at]) => at === start).some(([, tone]) => tone % 12 === pitch % 12)
        }), JSON.stringify(lead))
        // The layers from the harmony: the pad the chords held in its range, the kalimba their tones on its steps.
        const layers = made.moves.filter(move => move.role === "layer")
        assert.ok(layers.every(move => move.old === null && !move.handover))
        const padNotes = notesOf(layers.find(move => move.name === "Lofi Pad")!.code!)
        // In its range, held; the producer's FM Rhodes (2026-12-04 review): the DX7 voice loaded, their tremolo on it.
        assert.ok(padNotes.every(([, pitch, beats, velocity]) => pitch >= 55 && pitch <= 79 && beats >= 3.9 && velocity === 0.4), JSON.stringify(padNotes))
        const pad = layers.find(move => move.name === "Lofi Pad")!.code!
        assert.match(pad, /"factory":"Tubular"/)
        assert.match(pad, /"voice":\[\d+,/)
        assert.match(pad, /"lfo\/amDepth":61/)
        const kalimba = notesOf(layers.find(move => move.name === "Lofi Kalimba")!.code!)
        assert.ok(kalimba.length > 4 && kalimba.every(([beat, pitch]) => [0, 1.5, 3].includes(beat % 4) && pitch >= 64 && pitch <= 86), JSON.stringify(kalimba))
        const sparse = restyleMoves(templates.get("lofi")!, base, knowledge, catalog, true, ["arp"])
        if (typeof sparse === "string") {assert.fail(sparse)}
        assert.deepEqual(sparse.moves.filter(move => move.role === "layer").map(move => move.name), ["Lofi Pad"], "a layer left out")
    })
    it("gives a melody alone the style's whole set at once: the kit, a bass on the chords' roots, the chords, all fading in", () => {
        // 2026-12-04, the producer: "it took way too long for changes to come in... lofi should have a set of instruments
        // and sounds etc. ready to go" (a melody alone: the template made only the Rhodes, workers the rest).
        const lead = structuredClone(base)
        lead.tracks = [lead.tracks[1]]
        lead.tracks[0] = {...lead.tracks[0], name: "Lead", instrument: "Soundfont", device: {key: "Soundfont", name: "Flute", enabled: true}}
        lead.tracks[0].regions[0].notes = lead.tracks[0].regions[0].notes!.map(([pos, pitch, length, velocity]) => [pos, pitch + 36, length, velocity])
        const made = restyleMoves(templates.get("lofi")!, lead, knowledge, catalog, true)
        if (typeof made === "string") {assert.fail(made)}
        const byRole = Object.fromEntries(made.moves.map(move => [move.role, move]))
        assert.deepEqual(Object.keys(byRole).sort(), ["bass", "chords", "drums", "layer", "lead"])
        assert.ok(made.moves.every(move => !move.handover && /"(volume_db|start_db)":-60/.test(move.code!)), "every part fades in")
        assert.equal(byRole.drums.old, null)
        assert.match(byRole.drums.says, /Lofi 808: a new kit track/)
        assert.equal(byRole.bass.name, "Lofi Bass")
        const notesOf = (code: string) => (JSON.parse(code.split("\n")[0].replace(/^const args = /, "").replace(/;$/, "")).notes.notes) as Array<[number, number, number, number]>
        // The chords fitted to the melody a bar at a time (harmonize), the bass on their roots: C under VImaj7, D under VII7.
        assert.deepEqual(notesOf(byRole.bass.code!).map(([beat, pitch]) => [beat, pitch]), [[0, 36], [4, 38]])
        assert.equal(byRole.lead.old?.name, "Lead", "the melody stays the melody, on the lead's sound")
        const alone = structuredClone(base)
        alone.tracks = [alone.tracks[1]]
        const kept = restyleMoves(templates.get("lofi")!, alone, knowledge, catalog, true)
        if (typeof kept === "string") {assert.fail(kept)}
        assert.deepEqual(kept.moves.map(move => move.role).sort(), ["bass", "chords", "drums", "layer", "layer", "lead"], "a song with its bass and no drums gets the kit, and a lead")
        // An empty song (2026-12-04, session 2826ccf5: "create a song in the lofi style" made only the drums): the whole
        // set, the chords in the template's key.
        const empty = structuredClone(base)
        empty.tracks = []
        const fresh = restyleMoves(templates.get("lofi")!, empty, knowledge, catalog, false)
        if (typeof fresh === "string") {assert.fail(fresh)}
        assert.deepEqual(fresh.moves.map(move => move.role).sort(), ["bass", "chords", "drums", "layer", "layer", "lead"], "an empty song gets the whole set")
        // Each part spanning the song, the lead's eight bars (2026-12-05: the 808 was one bar, the drums silent after it).
        assert.equal(fresh.bars, 8)
        assert.ok(fresh.moves.every(move => /"from_bar":1,"bars":8\b/.test(move.code ?? "")), fresh.moves.map(move => `${move.role}: ${/"bars":\d+/.exec(move.code ?? "")?.[0]}`).join(", "))
        assert.equal(kept.bars, null, "a song with parts: they go where its parts are")
        // Its tracks there but their notes cleared (2026-12-05: the empty Cubed was taken as the bass, and no bass was written).
        const cleared = structuredClone(base)
        cleared.tracks = cleared.tracks.map(track => ({...track, regions: [], name: track.ref === "t2" ? "Acid Bass" : track.name}))
        const filled = restyleMoves(templates.get("ambient")!, cleared, knowledge, catalog, false)
        if (typeof filled === "string") {assert.fail(filled)}
        assert.ok(filled.moves.some(move => move.role === "bass" && move.code !== null && !move.keep), filled.moves.map(move => move.says).join("; "))
        // A General MIDI kit kept an octave down in the producer's library (the Room Kit) still plays its drums: a
        // kit's notes are never moved (2026-12-05: reggae's one drop came out an octave low, on other drums).
        const reggae = restyleMoves(templates.get("reggae")!, empty, knowledge, catalog, false)
        if (typeof reggae === "string") {assert.fail(reggae)}
        const kitCode = reggae.moves.find(move => move.role === "drums")?.code ?? ""
        const pitches = [...kitCode.matchAll(/\[\d+(?:\.\d+)?,(\d+),[\d.]+,[\d.]+\]/g)].map(match => Number(match[1]))
        assert.ok(pitches.length > 0 && pitches.includes(36) && pitches.every(pitch => pitch >= 35), JSON.stringify(pitches))
        // The skank (2026-12-05, the producer: "muted and playing on the 'and'"): short stabs on the off-beat eighths only,
        // in F major (King Tubby, Augustus Pablo: "make it a little more positive").
        const skank = reggae.moves.find(move => move.role === "chords")?.code ?? ""
        const strokes = [...skank.matchAll(/\[(\d+(?:\.\d+)?),(\d+),([\d.]+),[\d.]+\]/g)].map(match => [Number(match[1]), Number(match[2]), Number(match[3])])
        assert.ok(strokes.length >= 16 && strokes.every(([beat, , beats]) => beat % 1 === 0.5 && beats === 0.25), JSON.stringify(strokes.slice(0, 6)))
        // The bass where the template's range puts it, not an octave under it again (Finger Bass is kept an octave down).
        const low = [...(reggae.moves.find(move => move.role === "bass")?.code ?? "").matchAll(/\[\d+(?:\.\d+)?,(\d+),[\d.]+,[\d.]+\]/g)].map(match => Number(match[1]))
        assert.ok(low.length > 0 && low.every(pitch => pitch >= 28 && pitch <= 45), JSON.stringify(low))
        assert.ok(strokes.some(([, pitch]) => pitch % 12 === 5) && strokes.every(([, pitch]) => [0, 2, 4, 5, 7, 9, 10].includes(pitch % 12)), "F major")
        // Its kit track still there with no notes (scenario lofi-empty): replaced first, on the same span.
        const kitLeft = structuredClone(base)
        kitLeft.tracks = base.tracks.map(track => ({...track, regions: []}))
        const replaced = restyleMoves(templates.get("lofi")!, kitLeft, knowledge, catalog, false)
        if (typeof replaced === "string") {assert.fail(replaced)}
        assert.ok(replaced.moves.every(move => /"from_bar":1,"bars":8\b/.test(move.code ?? "")), replaced.moves.map(move => `${move.role}: ${/"bars":\d+/.exec(move.code ?? "")?.[0]}`).join(", "))
    })
    it("writes a lead over the harmony: a motif phrased in fours, chord tones on the beats, the key between, in range", () => {
        // Am7 for two bars, Fmaj7 for two, in A minor.
        const harmony: [number, number, number, number][] = [...[57, 60, 64, 67].map(pitch => [0, pitch, 8, 0.5] as [number, number, number, number]),
            ...[53, 57, 60, 64].map(pitch => [8, pitch, 8, 0.5] as [number, number, number, number])]
        const line = leadLine(harmony, 16, 4, [60, 79], {tonic: "A", mode: "minor"}, 0.6)
        assert.ok(line.length >= 10 && line.every(([, pitch, , velocity]) => pitch >= 60 && pitch <= 79 && velocity === 0.6), JSON.stringify(line))
        const tones = (beat: number) => beat < 8 ? [9, 0, 4, 7] : [5, 9, 0, 4]
        assert.ok(line.filter(([beat]) => Number.isInteger(beat)).every(([beat, pitch]) => tones(beat).includes(pitch % 12)), JSON.stringify(line))
        assert.ok(line.every(([, pitch]) => [9, 11, 0, 2, 4, 5, 7].includes(pitch % 12)), "in A minor")
        // Bar 1 the call, bar 3 the call again: the same rhythm; bar 4 closes on a held note, F's root.
        const rhythm = (bar: number) => line.filter(([beat]) => beat >= bar * 4 && beat < bar * 4 + 4).map(([beat, , beats]) => [beat - bar * 4, beats])
        assert.deepEqual(rhythm(0), rhythm(2))
        const last = line[line.length - 1]
        assert.ok(last[2] >= 3 && last[1] % 12 === 5, JSON.stringify(last))
        // Small steps: no leap wider than a sixth.
        assert.ok(line.slice(1).every(([, pitch], at) => Math.abs(pitch - line[at][1]) <= 9), JSON.stringify(line.map(([, pitch]) => pitch)))
        // Eight bars over the four-bar harmony (2026-12-04, the producer: "double the length of the lead melody and vary
        // the second half a little bit"): the first half held open (bar 4 not on F's root), the second half beginning
        // with the first half's call and answer, closing on the root.
        const long = leadLine(harmony, 32, 4, [60, 79], {tonic: "A", mode: "minor"}, 0.6, 16)
        const notes = (bar: number) => long.filter(([beat]) => beat >= bar * 4 && beat < bar * 4 + 4).map(([beat, pitch, beats]) => [beat - bar * 4, pitch, beats])
        assert.deepEqual(notes(4), notes(0), "bar 5 is bar 1 again")
        assert.deepEqual(notes(5), notes(1), "bar 6 is bar 2 again")
        assert.ok(notes(3).at(-1)![1] % 12 !== 5, `the first half ends open: ${JSON.stringify(notes(3))}`)
        assert.equal(long.at(-1)![1] % 12, 5, "the second half closes on F's root")
        assert.ok(long.filter(([beat]) => Number.isInteger(beat)).every(([beat, pitch]) => tones(beat % 16).includes(pitch % 12)), JSON.stringify(long))
    })
    it("fits chords to a melody a bar at a time, from the key's seventh chords", () => {
        const twinkle = [[0, 60, 1], [1, 60, 1], [2, 67, 1], [3, 67, 1], [4, 69, 1], [5, 69, 1], [6, 67, 2], [8, 65, 1], [9, 65, 1], [10, 64, 1], [11, 64, 1],
            [12, 62, 1], [13, 62, 1], [14, 60, 2]].map(([beat, pitch, beats]): [number, number, number, number] => [beat, pitch, beats, 0.8])
        assert.equal(harmonize(twinkle, 16, 4, {tonic: "C", mode: "major"}), "Imaj7:4 vi7:4 IVmaj7:4 ii7:4")
    })
    it("takes a single line for the melody whatever its name, a stack of notes for chords", () => {
        const keys = structuredClone(base)
        keys.tracks = [{...keys.tracks[1], name: "Lo-fi Keys", instrument: "Soundfont", device: {key: "Soundfont", name: "Piano", enabled: true}}]
        keys.tracks[0].regions[0].notes = keys.tracks[0].regions[0].notes!.map(([pos, pitch, length, velocity]) => [pos, pitch + 24, length, velocity])
        const made = restyleMoves(templates.get("lofi")!, keys, knowledge, catalog, true)
        if (typeof made === "string") {assert.fail(made)}
        assert.equal(made.moves.find(move => move.old?.name === "Lo-fi Keys")?.role, "lead")
        assert.ok(made.moves.some(move => move.role === "chords" && move.old === null), "chords written for it")
    })
    it("gives lofi the early sessions' bass: a Cubed kept and set so, any other bass a new Cubed playing its notes", () => {
        const kept = restyleMoves(templates.get("lofi")!, base, knowledge, catalog, true)
        if (typeof kept === "string") {assert.fail(kept)}
        const cubed = kept.moves.find(move => move.role === "bass")!
        assert.ok(cubed.keep && cubed.code === null)
        assert.deepEqual(Object.fromEntries((cubed.settings ?? []).map(({param, value}) => [param, value])),
            {waveform: 0, cutoff: 0.28, resonance: 0.05, envMod: 0.2, decay: 0.6, accent: 0.4})
        const finger = structuredClone(base)
        finger.tracks[1] = {...finger.tracks[1], name: "Finger Bass", instrument: "Soundfont", device: {key: "Soundfont", name: "Finger Bass", enabled: true}}
        const made = restyleMoves(templates.get("lofi")!, finger, knowledge, catalog, true)
        if (typeof made === "string") {assert.fail(made)}
        const bass = made.moves.find(move => move.role === "bass")!
        assert.equal(bass.name, "Lofi Bass")
        assert.equal(bass.old?.name, "Finger Bass")
        assert.match(bass.code!, /"factory":"Cubed"/)
        assert.match(bass.code!, /"cutoff":0\.28/)
        assert.match(bass.code!, /"lowPass\/frequency":600/)
    })
    it("leaves alone what is the template already (keep going), a soundfont kit read as drums", () => {
        const after = structuredClone(base)
        after.tracks[0].mix.mute = true
        // Toned already: its Revamp low-passed where the template puts it (a flat strip Revamp isn't, see below).
        after.tracks[1].effects = [{key: "Revamp", name: "Revamp", enabled: true, ref: "t2.fx1",
            params: [{ref: "t2.fx1.lowPass/frequency", name: "Low-Pass Freq", value: 600, display: "600 Hz", min: 20, max: 20000, stepped: false}]}]
        const like = (ref: string, name: string, notes: Array<[string, number, number, number]>) => ({...structuredClone(base.tracks[1]), ref, name,
            instrument: "Soundfont", device: {key: "Soundfont", name, enabled: true}, mix: {volume: -8, pan: 0, mute: false, solo: false},
            regions: [{...structuredClone(base.tracks[1].regions[0]), notes}]})
        after.tracks.push(like("t3", "Lofi 808", [["1.1.1", 60, 1, 100], ["1.2.1", 61, 1, 90]]),
            like("t5", "Chorused Tine EP", [["1.1.1", 52, 16, 60], ["1.1.1", 55, 16, 60], ["1.1.1", 59, 16, 60]]),
            like("t6", "Lofi Pad", [["1.1.1", 64, 16, 60]]), like("t7", "Lofi Kalimba", [["1.1.1", 76, 1, 60]]),
            like("t8", "Vibraphone", [["1.1.1", 71, 1, 60], ["1.2.1", 74, 1, 60]]))
        const made = restyleMoves(templates.get("lofi")!, after, knowledge, catalog, true)
        if (typeof made === "string") {assert.fail(made)}
        assert.equal(made.moves.length, 0, made.moves.map(move => `${move.old?.name} → ${move.says}`).join("; ") + made.left.join("; "))
        assert.equal(made.left.filter(line => /already the template|already toned/.test(line)).length, 4, made.left.join("; "))
        // The old kit faded to silence but never parked (a restart cut the crossfade's park off): not a part to replace.
        after.tracks[0].mix = {...after.tracks[0].mix, mute: false, volume: -60}
        const again = restyleMoves(templates.get("lofi")!, after, knowledge, catalog, true)
        if (typeof again === "string") {assert.fail(again)}
        assert.equal(again.moves.length, 0, again.moves.map(move => `${move.old?.name} → ${move.says}`).join("; "))
        // The template's own kit still fading in from silence is the template's, not missing.
        after.tracks[2].mix = {...after.tracks[2].mix, volume: -60}
        const fading = restyleMoves(templates.get("lofi")!, after, knowledge, catalog, true)
        if (typeof fading === "string") {assert.fail(fading)}
        assert.equal(fading.moves.length, 0, fading.moves.map(move => `${move.old?.name} → ${move.says}`).join("; "))
    })
    it("moves drums on a kit sound another style shares onto this style's groove, named for the style", () => {
        const country = restyleMoves(templates.get("country")!, base, knowledge, catalog, false)
        if (typeof country === "string") {assert.fail(country)}
        const drums = country.moves.find(move => move.role === "drums")!
        assert.equal(drums.name, "Country Room Kit")
        const after = structuredClone(base)
        after.tracks[0] = {...after.tracks[0], name: "Country Room Kit", instrument: "Soundfont", device: {key: "Soundfont", name: "Room Kit", enabled: true}}
        const funk = restyleMoves(templates.get("funk")!, after, knowledge, catalog, false)
        if (typeof funk === "string") {assert.fail(funk)}
        assert.equal(funk.moves.find(move => move.role === "drums")?.name, "Funk Room Kit", funk.left.join("; "))
        after.tracks[0].name = "Funk Room Kit"
        const again = restyleMoves(templates.get("funk")!, after, knowledge, catalog, false)
        if (typeof again === "string") {assert.fail(again)}
        assert.equal(again.moves.find(move => move.role === "drums"), undefined)
    })
    it("makes one new part a role: a second playing kit fades out with the first, no second kit (2026-12-07, session 9acbe0b3)", () => {
        const two = structuredClone(base)
        two.tracks.push({...structuredClone(two.tracks[0]), ref: "t3", uid: "second-kit", name: "Trap Kit"})
        const made = restyleMoves(templates.get("house")!, two, knowledge, catalog, true)
        if (typeof made === "string") {assert.fail(made)}
        const drums = made.moves.filter(move => move.role === "drums")
        assert.equal(drums.length, 1, drums.map(move => move.name).join(", "))
        assert.equal(drums[0].old?.ref, "t1")
        assert.deepEqual(drums[0].also?.map(track => track.ref), ["t3"])
        assert.ok(made.left.some(line => /^t3 Trap Kit: fading out with TR-808/.test(line)), made.left.join("; "))
    })
    it("keeps the producer's rules:a style's and every style's, a repeat once; a part an approved fix changed", () => {
        const dir = mkdtempSync(join(tmpdir(), "rules-")), path = join(dir, "rules.json")
        addRule(path, {style: "lofi", role: "chords", text: "keys held", said: "not sustained", date: "2026-11-26"})
        addRule(path, {style: null, role: "lead", text: "no wash as a lead", said: "never a lead", date: "2026-11-26"})
        addRule(path, {style: "lofi", role: "chords", text: "keys held", said: "not sustained", date: "2026-11-27"})
        addRule(path, {style: "dnb", role: null, text: "clean master", said: "too muddy", date: "2026-11-26"})
        assert.equal(loadRules(path).length, 3)
        assert.deepEqual(rulesFor(path, ["lofi"]).map(rule => rule.text), ["no wash as a lead", "keys held"])
        assert.deepEqual(rulesFor(path, []).map(rule => rule.text), ["no wash as a lead"])
        copyFileSync(join(Takedo, "knowledge", "style", "lofi.json"), join(dir, "lofi.json"))
        assert.equal(learnPart(dir, "lofi", "chords", {sound: "GeneralUser GS/Tine Electric Piano", range: [55, 76]}), null)
        const changed = loadTemplates(dir).get("lofi")!.parts.chords!
        assert.equal(changed.sound, "GeneralUser GS/Tine Electric Piano")
        assert.deepEqual(changed.range, [55, 76])
        assert.equal(changed.rhythm, "hold")
        assert.match(String(learnPart(dir, "house", "bass", {sound: "x"})), /no template/)
        // An approval's rule replaces its correction's; a level or tone it learned wins over a kept sound's tuning.
        const correction = {style: "lofi", role: "bass" as const, text: "bass not boomy", said: "too boomy", date: "2026-11-26"}
        addRule(path, correction)
        addRule(path, {...correction, text: "bass soft, rolled off below 100 Hz", said: "much better"}, [correction])
        assert.deepEqual(rulesFor(path, ["lofi"]).filter(rule => rule.role === "bass").map(rule => rule.text), ["bass soft, rolled off below 100 Hz"])
        assert.equal(learnPart(dir, "lofi", "chords", {level_db: -18, tone: {low_cut: 100, high_cut: 20000}}), null)
        const learned = loadTemplates(dir).get("lofi")!
        assert.equal(learned.parts.chords!.heard, true)
        const made = restyleMoves(learned, base, knowledge, catalog, false)
        if (typeof made === "string") {assert.fail(made)}
        const move = made.moves.find(one => one.role === "chords")!
        assert.equal(move.level_db, -18)
        assert.match(move.code!, /"volume_db":-18/)
        assert.match(move.code!, /"highPass\/frequency":100/)
        // A new sound replaces keeping the song's own part.
        assert.equal(learnPart(dir, "lofi", "bass", {sound: "GeneralUser GS/Acoustic Bass"}), null)
        assert.equal(loadTemplates(dir).get("lofi")!.parts.bass!.keep, undefined)
    })
    it("the knowledge base's rules file reads", () => {
        assert.ok(loadRules(join(Takedo, "knowledge", "rules.json")).length >= 3)
    })
})

describe("a style's effects", () => {
    it("name devices and parameters openDAW has, each setting in its range or one of its labels", () => {
        for (const template of templates.values()) {
            for (const [role, chain] of Object.entries(template.effects)) {
                for (const effect of chain ?? []) {
                    const device = catalog.device(effect.device)
                    assert.ok(device !== null && (device.kind === "audio effect" || (device.kind === "midi effect" && role !== "master")),
                        `${template.style} ${role}: no audio effect ${effect.device} (or a MIDI effect on a part)`)
                    for (const [path, value] of Object.entries(effect.settings)) {
                        const parameter: CatalogParameter | undefined = device!.parameters.find(candidate => candidate.path === path)
                        assert.ok(parameter !== undefined, `${template.style} ${role} ${effect.device}: no parameter ${path}`)
                        if (typeof value === "string") {assert.ok((parameter!.values ?? []).includes(value), `${template.style} ${role} ${effect.device} ${path}: no value ${value}`)}
                        else {assert.ok(value >= parameter!.range[0] && value <= parameter!.range[1], `${template.style} ${role} ${effect.device} ${path}: ${value} outside ${parameter!.range}`)}
                    }
                }
            }
        }
    })
    it("put only a light tape drive on the lofi master (the producer's rule, 2026-12-04: half wet, never heavy)", () => {
        const master = templates.get("lofi")!.effects.master ?? []
        assert.ok(!master.some(effect => /Crusher|Fold/.test(effect.device)))
        const drive = master.filter(effect => effect.device === "Waveshaper")
        assert.equal(drive.length, 1)
        assert.ok(Number(drive[0].settings.mix) <= 0.5 && Number(drive[0].settings.inputGain) <= 14, "a light drive, half wet")
    })
    it("add what a part lacks, glide what it has (the strip's EQ), keep a part's own cuts, and chain the master", () => {
        const dub = templates.get("reggae")!, house = templates.get("house")!
        const strip = (ref: string) => ({key: "Revamp", name: "Revamp", enabled: true, ref: `${ref}.fx1`,
            params: ["highPass/frequency", "lowShelf/gain", "lowShelf/frequency", "lowShelf/enabled", "highPass/enabled"].map(path => ({ref: `${ref}.fx1.${path}`, name: path,
                value: path === "highPass/frequency" ? 20 : path === "lowShelf/frequency" ? 80 : path.endsWith("enabled") ? 1 : 0, display: "", min: 0, max: 1, stepped: path.endsWith("enabled")}))})
        const part = (ref: string, name: string, notes: Note[]) => ({ref, name, kind: "notes" as const, instrument: "x", device: {key: "x", name: "x", enabled: true},
            midiEffects: [], effects: [strip(ref)], mix: {volume: -6, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 4}, lanes: [],
            regions: [{ref: `r${ref}`, name, from: "1.1.1", to: "5.1.1", muted: false, loop: 4, kind: "notes" as const, notes}]})
        const melody = part("t1", "Melody", [["1.1.1", 72, 2, 0.7], ["1.2.1", 74, 2, 0.7]])
        const chords = part("t2", "Keys", [60, 64, 67].map(pitch => ["1.1.1", pitch, 4, 0.7] as Note))
        const now: Snapshot = {at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: true,
            playback: {playing: true, pos: "2.1.1", bar: 2, loop: {on: false, from: "1.1.1", to: "5.1.1"}, position: 3840, played: 0},
            timeline: {bpm: 90, signature: [4, 4], length: "5.1.1"}, tracks: [melody, chords], master: {volume: 0, effects: []}}
        const echo = effectSteps("reggae", dub.effects, now, catalog).find(step => step.plan.op === "add_effect" && step.plan.track === "t1")
        assert.ok(echo?.plan.op === "add_effect" && echo.plan.device === "Delay"
            && echo.plan.settings.some(setting => setting.param === "delayMusical" && setting.value === DelayTimes.indexOf("1/16")), "the dub echo on the melody (the producer's, 2026-12-05)")
        // A sound's own chain after its role's: a second Delay (the sound's chorus) added beside the role's echo, and
        // a Revamp the sound wants a second of, not the strip's first moved twice.
        const chorus = {device: "Delay", says: "chorus", settings: {delayMusical: "Off", delayMillis: 12, lfoDepth: 3, wet: -8, dry: 0}}
        const own = effectSteps("reggae", dub.effects, now, catalog, new Set(), undefined, track => track.ref === "t1" ? [chorus] : [])
            .filter(step => step.plan.op === "add_effect" && step.plan.track === "t1").map(step => step.says)
        assert.equal(own.filter(says => says.includes("(Delay")).length, 2, `the role's echo and the sound's chorus: ${own.join("; ")}`)
        assert.ok(own.at(-1)?.includes("chorus"), "the sound's own last")
        const cleared = effectSteps("house", house.effects, now, catalog)
        assert.ok(cleared.some(step => step.plan.op === "ramp" && step.plan.ref === "t2.fx1.highPass/frequency" && step.plan.to === 150), "the keys' strip EQ glides to cut the lows")
        assert.ok(!effectSteps("house", house.effects, now, catalog, new Set(["Keys"])).some(step => step.plan.op === "ramp" && step.plan.ref === "t2.fx1.highPass/frequency"), "a part's own cut stays")
        const master = cleared.filter(step => step.plan.op === "add_effect" && step.plan.track === "master").map(step => step.plan.op === "add_effect" ? step.plan.device : "")
        assert.deepEqual(master, ["Revamp", "Compressor", "Maximizer"])
        // A negative setting (a cut, a threshold) is kept: the lofi master's top went +6 dB (Revamp's default) without it.
        const lofi = effectSteps("lofi", templates.get("lofi")!.effects, now, catalog).filter(step => step.plan.op === "add_effect" && step.plan.track === "master")
        const settings = lofi.flatMap(step => step.plan.op === "add_effect" ? step.plan.settings : [])
        assert.ok(settings.some(setting => setting.param === "highShelf/gain" && setting.value === -3), "the warm top's cut")
        assert.ok(settings.some(setting => setting.param === "threshold" && setting.value === -14), "the glue's threshold")
        // An earlier style's grit on the master goes when this one has none (session 9f8aecd3: lofi's drive through DnB);
        // techno, which has a master Waveshaper, keeps it and sets it.
        const drive = {key: "Waveshaper", name: "Waveshaper", enabled: true, ref: "master.fx2", params: []}
        const gritty: Snapshot = {...now, master: {volume: 0, effects: [drive]}}
        assert.ok(effectSteps("dnb", templates.get("dnb")!.effects, gritty, catalog).some(step => step.plan.op === "remove_effect" && step.plan.ref === "master.fx2"), "lofi's drive out for DnB")
        assert.ok(!effectSteps("techno", templates.get("techno")!.effects, gritty, catalog).some(step => step.plan.op === "remove_effect"), "techno keeps a master drive")
        // A MIDI effect on the part's notes (the producer's lofi keys, 2026-12-04): an Arpeggio at 1/6, by script.
        const arp = effectSteps("lofi", templates.get("lofi")!.effects, now, catalog).find(step => step.plan.op === "script" && step.plan.code.includes("Arpeggio"))
        assert.ok(arp?.plan.op === "script" && arp.plan.code.includes(`ref("t2").box.midiEffects`) && arp.plan.code.includes(`box["rateIndex"].setValue(5)`), arp?.plan.op === "script" ? arp.plan.code : "no arpeggio")
    })
    it("treat the parts the style made as the template's roles, not as their notes read (a low chord wall isn't a bass)", () => {
        const shoegaze = templates.get("shoegaze")!
        const track = (ref: string, name: string, notes: Note[]) => ({ref, name, kind: "notes" as const, instrument: "x", device: {key: "x", name: "x", enabled: true},
            midiEffects: [], effects: [], mix: {volume: -6, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 4}, lanes: [],
            regions: [{ref: `r${ref}`, name, from: "1.1.1", to: "5.1.1", muted: false, loop: 4, kind: "notes" as const, notes}]})
        // The wall: low held power chords, roots an octave apart, as roleOf reads a bass line.
        const wall = track("t1", "Distortion Guitar 2", [[`1.1.1`, 40, 16, 0.7], [`2.1.1`, 38, 16, 0.7], [`3.1.1`, 43, 16, 0.7], [`4.1.1`, 40, 16, 0.7]])
        const glide = track("t2", "Shoegaze Glide", [["1.1.1", 67, 1, 0.5], ["1.1.2", 71, 1, 0.5]])
        const role = templateRoles(shoegaze)
        assert.equal(roleOf(wall), "bass", "read by its notes alone it's a bass")
        assert.equal(role(wall), "chords")
        assert.equal(role(glide), "other")
        const now: Snapshot = {at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: true,
            playback: {playing: true, pos: "2.1.1", bar: 2, loop: {on: true, from: "1.1.1", to: "5.1.1"}, position: 3840, played: 0},
            timeline: {bpm: 110, signature: [4, 4], length: "5.1.1"}, tracks: [wall, glide], master: {volume: 0, effects: []}}
        const added = effectSteps("shoegaze", shoegaze.effects, now, catalog, new Set(), role)
            .filter(step => step.plan.op === "add_effect" && step.plan.track === "t1").map(step => step.plan.op === "add_effect" ? step.plan.device : "")
        // Its chain's own reverb is a send to the shared Reverb bus instead (2026-12-07: one reverb for the mix, not one a part).
        assert.deepEqual(added, ["Waveshaper", "Delay"])
        const wet = shoegaze.effects.chords?.find(effect => isReverb(effect.device))?.settings.wet
        const level = Math.min(0, (typeof wet === "number" ? wet : -12) - (shoegaze.space.reverb.level_db ?? 0))
        const send = styleSteps("shoegaze", shoegaze.space, now, role, ownReverb(shoegaze.effects, shoegaze.space, role)).steps
            .find(step => step.plan.op === "send" && step.plan.track === "t1" && step.plan.bus === "Reverb")
        assert.ok(send?.then !== undefined, "the wall sends to the shared reverb")
        const ramp = send.then({ref: "t1.send1", key: "AuxSend", name: "send", enabled: true, params: [{ref: "t1.send1.gain", name: "gain", value: -96, display: "", min: -96, max: 6, stepped: false}]}, now, false)[0]
        assert.equal(ramp?.plan.op === "ramp" ? ramp.plan.to : null, Math.max(shoegaze.space.roles.chords.reverb, level))
        // One an earlier style left on a part goes (faded out, switched off in Perform), its wet carried by the send.
        const left = {...glide, effects: [{key: "DattorroReverb", name: "Dattorro Reverb", enabled: true, ref: "t2.fx1",
            params: [{ref: "t2.fx1.wet", name: "Wet", value: 0, display: "0 dB", min: -96, max: 0, stepped: false}]}]}
        const later: Snapshot = {...now, tracks: [wall, left]}
        assert.ok(effectSteps("shoegaze", shoegaze.effects, later, catalog, new Set(), role)
            .some(step => step.plan.op === "remove_effect" && step.plan.ref === "t2.fx1"), "the old reverb taken out")
        assert.equal(ownReverb(shoegaze.effects, shoegaze.space, role)(left), Math.min(0, 0 - (shoegaze.space.reverb.level_db ?? 0)))
    })
})

describe("a part's own echo", () => {
    // 2026-12-07, scenario bach-styles: the ambient style's leads each ran a Delay echo, a Delay chorus and a send to the
    // Delay bus. The echo is the send now; the chorus (a time in ms) stays the part's own.
    const ambient = templates.get("ambient")!
    const lead = {ref: "t1", name: "Ambient Keys", kind: "notes" as const, instrument: "x", device: {key: "x", name: "x", enabled: true},
        midiEffects: [], effects: [], mix: {volume: -6, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 4}, lanes: [],
        regions: [{ref: "rt1", name: "Keys", from: "1.1.1", to: "5.1.1", muted: false, loop: 4, kind: "notes" as const, notes: [["1.1.1", 67, 1, 0.5] as Note, ["1.1.2", 71, 1, 0.5] as Note]}]}
    const snapshot = (tracks: Snapshot["tracks"]): Snapshot => ({at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: true,
        playback: {playing: true, pos: "2.1.1", bar: 2, loop: {on: true, from: "1.1.1", to: "5.1.1"}, position: 3840, played: 0},
        timeline: {bpm: 70, signature: [4, 4], length: "5.1.1"}, tracks, master: {volume: 0, effects: []}})
    const role = () => "lead" as const
    const delay = (ref: string, musical: number, dry: number) => ({key: "Delay", name: "Delay", enabled: true, ref, params: [
        {ref: `${ref}.delayMusical`, name: "Time", value: musical, display: "", min: 0, max: 20, stepped: true},
        {ref: `${ref}.dry`, name: "Dry", value: dry, display: "", min: -60, max: 0, stepped: false},
        {ref: `${ref}.wet`, name: "Wet", value: -6, display: "", min: -60, max: 0, stepped: false}]})
    it("adds only the chorus, and sends as loud as the echo was wet", () => {
        const chorus = (track: Snapshot["tracks"][number]) => templateChains(ambient)({...track, name: "Grand Piano"})
        const steps = effectSteps("ambient", ambient.effects, snapshot([lead]), catalog, new Set(), role, chorus)
        const delays = steps.filter(step => step.plan.op === "add_effect" && step.plan.device === "Delay")
        assert.equal(delays.length, 1)
        assert.ok(delays.every(step => step.plan.op === "add_effect" && step.plan.settings.some(({param, value}) => param === "delayMusical" && value === 0)), "the chorus")
        const echo = ambient.effects.lead?.find(effect => effect.device === "Delay" && effect.settings.delayMusical !== "Off")?.settings.wet as number
        assert.equal(ownEcho(ambient.effects, ambient.space, role)(lead), Math.min(0, echo - (ambient.space.delay.level_db ?? 0)))
    })
    it("takes out an echo an earlier style left, and keeps a chorus and an echo whose dry is down", () => {
        const left = {...lead, effects: [delay("t1.fx1", 14, 0), delay("t1.fx2", 0, 0), delay("t1.fx3", 13, -18)]}
        const removed = effectSteps("ambient", ambient.effects, snapshot([left]), catalog, new Set(), role)
            .flatMap(step => step.plan.op === "remove_effect" ? [step.plan.ref] : [])
        assert.deepEqual(removed, ["t1.fx1"])
    })
})

describe("a sound the producer rejected", () => {
    const template = {style: "boombap", about: "", tempo: [85, 95] as [number, number], master: "", space: {} as Space, effects: {},
        parts: {lead: {sound: "GeneralUser GS/Muted Trumpet", level_db: -15}, bass: {sound: "GeneralUser GS/Acoustic Bass"}}}
    const rule = {style: "boombap", role: "lead" as const, text: "no harmonica tones", said: "that harmonica sound is horrible for hip hop",
        date: "2026-11-26", not_sound: "GeneralUser GS/Muted Trumpet"}
    it("isn't played for that style's part: another one is, the part's other settings kept", () => {
        const asked: string[][] = []
        const changed = withoutRejected(template, [rule], (role, avoid) => {asked.push([role, ...avoid]); return "GeneralUser GS/Vibraphone"})
        assert.deepEqual(changed.parts.lead, {sound: "GeneralUser GS/Vibraphone", level_db: -15})
        assert.deepEqual(changed.parts.bass, template.parts.bass)
        assert.deepEqual(asked, [["lead", "GeneralUser GS/Muted Trumpet"]])
        assert.match(changed.about, /lead is GeneralUser GS\/Vibraphone, never GeneralUser GS\/Muted Trumpet/)
        assert.equal(template.parts.lead.sound, "GeneralUser GS/Muted Trumpet")
    })
    it("leaves other styles, and a rule without a sound, alone; keeps the song's own part when nothing else fits", () => {
        assert.deepEqual(withoutRejected({...template, style: "jazz"}, [rule], () => "x").parts, template.parts)
        assert.deepEqual(withoutRejected(template, [{...rule, not_sound: undefined}], () => "x").parts, template.parts)
        assert.equal(withoutRejected(template, [rule], () => null).parts.lead?.keep, true)
    })
    it("keep a kit's groove as the producer edited it, by drum role, as the style's drums from now on", () => {
        const notes: Note[] = [["1.1.1", 36, 1, 114.3], ["1.1.3", 42, 1, 63.5], ["1.2.1", 42, 1, 101.6], ["1.2.1", 38, 1, 38.1], ["1.3.1", 99, 1, 64]]
        const kit = {ref: "t9", name: "Jazz Kit", kind: "notes" as const, instrument: "x", device: {key: "Soundfont", name: "Kit", enabled: true, drums: true},
            midiEffects: [], effects: [], mix: {volume: -6, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 4}, lanes: [],
            regions: [{ref: "r9", name: "Kit", from: "1.1.1", to: "2.1.1", muted: false, loop: 1, kind: "notes" as const, notes}]}
        const now: Snapshot = {at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: true,
            playback: {playing: true, pos: "1.1.1", bar: 1, loop: {on: false, from: "1.1.1", to: "5.1.1"}, position: 0, played: 0},
            timeline: {bpm: 120, signature: [4, 4], length: "5.1.1"}, tracks: [kit], master: {volume: 0, effects: []}}
        const groove = grooveOf(kit, now)!
        assert.deepEqual(groove.hits, [[0, "kick", 0.9], [0.5, "closed_hat", 0.5], [1, "closed_hat", 0.8], [1, "snare", 0.3]])
        assert.deepEqual(groove.unread, [99], "a note no role reads is named, not kept")
        const dir = mkdtempSync(join(tmpdir(), "groove-"))
        mkdirSync(join(dir, "style")); mkdirSync(join(dir, "pattern"))
        writeFileSync(join(dir, "style", "jazz.json"), JSON.stringify({style: "jazz", parts: {drums: {sound: "Kit", groove: "pattern/old", level_db: -8}}}))
        assert.equal(learnGroove(dir, "jazz", groove, "make a note", "s1", "2026-12-08"), "pattern/jazz-producer")
        assert.equal(learnGroove(dir, "jazz", groove, "again", "s1", "2026-12-08"), "pattern/jazz-producer-2", "an earlier one is never overwritten")
        const template = JSON.parse(readFileSync(join(dir, "style", "jazz.json"), "utf8"))
        assert.deepEqual(template.parts.drums, {sound: "Kit", groove: "pattern/jazz-producer-2", level_db: -8}, "the kit and level kept")
        const pattern = JSON.parse(readFileSync(join(dir, "pattern", "jazz-producer.json"), "utf8"))
        assert.deepEqual(pattern.pattern, {type: "drums", beats: 4, hits: groove.hits})
        assert.deepEqual(pattern.links, ["pattern/old"])
    })
})
