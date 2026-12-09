import {
    type Actor, type Control, type Device, type Plan, type Snapshot, type Track, type Genre, type When, target
} from "../../shared/protocol.ts"
import type {Catalog} from "./catalog.ts"
import {notDone, performStep, type Step as MemberStep} from "./members.ts"
type Step = MemberStep
import type {SessionLog} from "./sessionLog.ts"
import {type Anchor, type Direction, type Piece} from "./board.ts"
import type {Captain} from "./captain.ts"
import {isDrums} from "./analysis.ts"
import type {Knowledge, OwnSound} from "./knowledge.ts"
import {effectSteps, ownEcho, ownReverb, roleOf, styleSteps} from "./mixProfiles.ts"
import {HeavyShuffle, StraightGroove, stripPlans} from "./strips.ts"
import {effectPanel} from "./panels.ts"
import {memberActor, type MemberName} from "./team.ts"
import {type ControlDeck, Offered, Starter} from "./controls.ts"
import {StyleBook} from "./styleBook.ts"
import {soundChoice, soundsAgainst} from "./soundFit.ts"
import {entryBars, type Move, partName, type PartSpec, restyleMoves, type Rule, type Template, templateChains, templateRoles, templateText} from "./restyle.ts"
import type {Coordinator} from "./coordinator.ts"

// A style change by its template (restyle.ts, knowledge/style/): the parts by code, the style's controls, its space
// and effects once the parts are in, and each new part's strip. One per Coordinator, which hands it the style turns.

// The knowledge base's folder (main.ts reads it the same way): style templates and the producer's rules live there.
const KnowledgeDir = process.env.KNOWLEDGE_DIR ?? "../knowledge"
const TempoRange = {from: 40, to: 200}  // the composer's target tempo dial, BPM
const MaxBringIn = 6                   // parked parts offered a switch at open (a card's panel)
const ParkedDb = -40, BringInDb = -6   // a part parked by a fade (at -60 dB) comes in at -6

// What styling needs of the Coordinator beyond its public surface.
export type StylingHost = {
    log: SessionLog
    catalog: Catalog
    knowledge: Knowledge | null
    captain: Captain
    deck: ControlDeck
    project: () => string | null
    opened: () => number   // counts projects opened: work waiting on one checks it's still open (#settled)
}

export class Styling {
    readonly #c: Coordinator
    readonly #host: StylingHost
    readonly #styles: StyleBook
    // Style mix profiles waiting for their direction's parts to land: direction id → style (mixProfiles.ts).
    readonly pendingMix = new Map<string, string>()
    // A restyle's parts on their way: direction id → done once every part has landed with its own share of the mix.
    // The style's mix waits for it (2026-12-07, session 5dc69962: the mix ran while shoegaze's later parts were still
    // timed for their bars, and gave the guitars their Delays, Waveshapers and sends a second time).
    readonly #landing = new Map<string, Promise<unknown>>()
    lastStyle = ""                               // the latest style whose space and effects landed (templateReview.ts)
    #asked: { style: string, direction: string } | null = null   // the latest style asked for, landed or not
    // The style the song is going to: the latest asked for, unless the producer took it back (✗), else the last landed
    // (2026-12-08, session 4e29ebc1: "add pads" 18 s after "make it dnb" chose for no style, DnB's mix not in yet).
    get currentStyle(): string {
        return this.#asked !== null && !this.#c.board.rejected(this.#asked.direction) ? this.#asked.style : this.lastStyle
    }

    constructor(coordinator: Coordinator, host: StylingHost) {
        this.#c = coordinator
        this.#host = host
        this.#styles = new StyleBook(KnowledgeDir, host.knowledge, host.log)
    }

