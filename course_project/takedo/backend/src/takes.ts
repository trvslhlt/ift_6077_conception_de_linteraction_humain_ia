// Takes (decided 2026-11-24): versions of the project kept under a dial's positions, so moving a dial back to where it
// was recalls that version in one bar instead of rebuilding it (a session's dial move back was 32 edits over 47 s of
// workers). A take is the whole project as the snapshot has it (notes, mix, effects, tempo), kept when a dial is first
// offered (the project before its direction: the dial's other end) and when it next moves with nothing still coming
// (its direction's work, landed, at the position it had). Recalling writes back what differs: notes, tempo, mutes and
// effects switched on or off in one script, values by the page's own set. Parts added since are muted, not deleted,
// so a later take can bring them back. One file per opening of a project, archived with its notebook.
import {existsSync, readFileSync, writeFileSync} from "node:fs"
import type {Device, Snapshot, Track} from "../../shared/protocol.ts"
import {hitOf, morphNotes} from "./generate.ts"
import {type Entry, ownedBy} from "./ledger.ts"

export type Take = { id: string, control: string, value: number, t: number, label: string, snapshot: Snapshot }

// Takes kept per dial: the oldest go first. Positions this close count as the same take (the newer replaces it).
const PerControl = 6
const Same = 0.05
// A request's take (its card's ✗ recalls it): "d:<direction id>", the project as the request found it. The latest so many.
export const DirectionTake = "d:"
const DirectionTakes = 20

export class Takes {
    readonly #file: string | null
    #takes: Take[] = []
    #next = 1

    constructor(file: string | null) {
        this.#file = file
        if (file === null || !existsSync(file)) {return}
        try {
            const stored = JSON.parse(readFileSync(file, "utf8")) as { takes: Take[], next: number }
            this.#takes = stored.takes
            this.#next = stored.next
        } catch {/* unreadable: start empty */}
    }

    keep(control: string, value: number, label: string, snapshot: Snapshot): Take {
        // Timed as its snapshot, not as it's kept: a direction's edits by code (a tempo glide) can land between the two, and
        // a recall counts only what landed after the take (2026-12-05, scenario perform-return: the tempo never came back).
        const take: Take = {id: `k${this.#next++}`, control, value, t: snapshot.at.t > 0 ? snapshot.at.t : Date.now(), label, snapshot}
        const others = this.#takes.filter(kept => kept.control !== control)
        const own = this.#takes.filter(kept => kept.control === control && Math.abs(kept.value - value) > Same)
        const requests = others.filter(kept => kept.control.startsWith(DirectionTake))
        const dropped = control.startsWith(DirectionTake) ? new Set(requests.slice(0, Math.max(0, requests.length - (DirectionTakes - 1)))) : new Set<Take>()
        this.#takes = [...others.filter(kept => !dropped.has(kept)), ...own.slice(-(PerControl - 1)), take]
        this.#save()
        return take
    }