    // The parts playing whose sound isn't for a style (soundFit.ts), for the Team Lead's style turns.
    soundsAgainst(style: Genre, snapshot: Snapshot): string[] {
        return soundsAgainst(style, snapshot, this.#host.catalog, this.#host.knowledge?.library ?? null)
    }

    // The style templates and the producer's rules (styleBook.ts).
    templates(): Map<string, Template> {return this.#styles.templates()}
    rules(styles: ReadonlyArray<string>): Rule[] {return this.#styles.rules(styles)}
    keepGroove(part: string, said: string): Promise<string> {
        return this.#styles.keepGroove(part, said, this.lastStyle, this.#host.project()?.startsWith("scenario-") === true, () => this.#c.snapshot("full"))
    }
    learn(rule: Rule, part: Partial<PartSpec> | null): Promise<string> {
        return this.#styles.learn(rule, part, this.#host.project()?.startsWith("scenario-") === true, () => this.#c.snapshot("full"))
    }

    // A style direction by its template (restyle.ts): the parts by code, each new one handed over (drums) or crossfaded
    // over the bars given while the old fades out and is parked; the tempo as a worker's piece with an exact goal; the
    // style's space and effects (the master's included) by code once its parts are in. Answers what it does at once; the edits land in the background.
    async restyle(direction: Direction, anchor: Anchor | null, style: string, overBars: number, leaveOut: ReadonlyArray<string> = []): Promise<string> {
        const templates = this.templates(), template = templates.get(style), rules = this.rules([style])
        if (template === undefined) {return `Not done: no template for ${style}; there are ${[...templates.keys()].join(", ")}.`}
        if (this.#host.knowledge === null) {return "Not done: no knowledge base."}
        const snapshot = await this.#c.snapshot("full")
        if (snapshot === null) {return "Not done: no project open."}
        const made = restyleMoves(template, snapshot, this.#host.knowledge, this.#host.catalog, overBars > 0, leaveOut)
        if (typeof made === "string") {return `Not done: ${made}`}
        const beats = Math.max(0, overBars) * snapshot.timeline.signature[0]
        // In Perform the tempo glides (the conductor's piece); in Compose it's set at once by code, no automation written
        // (2026-12-04, the producer: "there was no reason to add automation on the tempo"). First, since every script
        // claims project.script: set while the parts are being made, it was refused.
        const [low, high] = template.tempo, bpm = snapshot.timeline.bpm
        const tempo = bpm < low ? low : bpm > high ? high : null
        // Playing on with the loop off (a Perform jam), the glide is written by code into the tempo lane from the next bar
        // (2026-12-05, a Perform session: the conductor's model took a turn first, so the glide started late, and a return
        // landed after its bars had passed and jumped). With the loop on, still the conductor's piece: stepped, not a lane.
        const perform = tempo !== null && this.#c.mode === "perform"
        const lane = perform && snapshot.playing && !snapshot.playback.loop.on
        const glide = perform && !lane
        const set = tempo !== null && !glide ? this.#tempo(direction, tempo, lane ? Math.max(1, overBars) : 0) : Promise.resolve()
        // A new lead phrased longer than the loop (lofi's eight bars in a four-bar loop): the loop widened to hear it
        // whole (2026-12-04: the producer's doubled melody had the team widen it; half a phrase is unheard otherwise).
        const loop = snapshot.playback.loop, barOf = (pos: string) => Number(pos.split(".")[0])
        const phrase = made.moves.some(move => move.role === "lead" && move.old === null) ? template.parts.lead?.phrase_bars ?? 0 : 0
        // A song made from nothing: the loop over all of it, on (2026-12-05: the producer looped bars 1–8 by hand).
        // After the tempo, never beside it: both are scripts, and the second was refused (2026-12-05, scenario dub-empty).
        const widen = made.bars !== null ? () => this.#loop(direction, 1, made.bars!)
            : loop.on && phrase > barOf(loop.to) - barOf(loop.from) ? () => this.#loop(direction, barOf(loop.from), barOf(loop.from) + phrase - 1) : null
        // Each new part on its own bar across the change's first half (restyle.ts entryBars), counted from the bar after
        // the message: bars of playing, so a loop doesn't fold them together.
        const entries = entryBars(made.moves, overBars)
        const from = {position: snapshot.playback.position, played: snapshot.playback.played}
        const moved = set.then(() => widen?.()).then(() => Promise.all(made.moves.map((move, index) => this.#move(direction, move, beats, entries[index], from, style))))
        this.#landing.set(direction.id, moved.catch(() => undefined))
        void moved
            .then(results => this.#host.log.write("board", {event: "restyle", style, direction: direction.id, results}))
            .then(() => this.#styleControls(direction, snapshot, made.moves, style))
            .catch(error => this.#host.log.write("error", {where: "style_controls", error: String(error)}))
        if (made.moves.length === 0 && tempo === null) {
            return `Everything is the ${style} template already: ${made.left.join("; ")}. Nothing assigned.\nThe template:\n${templateText(template, rules)}`
        }
        const pieces: Piece[] = [
            ...(!glide ? [] : [{kind: "tempo" as const, member: "conductor" as const, tracks: [], goal: `The tempo glides from ${Math.round(bpm)} to ${tempo} BPM.`,
                from_bar: 0, to_bar: overBars, steps: overBars > 0 ? 4 : 1, keep: ""}])
        ]
        const assigned = pieces.map(piece => this.#c.assign(direction, anchor, piece))
        const mix = this.styleMix(direction, style)
        return [`The ${style} template, by code: ${made.moves.map(move => `${move.old === null ? "new" : `${[move.old, ...move.also ?? []].map(old => `${old.ref} ${old.name}`).join(" + ")} →`} ${move.says}`).join("; ") || "no part to change"}.`,
            ...(made.left.length > 0 ? [`Left as they are: ${made.left.join("; ")}.`] : []),
            ...(tempo !== null && lane ? [`The tempo glides from ${Math.round(bpm)} to ${tempo} BPM over ${Math.max(1, overBars)} bars from the next bar, by code (in the tempo lane).`]
                : tempo !== null && !glide ? [`The tempo set to ${tempo} BPM at once.`] : []),
            ...(made.bars !== null ? [`Every part spans bars 1–${made.bars}, looped.`]
                : widen !== null ? [`The loop widened to bars ${barOf(loop.from)}–${barOf(loop.from) + phrase - 1} for the lead's ${phrase}-bar phrase.`] : []), ...assigned, mix, `The template:\n${templateText(template, rules)}`].filter(line => line !== "").join("\n")
    }

    // The template's tempo set at once, as the conductor's (a script: openDAW's setBpm, the value, no tempo lane).
    async #tempo(direction: Direction, bpm: number, bars = 0): Promise<void> {
        const code = this.#host.knowledge?.script("tempo", {bpm, bars}) ?? null
        if (code === null) {return}
        const result = await performStep(this.#c, "agent:conductor", {plan: {op: "script", code, description: bars > 0 ? `tempo gliding to ${bpm} BPM over ${bars} bars` : `tempo → ${bpm} BPM`}, when: {at: "asap"},
            says: `Tempo → ${bpm} BPM`, decided: {by: "code"}, activity: {direction: direction.id}}, "the style template's tempo")
            .catch(error => `Tempo: not done, ${String(error)}`)
        if (notDone(result)) {this.#host.log.write("error", {where: "style_tempo", error: result})}
    }

    // The loop over bars from–to (inclusive), as the Team Lead's set_loop does.
    async #loop(direction: Direction, from: number, to: number): Promise<void> {
        const code = `const {loopArea} = project.timelineBox; loopArea.from.setValue(ppqn("${from}.1.1")); loopArea.to.setValue(ppqn("${to + 1}.1.1")); loopArea.enabled.setValue(true)`
        const result = await performStep(this.#c, this.#host.captain.agent, {plan: {op: "script", code, description: `loop over bars ${from}–${to}`}, when: {at: "asap"},
            says: `Loop over bars ${from}–${to}`, decided: {by: "code"}, activity: {direction: direction.id}}, "the style's lead phrase")
            .catch(error => `Loop: not done, ${String(error)}`)
        if (notDone(result)) {this.#host.log.write("error", {where: "style_loop", error: result})}
    }

    // Each part's strip (strips.ts), added by code as the mix engineer's, one track at a time: what was added.
    async addStrips(tracks: ReadonlyArray<Track>): Promise<number> {
        let added = 0
        for (const track of tracks) {
            for (const plan of stripPlans(track)) {
                const says = plan.op === "script" ? plan.description : `${plan.op === "add_effect" ? plan.device === "Revamp" ? "EQ" : plan.device : ""} on ${track.name}, flat`
                const result = await performStep(this.#c, "agent:mix_engineer", {plan, when: {at: "asap"}, says, decided: {by: "code"}}, "the part's strip")
                if (notDone(result)) {this.#host.log.write("strip", {track: track.ref, result})} else {added++}
            }
        }
        if (added > 0) {this.#host.log.write("board", {event: "strips", tracks: tracks.map(track => track.ref), added})}
        return added
    }

    // Controls the members have from the start (2026-11-26, the producer: maybe the members should already have
    // controls based on the project when it is loaded): offered by code from what the project has, each on the card of
    // the member who'd ride it: the arranger a switch for the drums, the performer a swing dial for them (a direction
    // when moved), the sound designer a panel for a part's character effect, the mix engineer one for the master's
    // effect. Starters give way when a direction's control needs the room (offerControl).
    async starterControls(): Promise<void> {
        const project = this.#host.project()
        let snapshot: Snapshot | null = null
        for (let tries = 0; snapshot === null && tries < 20 && this.#host.project() === project; tries++) {
            snapshot = await this.#c.snapshot("full")
            if (snapshot === null) {await new Promise(resolve => setTimeout(resolve, 1000))}
        }
        if (snapshot === null || this.#host.project() !== project) {return}
        snapshot.tracks.filter(track => track.mix.mute).forEach(track => this.#host.deck.muted.set(track.ref, track.name))
        // The parts' strips first (strips.ts), so the controls below find them (the swing dial its Zeitgeist).
        if (await this.addStrips(snapshot.tracks) > 0) {
            snapshot = await this.#c.snapshot("full")
            if (snapshot === null || this.#host.project() !== project) {return}
        }
        if (this.#c.controls().length > 0) {return this.#host.deck.sendControls()}
        const starter = (control: Omit<Control, "owner">): Omit<Control, "owner"> => ({...control, ref: control.ref.replace(/^c:/, Starter)})
        const offer = (member: MemberName, controls: Array<Omit<Control, "owner">>) => controls.forEach(control => this.#c.offerControl(memberActor(member), starter(control)))
        // The composer's target tempo (2026-12-07, the producer: the composer should show a target tempo control): a move
        // takes the song there by code (Coordinator #glideTempo), its label the BPM.
        const bpm = snapshot.timeline.bpm
        offer("composer", [{ref: "c:tempo", kind: "intent", widget: "dial", label: `Tempo: ${Math.round(bpm)} BPM`, low: `${TempoRange.from} BPM`,
            high: `${TempoRange.to} BPM`, value: Math.max(0, Math.min(1, (bpm - TempoRange.from) / (TempoRange.to - TempoRange.from))), tempo: {...TempoRange},
            meaning: "The song's target tempo: a move glides it there over 2 bars (at once in Compose)"}])
        const sounding = snapshot.tracks.filter(track => !track.mix.mute)
        const drums = sounding.find(isDrums)
        if (drums !== undefined) {
            offer("arranger", [{ref: `c:${drums.ref}_in`, kind: "direct", widget: "switch", label: drums.name.slice(0, 30), low: "out", high: "in",
                meaning: `The ${drums.name} dropped out or back in`, value: 1, bind: [{ref: `${drums.ref}.mix.mute`, from: 1, to: 0}]}])
            // Swing is the drums' Zeitgeist groove amount (2026-11-27, the producer: "shouldn't swing just be an automation
            // change on zeitgeist?"; an intent dial went to a model, a 20 s job, and its glides between takes did nothing):
            // a direct dial on it, set at once by code. A drum part with no Zeitgeist keeps the intent dial.
            const groove = drums.midiEffects.flatMap(effect => effect.key === "Zeitgeist" ? effect.params ?? [] : [])
                .find(param => param.ref.endsWith(".groove/amount"))
            offer("performer", [groove !== undefined
                // From straight (0.5: below it pushes the off-beats early) to a heavy shuffle.
                ? {ref: `c:${drums.ref}_swing`, kind: "direct", widget: "dial", label: `Swing: ${drums.name}`.slice(0, 30), low: "straight", high: "shuffled",
                    value: Math.max(0, Math.min(1, (groove.value - StraightGroove) / (HeavyShuffle - StraightGroove))),
                    meaning: `How swung the ${drums.name} plays: its groove's shuffle amount`, bind: [{ref: groove.ref, from: StraightGroove, to: HeavyShuffle}]}
                : {ref: `c:${drums.ref}_swing`, kind: "intent", widget: "dial", label: `Swing: ${drums.name}`.slice(0, 30),
                    low: "as it plays", high: "shuffled", value: 0, meaning: `How swung the ${drums.name} plays: up from where it is asks the performer for more swing, in proportion`}])
        }
        // The parts parked to bring in (2026-12-07, the producer: a few parked tracks to kick off the demo, faster than a
        // new part; session 4a4d7aa2, demo_bach's bass, drums and pad muted, no control for them): a switch each on the
        // arranger's card, one panel, in at a click (the page switches a parked instrument back on as it's unmuted). One
        // parked by a fade sits at -60 dB: it comes in at -6.
        const parked = snapshot.tracks.filter(track => track.mix.mute && track.device !== null).slice(0, MaxBringIn)
        offer("arranger", parked.map(track => ({ref: `c:${track.ref}_in`, kind: "direct", widget: "switch", label: track.name.slice(0, 30),
            low: "out", high: "in", value: 0, group: "Parts to bring in", meaning: `The ${track.name}, parked: in brings it in at once, out parks it again`,
            bind: [{ref: `${track.ref}.mix.mute`, from: 1, to: 0},
                ...(track.mix.volume <= ParkedDb ? [{ref: `${track.ref}.mix.volume`, from: track.mix.volume, to: BringInDb}] : [])]})))
        const panelOf = (devices: ReadonlyArray<Device>, where: string, keys: ReadonlyArray<string>) => devices
            .filter(device => device.enabled && keys.includes(device.key)).map(device => effectPanel(device, where))
            .find(panel => panel.some(control => control.widget === "dial")) ?? []
        // The sound designer a choice of sounds for the melody and the bass (2026-12-07, the producer: the first read should
        // offer instrument alternatives, something to play with while the first style is built), picked in code at once.
        const knowledge = this.#host.knowledge
        // A soundfont names its sound once it's loaded (page/Adapter.ts soundOf), seconds after the project opens.
        let loaded = sounding
        for (let tries = 0; tries < 10 && loaded.some(track => track.device?.key === "Soundfont" && track.device.sound === undefined); tries++) {
            await new Promise(resolve => setTimeout(resolve, 1000))
            if (this.#host.project() !== project) {return}
            loaded = (await this.#c.snapshot("full"))?.tracks.filter(track => !track.mix.mute) ?? loaded
        }
        const choice = async (role: string) => {
            const track = loaded.find(candidate => roleOf(candidate) === role)
            if (track === undefined) {return null}
            // A preset from a soundfont outside the library (demo_bach's Concert Harp): the page says which, to switch back to.
            const own = track.device?.key === "Soundfont" && knowledge?.samples?.sound(track.device.sound ?? "") === null ? await this.#ownSound(track) : null
            return soundChoice(track, knowledge?.samples ?? null, knowledge?.library ?? null, `c:${track.ref}_sound`, null, own)
        }
        const melody = (await choice("lead")) ?? (await choice("chords")), bass = await choice("bass")
        if (melody !== null) {offer("sound_designer", [melody])}
        offer("sound_designer", sounding.map(track => panelOf(track.effects, track.name, ["Crusher", "Waveshaper", "Tidal", "Revamp"])).find(panel => panel.length > 0) ?? [])
        if (bass !== null) {offer("sound_designer", [bass])}
        const master = panelOf(snapshot.master.effects, "the master", ["Revamp", "Reverb", "DattorroReverb", "Delay", "Compressor", "Crusher", "Waveshaper", "Tidal"])
        offer("mix_engineer", master.length > 0 ? master
            : sounding.map(track => panelOf(track.effects, track.name, ["Reverb", "DattorroReverb", "Delay"])).find(panel => panel.length > 0) ?? [])
        this.#host.log.write("board", {event: "starter_controls", controls: this.#c.controls().map(control => control.ref)})
    }

    // A Soundfont track's file and preset as the page has them, for a choice to switch back to (knowledge.ts ownSound).
    ownSound(track: Track): Promise<OwnSound | null> {return this.#ownSound(track)}
    async #ownSound(track: Track): Promise<OwnSound | null> {
        const code = `const box = ref(${JSON.stringify(track.ref)}).inputAdapter.unwrap().box
            const file = box.file.targetVertex.unwrap().box
            return {uuid: lib.std.UUID.toString(file.address.uuid), file: file.fileName.getValue(), preset: box.presetIndex.getValue()}`
        const {ok, value} = await this.#c.look("agent:sound_designer", code)
        if (!ok) {return null}
        try {
            let read = JSON.parse(value) as unknown
            if (typeof read === "string") {read = JSON.parse(read)}
            const {uuid, file, preset} = read as { uuid: string, file: string, preset: number }
            return typeof uuid === "string" && typeof preset === "number" ? {uuid, file, preset, name: track.device?.sound?.split("/").at(-1) ?? "its own"} : null
        } catch {return null}
    }

    // A style's controls spread over the members who made it (2026-11-26, the producer: in a big direction like a new
    // style more members should show controls), offered by code once its pieces have landed, each where a producer
    // rides that side of it: the arranger a switch dropping the new drums out and back in, the mix engineer a panel for
    // the master's new effect, the sound designer one for a new part's character effect. Each as many as the card's
    // limits allow; the Team Lead's dial for the style stays its own.
    async #styleControls(direction: Direction, before: Snapshot, moves: ReadonlyArray<Move>, style: string): Promise<void> {
        if (!(await this.#settled(direction.id, 0, 120_000))) {return}
        const after = await this.#c.snapshot("full")
        if (after === null) {return}
        const fresh = after.tracks.filter(track => !before.tracks.some(old => old.ref === track.ref) && !track.mix.mute)
        const said: Array<[MemberName, string]> = []
        const offer = (member: MemberName, controls: Array<Omit<Control, "owner">>, line: string) => {
            if (controls.length === 0) {return}
            const results = controls.map(control => this.#c.offerControl(memberActor(member), {...control, direction: direction.id}))
            if (results[0]?.startsWith(Offered)) {said.push([member, line])} else {this.#host.log.write("tweak_dial", {member, said: results[0]})}
        }
        // Up to three of its new parts, the drums first, then as the style brought them in (2026-12-09, the producer: "for
        // each style change, try to show up to 3 instruments - it will make it easier for me to refer to them and play while
        // the agents are working"), one panel, its switches one to a line.
        const drums = fresh.find(track => moves.some(move => move.role === "drums" && move.name === track.name)) ?? fresh.find(isDrums)
        const byMove = moves.map(move => fresh.find(track => track.name === move.name)).filter((track): track is Track => track !== undefined)
        const parts = [...new Set([...(drums === undefined ? [] : [drums]), ...byMove, ...fresh])].slice(0, 3)
        if (parts.length > 0) {
            const label = ({dnb: "DnB", lofi: "Lofi", boombap: "Boom bap", edm: "EDM", rnb: "R&B"} as Record<string, string>)[style]
                ?? `${style.charAt(0).toUpperCase()}${style.slice(1)}`
            const names = parts.map(track => track.name)
            offer("arranger", parts.map(track => ({ref: `c:${track.ref}_in`, kind: "direct" as const, widget: "switch" as const, label: track.name.slice(0, 30),
                low: "out", high: "in", group: `${label} parts`, meaning: `The ${track.name} dropped out or back in`, value: 1,
                bind: [{ref: `${track.ref}.mix.mute`, from: 1, to: 0}]})),
                `Switches on my card drop the ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} out and bring ${names.length === 1 ? "it" : "them"} back.`)
        }
        const paneled = (devices: ReadonlyArray<Device>, where: string) => devices.filter(device => device.enabled)
            .map(device => effectPanel(device, where)).find(panel => panel.some(control => control.widget === "dial")) ?? []
        // The style's effects: added, or set by it (the lofi master's EQ was there already, its bands set by the piece).
        const touched = (now: ReadonlyArray<Device>, was: ReadonlyArray<Device>) => now.filter(effect => {
            const old = was.find(candidate => candidate.ref === effect.ref)
            return old === undefined || old.enabled !== effect.enabled || (effect.params ?? []).some(param =>
                Math.abs(param.value - (old.params ?? []).find(candidate => candidate.ref === param.ref)!.value) > 1e-6)
        })
        const master = paneled(touched(after.master.effects, before.master.effects), "the master")
        offer("mix_engineer", master, `The master's ${master[0]?.group?.split(" on ")[0] ?? "effect"} has a panel on my card.`)
        // Character: a new part's effect first, else one the style put on a part it kept (the bass's tone).
        const sounding = after.tracks.filter(track => !track.mix.mute)
        const character = [...fresh, ...sounding.filter(track => !fresh.includes(track))].map(track => paneled(
            touched(track.effects, before.tracks.find(old => old.ref === track.ref)?.effects ?? []), track.name)).find(panel => panel.length > 0) ?? []
        offer("sound_designer", character, `The ${character[0]?.group ?? "character"} has a panel on my card.`)
        // After the Team Lead's reply on what was built (2026-12-05, edb70adb: the conductor's drums switch was the first
        // line of a new trap beat, before anything said what the beat was).
        if (said.length > 0) {await this.#host.captain.turnsDone()}
        said.forEach(([member, line]) => this.#c.say(memberActor(member), line, direction.id))
    }

    // One template part: its new track made on its entry bar, then (crossfading) faded up over the change's bars left
    // while its old part fades down, the old parked. Its own effects and sends go on as it arrives (#mixPart), not with
    // every other part's once all have landed.
    async #move(direction: Direction, move: Move, beats: number, entry = 0, from?: { position: number, played: number }, style?: string): Promise<string> {
        const agent = this.#host.captain.agent
        const step = (plan: Plan, says: string, when: When = {at: "next", unit: "bar"}) => performStep(this.#c, agent, {plan, when, says,
            decided: {by: "code"}, activity: {direction: direction.id}}, `the style template: ${move.says}`)
        if (move.code === null) {return this.#keep(direction, move, beats)}
        const made = await step({op: "script", code: move.code, description: move.says}, move.says,
            from === undefined ? {at: "next", unit: "bar"} : {at: "bar", bar: entry + 1, from})
        if (notDone(made)) {return made}
        const now = await this.#c.snapshot()
        const track = now?.tracks.filter(candidate => candidate.name === move.name).at(-1)
        const results = [made]
        const olds = move.old === null ? [] : [move.old, ...move.also ?? []]
        const park = async () => {for (const old of olds) {results.push(await step({op: "set", ref: `${old.ref}.mix.mute`, to: 1}, `${old.name} parked`))}}
        if (move.old !== null && (move.handover || beats === 0)) {
            await park()
            return results.join("; ")
        }
        if (track !== undefined) {
            const bpb = now!.timeline.signature[0]
            const over = Math.max(bpb, beats - entry * bpb)
            const up = step({op: "ramp", ref: `${track.ref}.mix.volume`, to: move.level_db, beats: over}, `${move.name} fading in`)
            // The page parks the old part itself once its fade has landed (park), so a restart mid-fade can't lose it.
            const down = olds.map(old => step({op: "ramp", ref: `${old.ref}.mix.volume`, to: -60, beats: over, park: true},
                `${old.name} fading out, then parked`))
            const mixed = style === undefined ? Promise.resolve("") : this.#mixPart(direction, style, track.ref)
            results.push(...await Promise.all([up, ...down, mixed]))
            return results.filter(result => result !== "").join("; ")
        }
        await park()
        return results.filter(result => result !== "").join("; ")
    }

    // A part the template keeps (the song's own bass, 2026-11-26): a Revamp put on open, then its high- and low-pass and
    // the part's level glide to the template's over the bars given (at least a bar: nothing jumps).
    async #keep(direction: Direction, move: Move, beats: number): Promise<string> {
        const track = move.old!
        const over = Math.max(beats, 4)
        const step = (plan: Plan, says: string, then?: MemberStep["then"]) => performStep(this.#c, this.#host.captain.agent, {plan, when: {at: "next", unit: "bar"}, says,
            decided: {by: "code"}, activity: {direction: direction.id}, ...(then !== undefined ? {then} : {})}, `the style template: ${move.says}`)
        const results: Array<Promise<string>> = []
        if (Math.abs(track.mix.volume - move.level_db) > 0.5) {
            results.push(step({op: "ramp", ref: `${track.ref}.mix.volume`, to: move.level_db, beats: over}, `${track.name} to ${move.level_db} dB`))
        }
        // Its instrument's settings (the lofi Cubed's filter), each gliding there; a stepped one (a waveform) steps.
        for (const {param, value} of move.settings ?? []) {
            results.push(step({op: "ramp", ref: `${track.ref}.in.${param}`, to: value, beats: over}, `${track.name}'s ${param} to ${value}`))
        }
        const tone = move.tone
        // Its strip's Revamp, toned where it is (every playing part has one, flat, strips.ts).
        if (tone !== undefined && move.revamp !== undefined) {
            results.push(step({op: "ramp", ref: `${move.revamp}.lowPass/frequency`, to: tone.high_cut, beats: over}, `${track.name} low-passed to ${tone.high_cut} Hz`))
            results.push(step({op: "ramp", ref: `${move.revamp}.highPass/frequency`, to: tone.low_cut, beats: over}, `${track.name} high-passed at ${tone.low_cut} Hz`))
        } else if (tone !== undefined) {
            results.push(step({op: "add_effect", track: track.ref, device: "Revamp", factory: "Revamp", settings: [
                {param: "highPass/enabled", value: 1}, {param: "highPass/frequency", value: 20},
                {param: "lowPass/enabled", value: 1}, {param: "lowPass/frequency", value: 20000}]}, `${track.name}: a Revamp, open`, added => {
                const ramp = (path: string, to: number, says: string): MemberStep[] => {
                    const param = added.params?.find(one => one.ref === `${added.ref}.${path}`)
                    return param === undefined ? [] : [{plan: {op: "ramp", ref: param.ref, to, beats: over}, when: {at: "next", unit: "beat"}, says}]
                }
                return [...ramp("lowPass/frequency", tone.high_cut, `${track.name} low-passed to ${tone.high_cut} Hz`),
                    ...ramp("highPass/frequency", tone.low_cut, `${track.name} high-passed at ${tone.low_cut} Hz`)]
            }))
        }
        return (await Promise.all(results)).join("; ")
    }

    // A style's mix (mixProfiles.ts): applied by code once the direction's parts have landed (no job running, nothing
    // staged or on its way), so new parts get their place too; every pan and send glides. A later call in the same
    // direction changes the style still waiting.
    styleMix(direction: Direction, style: string): string {
        const templates = this.templates(), template = templates.get(style)
        if (template === undefined) {return `Not done: no style template for ${style}; there are ${[...templates.keys()].join(", ")}.`}
        const waiting = this.pendingMix.has(direction.id)
        this.pendingMix.set(direction.id, style)
        this.#asked = {style, direction: direction.id}
        if (!waiting) {void this.#mixWhenLanded(direction)}
        return `The ${style} space (${template.space.summary}) and effects go on once this direction's parts have landed, each change gliding over 2 bars.`
    }

    // Waits (after a grace, for pieces assigned in the same turn) until a direction's work has landed, at most maxMs:
    // true then; false if another project opened meanwhile, so what was waiting is moot.
    async #settled(direction: string, graceMs: number, maxMs: number): Promise<boolean> {
        const opened = this.#host.opened()
        const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
        if (graceMs > 0) {await pause(graceMs)}
        const deadline = Date.now() + maxMs
        while (this.#c.board.busy(direction) && Date.now() < deadline && this.#host.opened() === opened) {await pause(1000)}
        return this.#host.opened() === opened
    }

    // A style's space and effects on the project as it is, each step with who does it: the space and the master are the
    // mix engineer's; a part's own chain (its character) the sound designer's. Keyed by chain: one device at a time on
    // each (two added to one track at once would claim it twice).
    #mixItems(style: string, template: Template, snapshot: Snapshot): Map<string, Array<{ step: Step, by: Actor }>> {
        // The parts whose template gives their own tone keep its cuts (mixProfiles.ts, effectSteps).
        const own = new Set([...Object.values(template.parts).flatMap(spec => spec?.tone === undefined ? [] : [partName(spec, style)]),
            ...(template.layers ?? []).flatMap(layer => layer.tone === undefined ? [] : [layer.name])].filter((name): name is string => name !== null))
        const roleBy = templateRoles(template)
        const placed = styleSteps(style, template.space, snapshot, roleBy, ownReverb(template.effects, template.space, roleBy, templateChains(template)),
            ownEcho(template.effects, template.space, roleBy, templateChains(template)))
            .steps.map(step => ({step, by: memberActor("mix_engineer")}))
        const effected = effectSteps(style, template.effects, snapshot, this.#host.catalog, own, roleBy, templateChains(template)).map(step => ({step,
            by: memberActor(step.plan.op === "add_effect" ? step.plan.track === "master" ? "mix_engineer" : "sound_designer"
                : "ref" in step.plan && step.plan.ref.startsWith("master.") ? "mix_engineer" : "sound_designer")}))
        const chains = new Map<string, Array<{ step: Step, by: Actor }>>()
        for (const item of [...placed, ...effected]) {
            const key = target(item.step.plan).replace(/\.(fx\d+\..*|effects)$/, ".effects")
            chains.set(key, [...chains.get(key) ?? [], item])
        }
        return chains
    }

    async #runChains(direction: Direction, style: string, chains: Map<string, Array<{ step: Step, by: Actor }>>): Promise<string[]> {
        return (await Promise.all([...chains.values()].map(async chain => {
            const done: string[] = []
            for (const {step, by} of chain) {
                if (this.#c.board.rejected(direction.id)) {break}
                done.push(await performStep(this.#c, by, {...step, decided: {by: "code"}, activity: {direction: direction.id}}, `the ${style} space and effects`))
            }
            return done
        }))).flat()
    }

    // A new part's own share of its style's mix, as it arrives: its pan, its sends and its chain (the bus made with the
    // first send). The style's mix, once every part has landed, does the rest (the master, the parts kept), and finds
    // this part's done already.
    async #mixPart(direction: Direction, style: string, ref: string): Promise<string> {
        const template = this.templates().get(style)
        const snapshot = template === undefined || this.#c.board.rejected(direction.id) ? null : await this.#c.snapshot("full")
        if (template === undefined || snapshot === null || this.#c.board.rejected(direction.id)) {return ""}
        const chains = this.#mixItems(style, template, snapshot)
        const ours = new Map([...chains].filter(([key, chain]) => key === ref || key.startsWith(`${ref}.`)
            || chain.some(({step}) => step.plan.op === "send" && step.plan.track === ref)))
        const results = await this.#runChains(direction, style, ours)
        return results.filter(result => notDone(result)).join("; ")
    }

    async #mixWhenLanded(direction: Direction): Promise<void> {
        // A grace for pieces assigned in the same turn, then until its work has landed (at most 5 minutes).
        if (!(await this.#settled(direction.id, 4000, 5 * 60_000))) {
            this.pendingMix.delete(direction.id)
            return
        }
        // The restyle's parts, timed for later bars, aren't on the board yet: wait for every one, then for what they set off.
        const landing = this.#landing.get(direction.id)
        if (landing !== undefined) {
            await landing
            this.#landing.delete(direction.id)
            if (!(await this.#settled(direction.id, 0, 60_000))) {
                this.pendingMix.delete(direction.id)
                return
            }
        }
        const style = this.pendingMix.get(direction.id)
        this.pendingMix.delete(direction.id)
        // Taken back (✗) while its parts landed: its space and effects would go on what came back (session 7c52f42f:
        // DnB's pans and sends landed on the jazz parts 23 s after the ✗).
        if (this.#c.board.rejected(direction.id)) {
            this.#host.log.write("board", {event: "style_mix_skipped", style, direction: direction.id})
            return
        }
        const template = style === undefined ? undefined : this.templates().get(style)
        const snapshot = template === undefined ? null : await this.#c.snapshot("full")
        if (style === undefined || template === undefined || snapshot === null) {return}
        const results = await this.#runChains(direction, style, this.#mixItems(style, template, snapshot))
        this.#host.log.write("board", {event: "style_mix", style, direction: direction.id, results})
        // ✗ while it was going on (session 3f88ecbf, the scenario direction-cancel-jazz: the ✗ a second after the jazz
        // mix began, its pans and sends landed on the DnB parts after the take-back): once they're in, taken back too.
        if (this.#c.board.rejected(direction.id)) {
            const [beats] = snapshot.timeline.signature
            await new Promise(resolve => setTimeout(resolve, Math.round(60_000 / snapshot.timeline.bpm * beats) + 500))
            this.#c.takeBackAgain(direction.id)
            return
        }
        const missed = results.filter(result => notDone(result))
        if (missed.length > 0) {this.#c.jobLate(null, `the ${style} space and effects: ${missed.join("; ")}`, direction)}
        // The team's version of the style, as it stands now its space and effects are in: what the producer's edits are
        // read against (templateReview.ts).
        // Kept once its fades have played out (an added effect comes in from nothing over bars: kept mid-fade, its wet
        // read as the producer's edit) and the team has nothing running or coming (2026-12-04, session 2826ccf5: kept
        // with 3 parts while the Team Lead, on a worker's report, was still assigning the bass and pad), at most 3 minutes on.
        this.lastStyle = style
        const settledValues = (snapshot: Snapshot) => JSON.stringify([snapshot.master, snapshot.timeline.bpm, snapshot.tracks.map(track =>
            [track.ref, track.device?.name, track.mix, track.sends, track.effects.map(effect => effect.params?.map(param => param.value)),
                track.regions.map(region => [region.from, region.to, (region.notes ?? []).length])])])
        // The producer's first edit by hand ends the wait: the version before it is the team's.
        const hands = this.#c.handCount
        let landed = await this.#c.snapshot("full")
        for (let tries = 0; landed !== null && tries < 60; tries++) {
            await new Promise(resolve => setTimeout(resolve, 3000))
            const now = await this.#c.snapshot("full")
            if (now === null || this.#c.handCount !== hands) {break}
            const still = settledValues(now) === settledValues(landed) && !this.#c.board.busy()
            landed = now
            if (still) {break}
        }
        if (landed !== null) {this.#host.log.write("review_snapshot", {by: "team", style, direction: direction.id, snapshot: landed})}
    }
}