    get(id: string): Take | null {return this.#takes.find(take => take.id === id) ?? null}

    // The song as this session opened it (OriginalTake), if it was kept.
    original(): Take | null {return this.#takes.find(take => take.control === OriginalTake) ?? null}

    // A request's take: the project before it.
    ofDirection(direction: string): Take | null {return this.#takes.find(take => take.control === `${DirectionTake}${direction}`) ?? null}

    // A dial's two ends (blend.ts): its lowest and highest takes, when they're apart. A move between them is worked
    // out by code; one past them is the Team Lead's to build (and its work, landed, widens the span).
    ends(control: string): { lo: Take, hi: Take } | null {
        if (control.startsWith(DirectionTake)) {return null}
        const own = this.#takes.filter(take => take.control === control).sort((a, b) => a.value - b.value)
        if (own.length < 2 || own.at(-1)!.value - own[0].value < 0.1) {return null}
        return {lo: own[0], hi: own.at(-1)!}
    }

    // For the Team Lead, per dial: "k2: 0.90, after its direction's work landed (07:36)".
    lines(): string[] {
        return this.#takes.filter(take => !take.control.startsWith(DirectionTake)).map(take => `${take.id}: ${take.control} at ${take.value.toFixed(2)}, ${take.label} (${new Date(take.t).toISOString().slice(11, 16)})`)
    }

    #save(): void {
        if (this.#file !== null) {writeFileSync(this.#file, JSON.stringify({takes: this.#takes, next: this.#next}))}
    }
}

// Recalling glides over this many bars (decided 2026-11-24: on one bar line, a dial moved to its end changed the whole
// track at once, where a move between rebuilt it gradually). Notes move a stage a bar (morphNotes), the tempo a step a
// bar, values ramp across the span; parts leaving fade out and are muted at its end, parts coming back are unmuted at
// silence first and fade in; effects come back on at its start and go off at its end.
// The label of a dial's take of the project before its direction (its ✗ glides back to it).
export const BeforeTake = "the project before this direction"
// The song as the session opened it (2026-12-07, session 5fa272c1: "now return to the original composition", asked twice,
// was built each time from a dial's take and mutes by hand, and the harp stayed muted). Kept when the project opens, once
// per opening (a reconnect keeps it); recalling it brings back everything changed since, whoever changed it.
export const OriginalTake = "original"
export const OriginalLabel = "the song as this session opened it, before anyone changed it"

export const RecallBars = 4
const Silence = -60
const EntryDb = 24       // a part coming back enters this far under its level, not from silence

// What recalling a take sends, each timed in bars of playing from the recall (1: the next bar line): scripts (notes,
// tempo, switches) and values (a ramp, or a set when beats is 0); first: values set at once, before (a returning part's
// level to silence while it's still muted).
export type Recall = {
    scripts: Array<{ bar: number, code: string, says: string }>
    values: Array<{ ref: string, to: number, beats: number, bar: number, says: string }>
    first: Array<{ ref: string, to: number }>
    missing: string[]
    conflicts: string[]     // notes another direction changed too since the take: left as they are, for a worker
    // Notes regions deleted since (a rewrite clears its bars and writes a new region): written back over their bars on the
    // next bar line, clearing what's there now, in one edit (kb.pattern), so the part is never gone between the two.
    regions: Array<{ track: string, from_bar: number, bars: number, loop_bars: number, name: string, notes: number[][], says: string }>
    // In a loop-off jam, the tempo glides back in the tempo lane from the next bar, by kb.tempo (bars: RecallBars), sent at
    // once: stepped a bar at a time with the lane switched off, it jumped (2026-12-05, a Perform session).
    tempo: { bpm: number, says: string } | null
}

// What a recall may bring back (decided 2026-11-24, ARCHITECTURE.md "Ownership"): only what the dial's own directions
// changed since the take (keys as ledger.ts ownedBy names them: "value t1.mix.volume", "notes t1", "track t3", "tempo").
// A number another direction changed too comes back as the take's value plus their changes since (max A, max B, min A:
// B's +2 dB stays); notes another direction changed too are left, a conflict for the Team Lead to hand a worker; what
// only others changed (another dial, a later message, the producer's hand) is left alone.
export type Scope = {
    owns(key: string): boolean
    value(key: string, take: number): number
    shared(key: string): boolean
}
export const everything: Scope = {owns: () => true, value: (_key, take) => take, shared: () => false}

export const scopeOf = (take: Take, entries: ReadonlyArray<Entry>, mine: ReadonlyArray<string>): Scope => {
    const since = entries.filter(entry => entry.t > take.t)
    const own = since.filter(entry => mine.includes(entry.direction)), others = since.filter(entry => !mine.includes(entry.direction))
    const byMe = ownedBy(own), byOthers = ownedBy(others)
    const delta = new Map<string, number>()
    const add = (key: string, by: number) => delta.set(key, (delta.get(key) ?? 0) + by)
    others.forEach(({touched}) => {
        touched.values.forEach(({ref, from, to}) => add(`value ${ref}`, to - from))
        if (touched.tempo !== undefined) {add("tempo", touched.tempo.to - touched.tempo.from)}
    })
    return {owns: key => byMe.has(key), value: (key, value) => value + (delta.get(key) ?? 0), shared: key => byOthers.has(key)}
}

const differs = (a: number, b: number, by: number): boolean => Number.isFinite(a) && Number.isFinite(b) ? Math.abs(a - b) > by : a !== b

export const recallOf = (take: Snapshot, now: Snapshot, scope: Scope = everything): Recall => {
    const beatsPerBar = now.timeline.signature[0]
    // Mutes and switches-off a bar after the span: a ramp can start a little after its bar line, so its fade ends late.
    const halfBars = Math.max(1, Math.floor(RecallBars / 2)), half = halfBars * beatsPerBar   // a crossfade's halves (#mix)
    const span = RecallBars * beatsPerBar, end = RecallBars + 2
    const lines = new Map<number, { code: string[], says: string[] }>()
    const line = (bar: number, code: string, says: string) => {
        const at = lines.get(bar) ?? {code: [], says: []}
        at.code.push(code)
        if (says !== "") {at.says.push(says)}
        lines.set(bar, at)
    }
    const values: Recall["values"] = [], first: Recall["first"] = [], missing: string[] = [], conflicts: string[] = []
    const regions: Recall["regions"] = []
    const barOf = (position: string) => Number(position.split(".")[0])
    // A value with an automation lane can be recalled in a loop-off jam, where the page writes the change into the lane
    // where it lands; with the loop on (or stopped) the lane would override a set, and the page refuses it (2026-11-25:
    // every agent change in a loop-off jam is a lane, so a trap dial skipped every level and mute after its first move).
    const timeline = now.playback.playing && !now.playback.loop.on && now.playback.mode !== "compose"
    const laned = (lanes: ReadonlyArray<string>, ref: string): boolean => !timeline && lanes.includes(ref)
    // A mute is a switch, not a number: brought back only when no other direction changed it too.
    const mutes = (ref: string) => scope.owns(`value ${ref}.mix.mute`) && !scope.shared(`value ${ref}.mix.mute`)
    // A part whose level comes back comes back unmuted, though another direction muted it too since: its level faded in
    // under a mute is no part back (2026-12-07, session 5fa272c1: "return to the original" recalled the harp's level from
    // the lofi dial's take, the ambient style had parked the harp as well, and it stayed muted: "i don't hear the harp").
    const unmutes = (ref: string) => mutes(ref) || (scope.owns(`value ${ref}.mix.mute`) && scope.owns(`value ${ref}.mix.volume`))
    const ramp = (ref: string, to: number, says: string, beats = span, bar = 1) => values.push({ref, to, beats, bar, says})
    // The take's own tempo, never plus other directions' changes: a tempo is a choice, not an offset (2026-12-05: the
    // take's 68 BPM less a later direction's 120 → 80 brought a "back to the original" to 30 BPM).
    const tempo = take.timeline.bpm
    let glide: Recall["tempo"] = null
    if (scope.owns("tempo") && differs(tempo, now.timeline.bpm, 0.5) && timeline) {
        glide = {bpm: Math.round(tempo * 10) / 10, says: `tempo back to ${Math.round(tempo)} BPM`}
    } else if (scope.owns("tempo") && differs(tempo, now.timeline.bpm, 0.5)) {
        for (let stage = 1; stage <= RecallBars; stage++) {
            const bpm = Math.round((now.timeline.bpm + (tempo - now.timeline.bpm) * stage / RecallBars) * 10) / 10
            line(stage, `project.timelineBox.tempoTrack.enabled.setValue(false); api.setBpm(${bpm})`,
                stage === RecallBars ? `tempo back to ${Math.round(tempo)} BPM` : "")
        }
    }
    // returning: a parked part coming back. The page switched its effects off when it parked and switches those back on
    // when it's unmuted (Adapter #watchParking), one added since among them: that one is switched off again the bar after
    // (2026-12-06, session 0158e0cd: the harp's Delay from a dub request taken back came back on with the harp).
    const effects = (name: string, was: ReadonlyArray<Device>, is: ReadonlyArray<Device>, lanes: ReadonlyArray<string>, returning = false) => {
        is.forEach(effect => {
            if (effect.ref === undefined) {return}
            const kept = was.find(candidate => candidate.ref === effect.ref && candidate.key === effect.key)
            const enabled = kept?.enabled ?? false
            if (returning && kept === undefined && scope.owns(`effect ${effect.ref}`)) {
                line(2, `ref(${JSON.stringify(effect.ref)}).enabledField.setValue(false)`, `${name}'s ${effect.name} off`)
                return
            }
            if (enabled !== effect.enabled && scope.owns(kept === undefined ? `effect ${effect.ref}` : `switch ${effect.ref}`)) {
                line(enabled ? 1 : end, `ref(${JSON.stringify(effect.ref)}).enabledField.setValue(${enabled})`,
                    `${name}'s ${effect.name} ${enabled ? "back on" : "off"}`)
            }
            if (kept === undefined || !enabled) {return}
            ;(kept.params ?? []).forEach(param => {
                const current = effect.params?.find(candidate => candidate.ref === param.ref)
                if (current === undefined || laned(lanes, param.ref) || !scope.owns(`value ${param.ref}`)) {return}
                const to = Math.min(param.max, Math.max(param.min, scope.value(`value ${param.ref}`, param.value)))
                if (differs(to, current.value, Math.max(1e-6, (param.max - param.min) * 0.001))) {
                    ramp(param.ref, to, `${name}'s ${effect.name} ${param.name} back`, param.stepped ? 0 : span)
                }
            })
        })
        was.filter(effect => effect.ref !== undefined && !is.some(candidate => candidate.ref === effect.ref))
            .forEach(effect => missing.push(`${name}'s ${effect.name} (removed since)`))
    }
    // Parking a part (decided 2026-11-24, make park-bench): muted, with its instrument and effects disabled, which takes
    // them out of the engine's chain. Muting alone saved nothing (the chain still runs: 0.55 vs 0.58 ms a block for 16
    // synth+reverb tracks); disabled, 0.21 ms. Notes and settings stay, so the part can come back as it was.
    const instrument = (track: Track, on: boolean) => `ref(${JSON.stringify(track.ref)}).inputAdapter.ifSome(input => input.box.enabled.setValue(${on}))`
    // Returns whether the part leaves (parked at the span's end).
    const mix = (track: Track, kept: Track | undefined): boolean => {
        // A return (the shared Reverb, Delay) made since stays: parked, it silenced every later send into it (2026-12-08,
        // session 16c7d3bc: "return slowly to the original" muted the Delay return and switched its delay off, and "add a
        // delay" then sent the melody into it, unheard through three requests). The parts that sent into it leave anyway.
        if (kept === undefined && track.kind === "bus") {return false}
        const free = (control: string) => !laned(track.lanes, `${track.ref}.mix.${control}`)
        const muted = kept === undefined ? true : kept.mix.mute
        const leaves = kept === undefined ? scope.owns(`track ${track.ref}`) : mutes(track.ref)
        if (muted && !track.mix.mute && free("mute") && leaves) {
            // Leaving: held through the span's first half while the parts coming back rise, faded out over its second, then
            // muted and its devices disabled (2026-12-07, session 91823073: "return to the original" faded the DnB parts out
            // and the original ones in over the same 16 beats, from and to -60 dB, and halfway both were near silence:
            // "i don't hear anything now").
            if (free("volume")) {span > 0 ? ramp(`${track.ref}.mix.volume`, Silence, "", half, 1 + RecallBars - halfBars) : ramp(`${track.ref}.mix.volume`, Silence, "")}
            values.push({ref: `${track.ref}.mix.mute`, to: 1, beats: 0, bar: end, says: `${track.name} faded out`})
            line(end, [instrument(track, false), ...track.effects.filter(effect => effect.enabled && effect.ref !== undefined)
                .map(effect => `ref(${JSON.stringify(effect.ref)}).enabledField.setValue(false)`)].join("; "), "")
            return true
        }
        if (kept === undefined) {return false}
        const playing = kept.device?.enabled ?? true
        if (track.device !== null && track.device.enabled !== playing && scope.owns(`switch ${track.ref}`)) {line(playing ? 1 : end, instrument(track, playing), "")}
        const volume = scope.owns(`value ${track.ref}.mix.volume`) ? Math.min(6, Math.max(Silence, scope.value(`value ${track.ref}.mix.volume`, kept.mix.volume))) : null
        if (!muted && track.mix.mute && free("mute") && unmutes(track.ref)) {
            // Coming back: silent while still muted, unmuted on the first bar line, then faded in.
            // (Faded in only when its level is the dial's to bring back; otherwise just unmuted, at the level it has.)
            const fades = free("volume") && volume !== null
            // In from under its level, up over the span's first half, before the parts leaving fade (above).
            if (fades) {first.push({ref: `${track.ref}.mix.volume`, to: span > 0 ? Math.max(Silence, volume - EntryDb) : Silence})}
            values.push({ref: `${track.ref}.mix.mute`, to: 0, beats: 0, bar: 1, says: fades ? "" : `${track.name} back in`})
            if (fades) {ramp(`${track.ref}.mix.volume`, volume, `${track.name} faded back in`, span > 0 ? half : span)}
        } else if (volume !== null && differs(volume, track.mix.volume, 0.1) && free("volume")) {
            ramp(`${track.ref}.mix.volume`, volume, `${track.name} to ${volume.toFixed(1)} dB`)
        }
        const pan = scope.owns(`value ${track.ref}.mix.pan`) ? Math.min(1, Math.max(-1, scope.value(`value ${track.ref}.mix.pan`, kept.mix.pan))) : null
        if (pan !== null && differs(pan, track.mix.pan, 0.01) && free("pan")) {
            ramp(`${track.ref}.mix.pan`, pan, `${track.name} panned to ${pan.toFixed(2)}`)
        }
        return false
    }
    let notes = false
    now.tracks.forEach(track => {
        const kept = take.tracks.find(candidate => candidate.ref === track.ref)
        const leaving = mix(track, kept)
        if (kept === undefined) {return}
        const returning = !kept.mix.mute && track.mix.mute && unmutes(track.ref) && !laned(track.lanes, `${track.ref}.mix.mute`)
        if (!leaving) {effects(track.name, kept.effects, track.effects, track.lanes, returning)}
        // Its sends' levels: one the take hasn't (a style's echo on a part it kept, 2026-12-06 session 0158e0cd: the
        // harp's new Delay send stayed at -4 dB after its request was taken back) goes to silence.
        if (!leaving) {(track.sends ?? []).forEach(send => {
            const key = `value ${track.ref}.send.${send.bus}.gain`
            if (!scope.owns(key) || laned(track.lanes, `${track.ref}.send.${send.bus}.gain`)) {return}
            const was = kept.sends?.find(candidate => candidate.bus === send.bus)
            const to = was === undefined ? Silence : scope.value(key, was.gain)
            if (differs(to, send.gain, 0.1) && !(was === undefined && send.gain <= Silence)) {
                ramp(`${track.ref}.send.${send.bus}.gain`, to, `${track.name}'s ${send.bus} send ${was === undefined ? "out" : "as it was"}`)
            }
        })}
        const owned = scope.owns(`regions ${track.ref}`) || scope.owns(`notes ${track.ref}`)
        const back = owned ? kept.regions.filter(region => region.kind === "notes" && region.notes !== undefined && !region.muted
            && !track.regions.some(candidate => candidate.ref === region.ref) && barOf(region.to) > barOf(region.from)) : []
        if (back.length > 0 && scope.shared(`notes ${track.ref}`)) {
            if (!conflicts.includes(`${track.name} (${track.ref})`)) {conflicts.push(`${track.name} (${track.ref})`)}
        } else {
            back.forEach(region => {
                const bars = barOf(region.to) - barOf(region.from)
                regions.push({track: track.ref, from_bar: barOf(region.from), bars, loop_bars: Math.min(bars, region.loop ?? bars), name: region.name,
                    notes: region.notes!.map(note => hitOf(note, beatsPerBar)), says: `${track.name}'s notes as they were`})
            })
        }
        // A region now in bars written back is cleared by that (not muted after).
        const cleared = (region: { from: string, to: string }) => regions.some(restored => restored.track === track.ref
            && barOf(region.from) < restored.from_bar + restored.bars && barOf(region.to) > restored.from_bar)
        track.regions.forEach(region => {
            const was = kept.regions.find(candidate => candidate.ref === region.ref)
            const muted = was?.muted ?? true
            if (was === undefined && cleared(region)) {return}
            if (muted !== region.muted && scope.owns(`regions ${track.ref}`)) {
                line(muted ? end : 1, `ref(${JSON.stringify(region.ref)}).box.mute.setValue(${muted})`,
                    `${track.name}'s ${region.name} ${muted ? "muted" : "back in"}`)
            }
            if (was?.notes === undefined || region.notes === undefined || JSON.stringify(was.notes) === JSON.stringify(region.notes)) {return}
            if (!scope.owns(`notes ${track.ref}`)) {return}
            if (scope.shared(`notes ${track.ref}`)) {
                if (!conflicts.includes(`${track.name} (${track.ref})`)) {conflicts.push(`${track.name} (${track.ref})`)}
                return
            }
            notes = true
            morphNotes(region.notes.map(note => hitOf(note, beatsPerBar)), was.notes.map(note => hitOf(note, beatsPerBar)), RecallBars)
                .forEach((stage, index) => line(index + 1, `notes(${JSON.stringify(region.ref)}, ${JSON.stringify(stage)})`,
                    index === RecallBars - 1 ? `${track.name}'s notes as they were` : ""))
            // Its loop as the take had it, with the notes' last stage: the notes come back in the loop they were written for
            // (2026-12-08, session 4e29ebc1: half time made the melody a 70-bar loop; "return to the original" wrote its
            // 35 bars back into that loop at bar 116, which played the empty second half: "back to original went to silence").
            const loopOf = (candidate: { from: string, to: string, loop?: number | null }) => candidate.loop ?? (barOf(candidate.to) - barOf(candidate.from))
            const loop = loopOf(was)
            if (loop > 0 && Math.abs(loop - loopOf(region)) > 1e-3) {
                line(RecallBars, `{const box = ref(${JSON.stringify(region.ref)}).box; const length = Math.round(${loop} * (ppqn("2.1.1") - ppqn("1.1.1")))
box.loopOffset.setValue(box.loopOffset.getValue() % length); box.loopDuration.setValue(length)}`, "")
            }
        })
        kept.regions.filter(region => !track.regions.some(candidate => candidate.ref === region.ref) && !back.includes(region) && owned)
            .forEach(region => missing.push(`${track.name}'s ${region.name || "region"} (deleted since)`))
    })
    take.tracks.filter(track => !now.tracks.some(candidate => candidate.ref === track.ref))
        .forEach(track => missing.push(`${track.name} (deleted since)`))
    const master = scope.value("value master.mix.volume", take.master.volume)
    if (scope.owns("value master.mix.volume") && differs(master, now.master.volume, 0.1)) {ramp("master.mix.volume", master, `master to ${master.toFixed(1)} dB`)}
    effects("the master", take.master.effects, now.master.effects, [])
    // A region's notes rewritten in place, as kb.replaceNotes does: [beat, pitch, beats long, velocity 0..1].
    const helper = `const beat = ppqn("1.2.1") - ppqn("1.1.1")
const notes = (at, hits) => {
    const region = ref(at)
    if (region === null || region === undefined || region.optCollection === undefined) {throw new Error("no notes region " + at)}
    region.optCollection.unwrap(at + " has no notes").events.asArray().slice().forEach(event => event.box.delete())
    hits.forEach(([start, pitch, length, velocity]) => api.createNoteEvent({owner: region.box,
        position: Math.round(start * beat), duration: Math.max(1, Math.round(length * beat)), pitch, velocity}))
}
`
    const scripts = [...lines].sort(([a], [b]) => a - b).map(([bar, {code, says}]) =>
        ({bar, code: `${notes ? helper : ""}${code.join("\n")}`, says: says.join(", ")}))
    return {scripts, values, first, missing, conflicts, regions, tempo: glide}
}
