import {Terminable, Terminator, UUID} from "@opendaw/lib-std"
import {Interpolation, PPQN, ppqn} from "@opendaw/lib-dsp"
import {Address, Box, DeleteUpdate, PrimitiveUpdate, Update} from "@opendaw/lib-box"
import {
    AudioBusFactory, AudioRegionBoxAdapter, AudioUnitBoxAdapter, AutomatableParameterFieldAdapter, AuxSendBoxAdapter, DeviceBoxAdapter, Devices,
    ColorCodes, EffectDeviceBoxAdapter, InterpolationFieldAdapter, NoteRegionBoxAdapter, PlayfieldDeviceBoxAdapter, RegionOverlap, SoundfontDeviceBoxAdapter,
    TempoRange, TrackBoxAdapter, TrackType, ValueRegionBoxAdapter
} from "@opendaw/studio-adapters"
import {
    AudioBusBox, AudioRegionBox, AudioUnitBox, AuxSendBox, MaximizerDeviceBox, NoteEventBox, NoteEventCollectionBox, NoteRegionBox, SoundfontFileBox, TrackBox, ValueEventBox, ValueEventCollectionBox, ValueRegionBox
} from "@opendaw/studio-boxes"
import {AudioSendRouting, AudioUnitType, IconSymbol} from "@opendaw/studio-enums"
import {EffectFactories, type EffectFactory, type Project, RegionClipResolver, StudioPreferences} from "@opendaw/studio-core"
import type {
    Actor, AddEffectPlan, Apply, BackendToPage, Change, Content, Detail, Device, FailReason, Note, ParamState, Playback, Region,
    AutomatePlan, ModulatePlan, RemoveEffectPlan, ScriptPlan, SendPlan, SessionMode, Snapshot, Status, Track
} from "@/takedo_shared/protocol"
import {numeric, primitives} from "./Catalog"
import {touchedBetween} from "@/takedo_shared/touched"
import {Clock} from "./Clock"
import {ceilingOf, type Correction, guardField} from "./Guard"
import {runLook, runScript, type ScriptEnv, scriptEnv, serialize} from "./Scripting"
import {loadTakedoPresets} from "./Samples"
import {channelState, onStateReadError, unstick} from "./EngineState"
import {beat} from "./Meter"
import type {Connection} from "./Connection"

// The page half of the bus (TAKEDO_API.md, "Overview"): the only TakeDo code that touches openDAW. Holds the ref map,
// answers snapshot queries, applies plans and reports changes. No planning and no claims: those are the backend's.
// One Adapter per open project.
//
// Plans (protocol.ts): set and ramp a parameter (a mix control, an effect's, an instrument's), modulate it, automate it
// (points drawn into its lane), add, remove and send to effects, and scripts (any edit, as one undoable step). Each waits
// for its landing (#land: a bar of playing, the next bar or beat, at once; at once in compose), then is written:
// - perform, playing with the loop off: into the parameter's automation lane where it lands (#automate), so the song
//   and its export keep each change in its place; bars already played are the producer's take;
// - perform otherwise: the mixer's setting, a ramp applied the way a knob drag is (one undo step); a parameter with a
//   lane is refused, since writing it would switch the lane off until stop;
// - compose: the setting for the whole song, clearing its lane; a part or effect taken out is deleted, not parked.
// Value changes are reported (change events, with who made them).

const StallSeconds = 3            // a playhead stuck this long while playing: the engine has stalled
const RampWriteMs = 40
const EngineSettleMs = 3000      // an engine start this soon after the adapter is the project opening, not a restart
const ParkAfterMs = 2000         // a track muted this long has its instrument and effects switched off (#watchParking)
const GlideBeats = 0.25          // the shortest change of a continuous value: a sixteenth's glide, never a jump
const HeartbeatSeconds = 5     // a heartbeat to the session log (Meter.ts)
const EffectFadeBeats = 1        // an effect added or parked fades through its wet or mix over a beat
const ModulationLabel = "Modulation"   // a modulate plan's region (#modulate), found again by its label
const AutomationLabel = "Automation"   // an automate plan's region (#draw), found again by its label
const MaxPoints = 512
const LeadMs = 200              // edits land at least this far ahead of the playhead (STRATEGY.md, "Timing")
const GestureFoldMs = 300       // value changes on a ref with no further change for this long form one change event

type Param = { ref: string, label: string, parameter: AutomatableParameterFieldAdapter }
type Effect = { ref: string, label: string, adapter: EffectDeviceBoxAdapter }
type AnyRegionBoxAdapter = ReturnType<TrackBoxAdapter["regions"]["collection"]["asArray"]>[number]
// after: in a loop, a landing past its end waits for this much playing (pulses) rather than a position.
type Landing = { at: ppqn, after?: number } | { error: FailReason, detail: string }
// Every request's progress, for the team view's cards: its agent, what it does in words, and its latest status.
export type Activity = { request: Apply, label: string, status: Status }

// The device type: the box name without "DeviceBox" ("Vaporisateur") or "Box" (composites: "InstrumentComposite").
export const deviceKey = (box: Box): string => box.name.replace(/(Device)?Box$/, "")
const describe = (device: DeviceBoxAdapter): Device =>
    ({key: deviceKey(device.box), name: device.labelField.getValue(), enabled: device.enabledField.getValue(), ...soundOf(device)})
// A soundfont's file and preset ("GeneralUser GS/Accordion"), once loaded.
const soundOf = (device: DeviceBoxAdapter): { sound?: string, drums?: boolean } => {
    if (!(device instanceof SoundfontDeviceBoxAdapter)) {return {}}
    const file = device.box.file.targetVertex.match({none: () => "", some: vertex => (vertex.box as SoundfontFileBox).fileName.getValue()})
    const preset = device.preset.match({none: () => null, some: preset => preset})
    return file !== "" && preset !== null ? {sound: `${file}/${preset.header.name}`, ...(preset.header.bank >= 120 ? {drums: true} : {})} : {}
}
// What a note triggers, where openDAW says: a Playfield's pads (the slot index is the MIDI note).
const content = (device: DeviceBoxAdapter): { content?: Content } =>
    device instanceof PlayfieldDeviceBoxAdapter
        ? {content: {pads: device.samples.adapters().map(pad => ({note: pad.indexField.getValue(), name: pad.fileLabel,
            volume: numeric(pad.namedParameter.volume.getValue()), mute: pad.namedParameter.mute.getValue() === true}))}}
        : {}
// By the field's kind, not its value: a value written as a number into a switch would otherwise make every later write
// a number too (2026-11-25, found while chasing a stuck mute).
const isSwitch = (parameter: AutomatableParameterFieldAdapter): boolean => typeof parameter.field.initValue === "boolean"
const isStepped = (parameter: AutomatableParameterFieldAdapter): boolean =>
    isSwitch(parameter) || !parameter.valueMapping.floating()
// A level in dB (a volume, a send) glides by its power, not its dB (2026-12-04, the producer: "i don't want to fade to
// silence when changes are being made"): a part fading out from -14 to -60 while another fades in from -60 to -14, each
// straight in dB, were both near -37 halfway, a 20 dB hole in the song; by power each is 3 dB down there and the two
// sum to the level they started at. A small move sounds the same either way.
const isDecibel = (parameter: AutomatableParameterFieldAdapter): boolean =>
    !isSwitch(parameter) && parameter.stringMapping.x(parameter.getValue() as never).unit.toLowerCase() === "db"
const SilentDb = -60
const sweep = (parameter: AutomatableParameterFieldAdapter, from: number, to: number, progress: number): number => {
    if (progress >= 1) {return to}
    if (!isDecibel(parameter) || from === to) {return from + (to - from) * progress}
    const power = (db: number): number => db <= SilentDb ? 0 : Math.pow(10, db / 10)
    const mixed = power(from) + (power(to) - power(from)) * progress
    return mixed <= 0 ? Math.min(from, to) : Math.max(Math.min(from, to), 10 * Math.log10(mixed))
}
const print = (parameter: AutomatableParameterFieldAdapter, playing: unknown = parameter.getValue()): string => {
    const {value, unit} = parameter.stringMapping.x(playing as never)
    return unit === "" ? value : `${value} ${unit}`
}
const effectFactory = (name: string): EffectFactory | null =>
    (EffectFactories.AudioNamed as Record<string, EffectFactory>)[name] ?? null
const errorText = (error: unknown): string =>
    error instanceof Error ? `${error.name}: ${error.message}` : String(error)
type Pending = { change: Change, actor: Actor, request?: string, timer: ReturnType<typeof setTimeout> }

// A recorded jam with the loop off keeps going (#keepGoing): this many bars before the song's end, it grows by this many.
const KeepAheadBars = 4
const KeepGoingBars = 16

type NoteEventCollectionAdapter = ReturnType<NoteRegionBoxAdapter["optCollection"]["unwrap"]>
type Kept = { region: NoteRegionBoxAdapter, saved: number[][], notes: string, at: ppqn, loop: [number, number] }
// A part's notes, each as its fields' values. Read from the boxes: the adapter's list of events catches up only when the
// edit ends, so mid-edit it still shows the notes from before.
const noteFields = (collection: NoteEventCollectionAdapter): number[][] => collection.box.events.pointerHub.incoming()
    .map(pointer => pointer.box).filter((box): box is NoteEventBox => box instanceof NoteEventBox)
    .map(event => [event.position, event.duration, event.pitch, event.velocity, event.playCount, event.playCurve, event.cent, event.chance]
        .map(field => field.getValue()))
// As text, to tell whether a script changed them.
const notesText = (fields: number[][]): string => fields.map(note => note.join()).sort().join("|")

export class Adapter implements Terminable {
    readonly #terminator = new Terminator()
    readonly #project: Project
    readonly #connection: Connection
    readonly #clock = new Clock()                               // keeps landings and ramps going in a hidden tab
    readonly #refs = new Map<string, string>()                 // audio unit address → track ref, never reused
    readonly #unitLabels = new Map<string, string>()           // audio unit address → its last label (a track deleted by hand, named)
    #auditionEnding = false                                    // the sound tab's auditioned tracks being taken out
    readonly #effectRefs = new Map<string, string>()           // effect address → effect ref (t1.fx1), never reused
    readonly #nextEffect = new Map<string, number>()           // track ref → its next effect number
    readonly #regionRefs = new Map<string, string>()           // region address → region ref, never reused
    readonly #held = new Set<string>()                          // parameter addresses the producer holds
    #hands: Array<Record<string, unknown>> = []              // dial moves carried out, for the heartbeat (diagnosis)
    readonly #hand = new Map<string, { parameter: AutomatableParameterFieldAdapter, at: ppqn, from: number, to: number, heard?: number }>() // a gesture under way, written into its lane (recorded, or over a lane in a jam)
    readonly #lastTouched = new Map<string, number>()           // ref → seq of its last change by someone else
    readonly #pending = new Map<string, Pending>()              // ref → gesture being folded
    #params: ReadonlyArray<Param> | null = null                 // cached until the project's structure changes
    #nextTrack = 1
    #nextRegion = 1
    #seq = 0
    #revision = 0                                               // every box graph update (UI state included)
    #applying: { actor: Actor, request: string } | null = null  // set around our own writes (origin tagging)
    readonly #parked = new Map<string, { instrument: boolean, effects: Address[] }>()  // unit address → what parking switched off
    readonly #mutedSince = new Map<string, number>()            // unit address → when it was last seen go muted
    #parking = false                                            // around parking's own writes: housekeeping, not a change
    readonly #waking = new Map<string, number>()                // unit address → until when it stays on, an unmute on its way
    readonly #seen = new Set<string>()                          // unit addresses parking has looked at once (#watchParking)
    #auditioning: AudioUnitBox[] = []                            // the Sounds tab's audition track, while it plays
    #lastAgentEdit: { label: string, steps: number } | null = null   // the latest script or added effect, for a crash
    #historySteps = 0
    #played = 0                                                 // pulses played, through each pass of the loop
    #lastPosition = 0
    readonly #ramping = new Map<string, string>()               // parameter address → the request ramping it now
    readonly #landedAt = new Map<string, number>()              // a control (its tN ref) → the latest-sent set or ramp landed on it, by #order
    readonly #landsOn = new Map<string, ppqn>()                 // a request writing a lane → the position it lands on (#land, #writeFrom)
    readonly #order = new Map<string, number>()                 // a request not yet final → its place in the order sent
    #sent = 0                                                   // requests received, numbered in order (#order)
    #touched: Map<string, { address: Address, previous: unknown }> | null = null   // what a running script changed, first value
    #updates = 0                                                // updates a running script made
    readonly #env: ScriptEnv
    readonly #activity = new Set<(activity: Activity) => void>()
    readonly #labels = new Map<string, string>()                // request id → what it does, while it's open
    readonly #cancelled = new Set<string>()                     // requests taken back while waiting for their bar

    constructor(project: Project, connection: Connection) {
        this.#project = project
        this.#connection = connection
        this.#env = scriptEnv(project, ref => this.#resolve(ref), () => this.snapshot(), () => this.#bar(),
            position => this.#pos(position), () => this.#composing())
        void loadTakedoPresets()
        this.#terminator.own(connection.subscribeMessages(message => this.#receive(message)))
        this.#terminator.own(project.boxGraph.subscribeToAllUpdates({onUpdate: update => this.#observe(update)}))
        const onHold = (event: Event): void => {
            if (!(event instanceof CustomEvent)) {return}
            const {parameter, held} = event.detail ?? {}
            if (!(parameter instanceof AutomatableParameterFieldAdapter)) {return}
            const address = parameter.address.toString()
            if (held) {this.#held.add(address)} else {this.#held.delete(address)}
        }
        document.addEventListener("parameter-hold", onHold)
        this.#terminator.own({terminate: () => document.removeEventListener("parameter-hold", onHold)})
        this.#terminator.own(project.editing.subscribe(() => {this.#historySteps++}))
        this.#lastPosition = project.engine.position.getValue()
        // Never throws: it runs in openDAW's frame loop, inside the read of the engine's state, and a throw there leaves the
        // state mid-read for good (the playhead frozen while the audio plays on).
        this.#terminator.own(project.engine.position.subscribe(owner => {
            try {
                this.#follow(owner.getValue())
            } catch (error) {
                this.#connection.send({type: "engine_health", state: "page_error",
                    detail: `following the playhead: ${error instanceof Error ? `${error.message} ${error.stack ?? ""}` : String(error)}`.slice(0, 800)})
            }
        }))
        this.#watchEngine(project)
        this.#watchHealth(project)
        this.#watchParking()
    }

    // Every second: a playhead that hasn't moved for StallSeconds while playing, or openDAW's "Audio-Engine Error"
    // dialog, is told to the backend once (and again when it plays on), so a session log says when and after what.
    #watchHealth(project: Project): void {
        let last = project.engine.position.getValue(), stuck = 0, state: "ok" | "stalled" | "crashed" = "ok"
        // The audio context's own clock, to tell a stopped engine from one whose state stopped reaching the page.
        const audio = project.env.audioContext
        let audioAtStuck = audio.currentTime
        let lastError = ""
        const send = (next: "stalled" | "crashed" | "recovered", detail: string) => {
            state = next === "recovered" ? "ok" : next
            this.#connection.send({type: "engine_health", state: next, detail: next === "stalled" && lastError !== "" ? `${detail}; the last page error: ${lastError}` : detail})
        }
        // Uncaught page errors, with their stacks (2026-11-25: stalls with no engine error, the playhead frozen while
        // the audio context ran: openDAW reads the engine's state in a frame callback, and a throw there leaves it unread).
        const onError = (event: ErrorEvent | PromiseRejectionEvent) => {
            const error = event instanceof ErrorEvent ? event.error ?? event.message : event.reason
            lastError = (error instanceof Error ? `${error.message} ${error.stack ?? ""}` : String(error)).slice(0, 800)
            this.#connection.send({type: "engine_health", state: "page_error", detail: lastError})
        }
        onStateReadError(text => {lastError = text; this.#connection.send({type: "engine_health", state: "page_error", detail: text})})
        window.addEventListener("error", onError)
        window.addEventListener("unhandledrejection", onError)
        this.#terminator.own({terminate: () => {window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onError)}})
        // openDAW stops playback on a CPU overload or repeated audio dropouts (its "stop playback when overloading"): it puts
        // the engine to sleep, which then keeps reporting its last state, playing at a frozen playhead, with no audio and
        // no notice the page or the backend saw (2026-11-26: two stalls, 6 to 7 minutes into a long jam, CPU 0%, the page
        // drawing at 60 fps). In a live set a moment's glitch beats a stop, so TakeDo turns that off, and each overload,
        // and any sleep, goes to the session log.
        StudioPreferences.settings.engine["stop-playback-when-overloading"] = false
        let asleep: string | null = null
        const sleep = project.engine.sleep.bind(project.engine)
        project.engine.sleep = () => {
            asleep = `${this.#pos(project.engine.position.getValue())} (CPU load ${Math.round(project.engine.cpuLoad.getValue())}%)`
            this.#connection.send({type: "engine_health", state: "overload", detail: `the engine was put to sleep at ${asleep}`})
            sleep()
        }
        const overload = project.handleCpuOverload.bind(project)
        project.handleCpuOverload = () => {
            this.#connection.send({type: "engine_health", state: "overload",
                detail: `CPU overload at ${this.#pos(project.engine.position.getValue())} (CPU load ${Math.round(project.engine.cpuLoad.getValue())}%; playback goes on)`})
            overload()
        }
        this.#terminator.own({terminate: () => {project.engine.sleep = sleep; project.handleCpuOverload = overload}})
        const stats = (audio as AudioContext & { playbackStats?: { underrunEvents: number, underrunDuration: number, averageLatency: number } }).playbackStats
        // Where the audio time goes (2026-11-27, the producer's best session yet: dropouts from 3 minutes in, rising to
        // ~600 per 5 s by 12 minutes, while openDAW's CPU figure, the slowest block's render each second, sat at ~30%):
        // every block's render time read from the engine's perf buffer (openDAW's cpuLoad samples one second in five
        // here), so a heartbeat says how many blocks overran against how many dropouts the output had; how many box
        // updates the page sent the engine (each is applied on the audio thread, outside the render's timing); and what
        // the project holds (boxes, devices switched on).
        project.engine.preferences.settings.debug.dspLoadMeasurement = true   // on in the studio's footer; headless, off
        const blocks = {count: 0, over: 0, max: 0, sum: 0}
        let perfAt = project.engine.perfIndex
        const readPerf = setInterval(() => {
            const buffer = project.engine.perfBuffer, index = project.engine.perfIndex
            const budget = 128 / audio.sampleRate * 1000
            for (; buffer.length > 0 && perfAt !== index; perfAt = (perfAt + 1) % buffer.length) {
                const ms = buffer[perfAt]
                blocks.count++; blocks.sum += ms
                if (ms > blocks.max) {blocks.max = ms}
                if (ms >= budget) {blocks.over++}
            }
        }, 250)
        this.#terminator.own({terminate: () => clearInterval(readPerf)})
        let revisionAt = this.#revision
        const devicesOn = (): number => project.boxGraph.boxes().filter(box => box.name.endsWith("DeviceBox")
            && "enabled" in box && (box.enabled as { getValue(): boolean }).getValue()).length
        let ticks = 0
        // Each second's dropout time, so the report can tell which edits the audio broke up after (2026-12-06, the producer:
        // "the audio breaks up when a large direction starts"; a heartbeat's 5 s mixed six new parts with their sends and effects).
        let dropoutAt = stats === undefined ? 0 : stats.underrunDuration
        const dropouts: Array<{ t: number, ms: number }> = []
        const timer = setInterval(() => {
            if (stats !== undefined) {
                const ms = Math.round((stats.underrunDuration - dropoutAt) * 1000)
                dropoutAt = stats.underrunDuration
                if (ms > 0 && dropouts.length < 20) {dropouts.push({t: Date.now(), ms})}
            }
            // Every few seconds, what the page and the engine's output were doing (Meter.ts), for the session log.
            if (++ticks % HeartbeatSeconds === 0) {
                this.#connection.send({type: "heartbeat", pos: this.#pos(project.engine.position.getValue()), playing: project.engine.isPlaying.getValue(),
                    cpu: Math.round(project.engine.cpuLoad.getValue()), audio: audio.state, underruns: stats?.underrunEvents ?? null,
                    underrunMs: stats === undefined ? null : Math.round(stats.underrunDuration * 1000),
                    latencyMs: stats === undefined ? null : Number((stats.averageLatency * 1000).toFixed(1)),
                    blocks: blocks.count, blocksOver: blocks.over, blockMaxMs: Number(blocks.max.toFixed(2)),
                    blockMeanMs: blocks.count === 0 ? 0 : Number((blocks.sum / blocks.count).toFixed(3)),
                    updates: this.#revision - revisionAt, boxes: project.boxGraph.boxes().length, devicesOn: devicesOn(),
                    ...(dropouts.length > 0 ? {dropouts: dropouts.splice(0)} : {}),
                    snapshots: Object.fromEntries(Object.entries(this.#built).map(([detail, {n, ms}]) => [detail, {n, ms: Math.round(ms)}])), ...beat(),
                    ...(this.#hands.length > 0 ? {hands: this.#hands.splice(0)} : {}),
                    baseLatencyMs: Math.round((audio.baseLatency ?? 0) * 1000), outputLatencyMs: Math.round(((audio as AudioContext & { outputLatency?: number }).outputLatency ?? 0) * 1000)})
                this.#built = {}
                Object.assign(blocks, {count: 0, over: 0, max: 0, sum: 0})
                revisionAt = this.#revision
            }
            const dialog = [...document.querySelectorAll<HTMLElement>("dialog, [role=dialog]")]
                .find(element => element.innerText?.startsWith("Audio-Engine Error"))
            const position = project.engine.position.getValue(), playing = project.engine.isPlaying.getValue()
            // A hidden tab draws no frames, so openDAW's frame loop stops reading the engine's state and the playhead
            // stands still while the audio plays on: not a stall (2026-12-05, session d4535772: the tab hidden for 30 s
            // was told to the producer as seven stalls, each "repair" moving the playhead on and the next 3 s stalling it).
            const hidden = document.visibilityState === "hidden"
            stuck = playing && position === last && !hidden ? stuck + 1 : 0
            if (stuck <= 1) {audioAtStuck = audio.currentTime}
            last = position
            const cpu = `CPU load ${Math.round(project.engine.cpuLoad.getValue())}%; ${asleep === null ? "the engine wasn't put to sleep" : `the engine put to sleep at ${asleep}`}`
            if (dialog !== undefined && state !== "crashed") {send("crashed", `${dialog.innerText.slice(0, 300)} (${cpu})`)}
            else if (dialog === undefined && stuck >= StallSeconds && state === "ok") {
                // Which side stopped: the engine's state channel's flag (EngineState.ts), and the page's repair if it's the page's.
                const channel = channelState(), repaired = unstick()
                send("stalled", `playhead stuck at ${this.#pos(position)} while playing for ${stuck} s (${cpu}; the audio context ${audio.state}, its clock moved ${(audio.currentTime - audioAtStuck).toFixed(1)} s meanwhile; the engine's state channel ${channel ?? "unknown"}${channel === "read" ? ": the engine stopped writing its state" : ""}${repaired !== null ? `; ${repaired}` : ""})`)
            }
            else if (dialog === undefined && state === "stalled" && stuck >= StallSeconds) {unstick()}
            else if (dialog === undefined && state !== "ok" && playing && stuck === 0 && !hidden) {send("recovered", `playing again at ${this.#pos(position)}`)}
        }, 1000)
        this.#terminator.own({terminate: () => clearInterval(timer)})
    }

    // After an audio engine error openDAW asks to restart it, then starts a new engine on the same project; a value
    // that crashed it would crash it again. So on that restart, an agent's script or added effect that is still the
    // latest undo step (the history hasn't changed since) is undone first, and the backend hears (to tell the producer and the agent). The first start
    // after this adapter exists is the project opening, not a restart.
    #watchEngine(project: Project): void {
        const created = Date.now()
        const start = project.startAudioWorklet.bind(project)
        project.startAudioWorklet = (...args: Parameters<Project["startAudioWorklet"]>) => {
            if (Date.now() - created > EngineSettleMs) {this.#restarting()}
            return start(...args)
        }
        this.#terminator.own({terminate: () => {project.startAudioWorklet = start}})
    }

    #restarting(): void {
        const last = this.#lastAgentEdit
        this.#lastAgentEdit = null
        const undo = last !== null && last.steps === this.#historySteps
        if (undo) {this.#project.editing.undo()}
        this.#connection.send({type: "engine", undone: undo ? last.label : null})
    }

    // Counts played pulses: forward motion while playing, and the loop's wrap as the rest of the pass plus the new start.
    #follow(position: ppqn): void {
        const last = this.#lastPosition
        this.#lastPosition = position
        if (!this.#project.engine.isPlaying.getValue()) {
            this.#jamming = false
            return
        }
        this.#played += this.#advance(last, position)
        this.#keepGoing(position)
    }

    // A jam keeps going (2026-11-24): recording with the loop off, the song mustn't end under the producer (a 16-bar
    // project stopped at bar 17 and the take with it). A few bars before a part ends (a track's last region, not muted),
    // it plays on for KeepGoingBars more, its content repeating, and the timeline grows with it: added ahead of the
    // playhead, nothing that has played changes. Also while playing once an agent has changed the song since play
    // started (2026-11-25: a melody added in an unrecorded loop-off jam ran ten bars and stopped); not while just
    // playing a finished song with the loop off, which ends as it is.
    #extending = false
    #jamming = false
    #keepGoing(position: ppqn): void {
        const {engine, timelineBox} = this.#project
        if (this.#extending || timelineBox.loopArea.enabled.getValue() || !(engine.isRecording.getValue() || this.#jamming)) {return}
        const bar = this.#bar()
        // Parts only: an automation region being recorded is the recorder's to grow (2026-11-25: lengthening one fought
        // the recorder, which set it back each frame).
        const tracks = this.#units().flatMap(unit => unit.tracks.values())
            .filter(track => track.regions.collection.asArray().every(region =>
                region instanceof NoteRegionBoxAdapter || region instanceof AudioRegionBoxAdapter))
        const regions = tracks.flatMap(track => track.regions.collection.asArray())
        const end = regions.reduce((most, region) => Math.max(most, region.complete), 0)
        // Every part plays on: each track's last region, unless it's muted (parked) (2026-11-25: a part added mid-song
        // was given an end bar by its worker, the song's old end, and fell silent while the song went on).
        const ending = tracks.flatMap(track => {
            const last = track.regions.collection.asArray().reduce<typeof regions[number] | null>((latest, region) =>
                latest === null || region.complete > latest.complete ? region : latest, null)
            return last !== null && !last.mute && last.complete > position && last.complete - position <= KeepAheadBars * bar ? [last] : []
        })
        if (ending.length === 0) {return}
        this.#extending = true
        setTimeout(() => {
            try {
                const grow = KeepGoingBars * bar
                this.#project.editing.modify(() => {
                    ending.forEach(region => region.box.duration.setValue(region.duration + grow))
                    const longest = Math.max(end, ...ending.map(region => region.complete))
                    timelineBox.durationInPulses.setValue(Math.max(timelineBox.durationInPulses.getValue(), longest))
                })
            } finally {
                this.#extending = false
            }
        }, 0)
    }

    // Pulses played from one reading of the playhead to the next. Going back counts as the loop's wrap only when it
    // looks like one (from its last bar to its first): any other step back (the producer moving the playhead, or the
    // engine's position jittering as a loop was widened, 2026-11-24) counts nothing, where it had counted most of a
    // pass, and a whole plan's waits ran out at once.
    #advance(last: ppqn, position: ppqn): number {
        if (position >= last) {return position - last}
        const {loopArea} = this.#project.timelineBox
        if (!loopArea.enabled.getValue()) {return 0}
        const [from, to, bar] = [loopArea.from.getValue(), loopArea.to.getValue(), this.#bar()]
        return last >= to - bar && position < from + bar ? Math.max(0, to - last) + Math.max(0, position - from) : 0
    }

    terminate(): void {
        this.#pending.forEach(pending => clearTimeout(pending.timer))
        this.#clock.terminate()
        this.#terminator.terminate()
    }

    get revision(): number {return this.#revision}

    // Off only in the smoke test, to crash the engine on purpose and check the undo on restart.
    guarding = true

    // The scripts' environment, for live sessions driven from outside (live/eval.mjs).
    get env(): ScriptEnv {return this.#env}

    subscribeActivity(listener: (activity: Activity) => void): Terminable {
        this.#activity.add(listener)
        return {terminate: () => this.#activity.delete(listener)}
    }

    // A request in the producer's words: track and control names, not refs.
    #label(request: Apply): string {
        const {plan} = request
        const track = (ref: string): string => {
            const unit = this.#units().find(unit => this.#trackRef(unit) === ref)
            return unit === undefined ? ref : unit.label
        }
        switch (plan.op) {
            case "ramp": case "set": {
                const label = this.#param(plan.ref)?.label ?? plan.ref
                const to = Number.isInteger(plan.to) ? plan.to : plan.to.toFixed(2)
                return plan.op === "ramp" && plan.beats > 0 ? `${label} → ${to} over ${plan.beats} beats` : `${label} → ${to}`
            }
            case "modulate": {
                const label = this.#param(plan.ref)?.label ?? plan.ref
                return plan.low === plan.high ? `${label}: modulation off, to ${plan.low.toFixed(2)}`
                    : `${label} sweeping ${plan.low.toFixed(2)}–${plan.high.toFixed(2)} every ${plan.beats} beats`
            }
            case "automate": return `${this.#param(plan.ref)?.label ?? plan.ref}: automation, bars ${plan.from}–${plan.to - 1}, ${plan.points.length} points`
            case "add_effect": return `${plan.device} on ${track(plan.track)}`
            case "remove_effect": return `remove ${this.#units().flatMap(unit => this.#effects(unit))
                .find(effect => effect.ref === plan.ref)?.label ?? plan.ref}`
            case "send": return `${track(plan.track)} › Send to ${plan.bus}`
            case "script": return plan.description
        }
    }

    playback(): Playback {
        const {timelineBox: {loopArea}, engine} = this.#project
        const position = engine.position.getValue()
        return {
            playing: engine.isPlaying.getValue(), pos: this.#pos(), bar: Math.floor(position / this.#bar()) + 1,
            loop: {on: loopArea.enabled.getValue(), from: this.#pos(loopArea.from.getValue()),
                to: this.#pos(loopArea.to.getValue())},
            position, played: this.#played,
            ...(this.#mode !== null ? {mode: this.#mode} : {})
        }
    }

    // The session's mode (INTERACTION.md, "Modes"), set by the team view once the producer picks it; null until then,
    // which works as perform. compose: every edit lands at once (no bar waited for), nothing played is a take, a set or
    // ramp is the parameter's setting for the whole song (its automation cleared), and no glide is added.
    #mode: SessionMode | null = null
    get mode(): SessionMode | null {return this.#mode}
    setMode(mode: SessionMode | null): void {this.#mode = mode}
    #composing(): boolean {return this.#mode === "compose"}

    // Walks the whole project each time, so nothing added meanwhile is missed (TAKEDO_API.md, "Snapshot").
    // Snapshots built since the last heartbeat and their time on the page's thread, by detail (each walks the project).
    #built: Record<string, { n: number, ms: number }> = {}
    snapshot(detail: Detail = "outline"): Snapshot {
        const start = performance.now()
        try {
            return this.#snapshot(detail)
        } finally {
            const built = this.#built[detail] ??= {n: 0, ms: 0}
            built.n++
            built.ms += performance.now() - start
        }
    }

    #snapshot(detail: Detail): Snapshot {
        const {timelineBox, engine} = this.#project
        const [nominator, denominator] = this.#signature()
        const bar = this.#bar()
        let end = 0
        const tracks: Track[] = detail === "playback" ? [] : this.#units().filter(unit => !unit.isOutput && !this.#auditioning.includes(unit.box)).map(unit => {
            const ref = this.#trackRef(unit)
            const regionAdapters = unit.tracks.values().flatMap(track => track.regions.collection.asArray())
                .filter(region => region.type !== "value-region")
            regionAdapters.forEach(region => end = Math.max(end, region.complete))
            return {
                ref, uid: UUID.toString(unit.box.address.uuid), name: unit.label, kind: unit.isBus ? "bus" : unit.isInstrument ? "notes" : "audio",
                instrument: unit.inputAdapter.mapOr(input => deviceKey(input.box), null),
                device: unit.inputAdapter.mapOr(input => ({...describe(input), ...content(input)}), null),
                midiEffects: this.#midiEffects(unit).map(effect => ({...describe(effect.adapter), ref: effect.ref,
                    params: this.#allParams().filter(param => param.ref.startsWith(`${effect.ref}.`)).map(param => this.#state(param))})),
                effects: this.#effectsOf(unit),
                mix: {
                    volume: this.#now(unit.namedParameter.volume), pan: this.#now(unit.namedParameter.panning),
                    mute: this.#now(unit.namedParameter.mute) !== 0, solo: this.#now(unit.namedParameter.solo) !== 0
                },
                bars: regionAdapters.length === 0 ? null : {
                    from: Math.floor(Math.min(...regionAdapters.map(region => region.position)) / bar) + 1,
                    to: Math.ceil(Math.max(...regionAdapters.map(region => region.complete)) / bar)
                },
                lanes: this.#allParams().filter(param => param.ref.startsWith(`${ref}.`) && param.parameter.track.nonEmpty()).map(param => param.ref),
                ...(unit.auxSends.adapters().length > 0 ? {sends: unit.auxSends.adapters().flatMap(send => {
                    const bus = this.#sendBus(send)
                    return bus === "" ? [] : [{bus, gain: Number(this.#now(send.sendGain).toFixed(1)), pan: Number(this.#now(send.sendPan).toFixed(2))}]
                })} : {}),
                regions: regionAdapters.map(region => this.#region(region, bar, detail))
            }
        })
        const master = this.#units().find(unit => unit.isOutput)
        return {
            at: {t: Date.now(), pos: this.#pos(), seq: this.#seq, revision: this.#revision},
            detail,
            playing: engine.isPlaying.getValue(),
            playback: this.playback(),
            // The tempo playing (the tempo track's, when it's on), not the project's field: a Team Lead that read the field,
            // 82 BPM, while automation played 170 redid a finished tempo glide from 82 (2026-11-25).
            timeline: {bpm: this.#tempoAutomated() ? Math.round(engine.bpm.getValue() * 10) / 10 : timelineBox.bpm.getValue(),
                tempoAutomated: this.#tempoAutomated(), ...(this.#tempoLane() ?? {}), signature: [nominator, denominator], length: this.#pos(end)},
            tracks,
            master: {volume: master === undefined ? 0 : this.#now(master.namedParameter.volume), effects: master && detail !== "playback" ? this.#effectsOf(master) : []}
        }
    }

    #effectsOf(unit: AudioUnitBoxAdapter): Device[] {
        return this.#effects(unit).map(effect => ({
            ...describe(effect.adapter), ref: effect.ref,
            params: this.#allParams().filter(param => param.ref.startsWith(`${effect.ref}.`)).map(param => this.#state(param))
        }))
    }

    // The value playing now: its lane's where it has one (an agent's change in a loop-off jam is written there), else the field.
    #now(parameter: AutomatableParameterFieldAdapter): number {
        return numeric(this.valueAt(parameter, this.#project.engine.position.getValue()))
    }

    // A parameter's value at a position, as openDAW's engine plays it (TrackBoxAdapter.valueAt, which only runs in the
    // audio thread): a lane's first value before its first region, a region's own inside it, its last after it.
    valueAt(parameter: AutomatableParameterFieldAdapter, position: ppqn): unknown {
        const fallback = parameter.getUnitValue()
        const unit = parameter.track.mapOr(track => {
            if (!track.enabled.getValue()) {return fallback}
            const regions = track.regions.collection
            const region = regions.lowerEqual(position, region => !region.mute)
            if (region === null) {
                const first = regions.optAt(0)
                return first instanceof ValueRegionBoxAdapter ? first.incomingValue(fallback) : fallback
            }
            if (!(region instanceof ValueRegionBoxAdapter)) {return fallback}
            return position < region.complete ? region.valueAt(position, fallback) : region.outgoingValue(fallback)
        }, fallback)
        return parameter.valueMapping.y(unit)
    }

    #state({ref, parameter}: Param): ParamState {
        return {ref, name: parameter.name, value: this.#now(parameter), display: print(parameter, this.valueAt(parameter, this.#project.engine.position.getValue())),
            min: numeric(parameter.valueMapping.y(0)), max: numeric(parameter.valueMapping.y(1)),
            stepped: isStepped(parameter), ...(this.#modulation(parameter) !== null ? {modulation: this.#modulation(parameter)!} : {})}
    }

    // The modulation playing on a parameter now (#modulate's region, by its label), if any.
    #modulation(parameter: AutomatableParameterFieldAdapter): string | null {
        const position = this.#project.engine.position.getValue()
        return parameter.track.mapOr(track => track.regions.collection.asArray().find(region =>
            (region.label.startsWith(ModulationLabel) || region.label.startsWith(AutomationLabel)) && region.position <= position && position < region.complete)?.label ?? null, null)
    }

    #region(region: AnyRegionBoxAdapter, bar: ppqn, detail: Detail): Region {
        const key = region.address.toString()
        let ref = this.#regionRefs.get(key)
        if (ref === undefined) {
            ref = `r${this.#nextRegion++}`
            this.#regionRefs.set(key, ref)
        }
        const loops = region.loopDuration < region.duration
        const result: Region = {
            ref, name: region.label, from: this.#pos(region.position), to: this.#pos(region.complete),
            muted: region.mute, loop: loops ? Number((region.loopDuration / bar).toFixed(3)) : null,
            kind: region instanceof AudioRegionBoxAdapter ? "audio" : "notes"
        }
        if (region instanceof AudioRegionBoxAdapter) {result.sample = region.file.box.fileName.getValue()}
        if (detail === "full" && region instanceof NoteRegionBoxAdapter) {
            result.notes = region.optCollection.mapOr(collection => collection.events.asArray()
                .filter(note => note.position < region.loopDuration)
                .map((note): Note => [this.#pos(note.position), note.pitch,
                    Number((note.duration / PPQN.SemiQuaver).toFixed(2)), Math.round(note.velocity * 127)]), [])
        }
        return result
    }

    #receive(message: BackendToPage): void {
        switch (message.type) {
            case "cancel":
                // Kept even if it hasn't reached its wait yet; one that already landed just stays in the set.
                this.#cancelled.add(message.request)
                return
            case "query":
                this.#connection.send({type: "result", id: message.id, snapshot: this.snapshot(message.detail)})
                return
            case "look":
                runLook(message.code, this.#env)
                    .then(value => this.#connection.send({type: "looked", id: message.id, ok: true, value: serialize(value)}))
                    .catch(error => this.#connection.send({type: "looked", id: message.id, ok: false, value: errorText(error)}))
                return
            case "apply":
                this.apply(message.request)
                return
        }
    }

    // ---------- applying ----------

    // A request from the backend (public for tests, which send one straight to the page; the backend ignores statuses
    // of requests it didn't send).
    apply(request: Apply): void {
        // Its place in the order sent, taken on arrival: a request that waits (for its track, its bar) still ranks by when
        // it was sent, not when its wait ended.
        this.#order.set(request.id, ++this.#sent)
        this.#apply(request).catch(error =>
            this.#status(request, {state: "failed", reason: "opendaw_error", detail: String(error)}))
    }

    async #apply(request: Apply): Promise<void> {
        const {plan} = request
        if (plan.op === "add_effect") {return this.#addEffect(request, plan)}
        if (plan.op === "remove_effect") {return this.#removeEffect(request, plan)}
        if (plan.op === "send") {return this.#send(request, plan)}
        if (plan.op === "script") {return this.#script(request, plan)}
        if (plan.op === "modulate") {return this.#modulate(request, plan)}
        if (plan.op === "automate") {return this.#draw(request, plan)}
        const param = this.#param(plan.ref) ?? await this.#madeBy(request, plan.ref)
        if (param === null && this.#cancelled.delete(request.id)) {
            return this.#status(request, {state: "dropped", reason: "cancelled", detail: "cancelled before it landed"})
        }
        if (param === null) {return this.#status(request, {state: "failed", reason: "unknown_ref", detail: plan.ref})}
        const {parameter} = param
        if (!Number.isFinite(plan.to)) {return this.#status(request, {state: "failed", reason: "invalid_args", detail: `to: ${plan.to}`})}
        // A lane gets the change itself in a loop-off jam (#automate). Otherwise, while openDAW records, a write is recorded
        // over the lane (only the recorded span is replaced), so it's allowed; else it would switch the lane off until stop.
        const laneRefused = (): boolean => parameter.track.nonEmpty() && !this.#project.engine.isRecording.getValue() && !this.#onTimeline()
            && !this.#composing()
        const laneDetail = "this parameter has an automation lane and the loop is on or playback stopped; writing it would switch the lane off until stop" +
            (this.#modulation(parameter) !== null ? "; a modulation plays on it: modulate changes it, or takes it off (low equal to high)" : "")
        if (laneRefused()) {return this.#status(request, {state: "failed", reason: "not_allowed", detail: laneDetail})}
        const switched = isSwitch(parameter)
        const ranged = switched ? (plan.to !== 0 ? 1 : 0)
            : isStepped(parameter) ? Math.round(parameter.valueMapping.clamp(plan.to)) : parameter.valueMapping.clamp(plan.to)
        if (!switched && Math.abs(ranged - plan.to) > Math.max(0.01, Math.abs(plan.to) * 0.001) && !isStepped(parameter)) {
            return this.#status(request, {state: "failed", reason: "out_of_range", detail: `${plan.to} → ${ranged}`})
        }
        // Under its safe ceiling (Guard.ts): a delay's feedback stops at 90%, not at a runaway 100%.
        const ceiling = ceilingOf(parameter.field)
        const to = ceiling !== null && ranged > ceiling ? ceiling : ranged
        if ((this.#lastTouched.get(plan.ref) ?? 0) > request.seq) {
            return this.#status(request, {state: "failed", reason: "stale",
                detail: `${param.label} changed after seq ${request.seq}`})
        }
        const held = (): boolean => this.#held.has(parameter.address.toString())
        if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        if (this.#held.size > 0) {
            this.#status(request, {state: "queued"})
            while (this.#held.size > 0) {await this.#clock.tick()}
            if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        }
        // A parked part coming back is switched on now, ahead of its unmute landing, so it plays from that bar line.
        if (/\.mix\.mute$/.test(param.ref) && to < 0.5) {this.#unparkTrack(param.ref)}
        if (!(await this.#land(request, this.#onTimeline() && parameter.optTracks().nonEmpty()))) {return}
        if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        // No jumps (2026-11-25, the producer: every change that can be gradual is, short, not slow): a continuous value
        // glides at least a sixteenth; a switch or a stepped choice is a step.
        // In compose a change may jump (2026-12-03): only the ramp asked for.
        const glide = (beats: number): number => isStepped(parameter) ? 0 : this.#composing() ? beats : Math.max(beats, GlideBeats)
        // A parameter openDAW gives no lane (a send's level) glides as a mixer setting even in a jam: heard, not in the
        // song's automation (2026-11-25: a send left silent because its ramp was refused).
        if (this.#onTimeline() && parameter.optTracks().nonEmpty()) {return this.#automate(request, param, to, glide(plan.op === "ramp" ? plan.beats : 0))}
        if (laneRefused()) {return this.#status(request, {state: "failed", reason: "not_allowed", detail: laneDetail})}
        // Compose: the setting holds for the whole song, so automation on it goes (2026-12-03, session 8805f711: a park
        // written into the lane at bar 21 left the old drums playing in bars 1-20, and every fix was refused for the lane).
        const cleared = this.#composing() && parameter.track.nonEmpty() ? this.#clearLane(request, parameter) : null
        if (cleared === false) {return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "its automation couldn't be cleared"})}
        const from = numeric(parameter.getValue())
        const beats = this.#project.engine.isPlaying.getValue() ? glide(plan.op === "ramp" ? plan.beats : 0) : 0
        if (plan.op === "ramp" && beats > GlideBeats) {this.#status(request, {state: "running", landsAt: this.#pos()})}
        if (!(await this.#ramp(request, parameter, from, to, beats))) {
            return this.#status(request, {state: "applied", detail: `handed over at ${this.#pos()} to a later change of this control`,
                result: {ref: plan.ref, label: param.label, from, to: numeric(parameter.getValue())}})
        }
        const read = numeric(parameter.getValue())
        if (Math.abs(read - to) > Math.max(0.05, Math.abs(to) * 0.001)) {
            return this.#status(request, {state: "failed", reason: "value_not_taken", detail: `read back ${read}`})
        }
        this.#status(request, {state: "applied", ...(cleared === true ? {detail: "its automation cleared: this is its setting for the whole song"} : {}),
            result: {ref: plan.ref, label: param.label, from, to: read}})
    }

    // A parameter's whole automation lane deleted, its regions first: the field is what plays from then on. The field
    // starts at the value the lane was playing, so only the change asked for is heard.
    #clearLane(request: Apply, parameter: AutomatableParameterFieldAdapter): boolean {
        const playing = numeric(this.valueAt(parameter, this.#project.engine.position.getValue()))
        return this.#tagged(request, () => this.#project.editing.modify(() => {
            parameter.track.ifSome(track => {
                track.regions.collection.asArray().forEach(region => region.box.delete())
                track.box.delete()
            })
            parameter.field.setValue(playing as never)
            return true
        }).unwrapOrNull()) === true
    }

    async #addEffect(request: Apply, plan: AddEffectPlan): Promise<void> {
        const factory = effectFactory(plan.factory)
        if (factory === null) {
            return this.#status(request, {state: "failed", reason: "invalid_args", detail: `no audio effect ${plan.factory}`})
        }
        const found = await this.#unitFor(request, plan.track)
        if (found === "stop") {return}
        const {unit, landed} = found
        if (unit === undefined) {return this.#status(request, {state: "failed", reason: "unknown_ref", detail: plan.track})}
        if (!landed && !(await this.#land(request))) {return}
        const {api, boxAdapters, parameterFieldAdapters} = this.#project
        let limited: string | null = null
        let fadeIn: { parameter: AutomatableParameterFieldAdapter, to: number } | null = null
        const recording = this.#project.engine.isRecording.getValue()
        const box = this.#tagged(request, () => this.#project.editing.modify(() => {
            const box = api.insertEffect(unit.box.audioEffects, factory)
            boxAdapters.adapterFor(box, Devices.isEffect) // registers its parameters
            for (const field of primitives(box.fields())) {
                const path = box.mapFields(field => field.fieldName, ...field.address.fieldKeys).join("/")
                const setting = plan.settings.find(setting => setting.param === path)
                if (setting === undefined || !Number.isFinite(setting.value)) {continue}
                // While recording, written past the recorder: a setting is the device's setup, not a performance, and each
                // write openDAW records opens an automation region that grows every frame until stop (2026-11-25: two
                // effects added mid-take opened 11).
                parameterFieldAdapters.opt(field.address).ifSome(parameter => {
                    const ceiling = ceilingOf(parameter.field)
                    const ranged = parameter.valueMapping.clamp(setting.value)
                    const value = isSwitch(parameter) ? setting.value !== 0 : ceiling !== null && ranged > ceiling ? ceiling : ranged
                    if (recording) {parameter.field.setValue(value)} else {parameter.setValue(value)}
                })
            }
            limited = this.#safetyLimiter()
            // It comes in at nothing and fades up to its setting (no jumps, 2026-11-25).
            const amount = this.#project.engine.isPlaying.getValue() ? this.#amountOf(box) : null
            if (amount !== null) {
                fadeIn = {parameter: amount, to: numeric(amount.getValue())}
                const silent = amount.valueMapping.y(0)
                if (recording) {amount.field.setValue(silent as never)} else {amount.setValue(silent as never)}
            }
            return box
        }).unwrapOrNull())
        if (box === null) {return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "insert failed"})}
        if (fadeIn !== null) {
            const {parameter, to} = fadeIn as { parameter: AutomatableParameterFieldAdapter, to: number }
            void this.#fade(request, parameter, numeric(parameter.valueMapping.y(0)), to, EffectFadeBeats)
        }
        const adapter = this.#project.boxAdapters.adapterFor(box, Devices.isEffect)
        this.#params = null
        const effect = this.#effects(unit).find(effect => effect.adapter === adapter)
        const device = this.#effectsOf(unit).find(device => device.ref === effect?.ref)
        this.#lastAgentEdit = {label: `${factory.defaultName} on ${unit.label}`, steps: this.#historySteps}
        this.#jamming ||= this.#project.engine.isPlaying.getValue()
        this.#status(request, {state: "applied",
            result: {ref: effect?.ref ?? plan.track, label: effect?.label ?? factory.defaultName, device, ...(limited !== null ? {corrected: [limited]} : {})}})
    }

    // A return bus by name: the aux track's bus box, if there is one.
    #returnBus(name: string): { unit: AudioUnitBoxAdapter, bus: AudioBusBox } | null {
        for (const unit of this.#units()) {
            if (unit.type !== AudioUnitType.Aux) {continue}
            const bus = unit.box.input.pointerHub.incoming().map(pointer => pointer.box).find(box => box instanceof AudioBusBox)
            if (bus instanceof AudioBusBox && bus.label.getValue() === name) {return {unit, bus}}
        }
        return null
    }

    // The return bus a send goes to, by its name ("" if it has none).
    #sendBus(send: AuxSendBoxAdapter): string {
        return send.box instanceof AuxSendBox ? send.box.targetBus.targetVertex.mapOr(target => target.box instanceof AudioBusBox ? target.box.label.getValue() : "", "") : ""
    }

    // A track's send to a return bus (SendPlan): the bus made with its effect if it isn't there, the send made at silence
    // if the track has none to it. The level is ramped afterwards by its ref, so it glides in (no jumps).
    // A track by its ref, or one the same plan makes on this bar by its name (a replacement taking over the old part's
    // sends, a new part's character effects, 2026-12-06): landed with it, then waited for until two bars on (stopped, in
    // compose: a few hundred ticks while the edit making it runs), like a ramp's (#madeBy). "stop": it couldn't land.
    async #unitFor(request: Apply, track: string): Promise<{ unit: AudioUnitBoxAdapter | undefined, landed: boolean } | "stop"> {
        const find = () => this.#units().find(unit => this.#trackRef(unit) === this.#named(track))
        let unit = find()
        if (unit !== undefined || /^(t\d+|master)$/.test(track)) {return {unit, landed: false}}
        if (!(await this.#land(request))) {return "stop"}
        const {engine} = this.#project
        let last = engine.position.getValue(), played = 0
        for (let tries = 0; unit === undefined && (engine.isPlaying.getValue() ? played < 2 * this.#bar() : tries < 300)
            && !this.#cancelled.has(request.id); tries++) {
            await this.#clock.tick()
            unit = find()
            const position = engine.position.getValue()
            played += this.#advance(last, position)
            last = position
        }
        return {unit, landed: true}
    }

    async #send(request: Apply, plan: SendPlan): Promise<void> {
        if (!/^[A-Za-z][\w -]*$/.test(plan.bus)) {return this.#status(request, {state: "failed", reason: "invalid_args", detail: `bus name ${plan.bus}`})}
        const factory = effectFactory(plan.effect.factory)
        if (factory === null) {return this.#status(request, {state: "failed", reason: "invalid_args", detail: `no audio effect ${plan.effect.factory}`})}
        const found = await this.#unitFor(request, plan.track)
        if (found === "stop") {return}
        const {unit, landed} = found
        if (unit === undefined || unit.isOutput || unit.type === AudioUnitType.Aux) {
            return this.#status(request, {state: "failed", reason: "unknown_ref", detail: `${plan.track} is not a track that can send`})
        }
        if (!landed && !(await this.#land(request))) {return}
        const {api, boxAdapters, boxGraph, parameterFieldAdapters} = this.#project
        const made = this.#tagged(request, () => this.#project.editing.modify(() => {
            let found = this.#returnBus(plan.bus)
            let bus: AudioBusBox
            if (found === null) {
                bus = AudioBusFactory.create(this.#project.skeleton, plan.bus, IconSymbol.Effects, AudioUnitType.Aux, ColorCodes.forAudioType(AudioUnitType.Aux))
                const busUnit = bus.output.targetVertex.unwrap("a new bus has no unit").box
                if (!(busUnit instanceof AudioUnitBox)) {throw new Error("a new bus has no unit")}
                const effect = api.insertEffect(busUnit.audioEffects, factory)
                boxAdapters.adapterFor(effect, Devices.isEffect)
                // Its settings as the effect's setup (fully wet on a return), not a performance: written to the field.
                for (const field of primitives(effect.fields())) {
                    const path = effect.mapFields(field => field.fieldName, ...field.address.fieldKeys).join("/")
                    const setting = plan.effect.settings.find(setting => setting.param === path)
                    if (setting === undefined || !Number.isFinite(setting.value)) {continue}
                    parameterFieldAdapters.opt(field.address).ifSome(parameter =>
                        parameter.field.setValue((isSwitch(parameter) ? setting.value !== 0 : parameter.valueMapping.clamp(setting.value)) as never))
                }
            } else {
                bus = found.bus
            }
            const has = unit.auxSends.adapters().some(send => send.box instanceof AuxSendBox && send.box.targetBus.targetVertex
                .mapOr(target => target.box === bus.input.box && target.address.equals(bus.input.address), false))
            if (!has) {
                const index = unit.box.auxSends.pointerHub.incoming().length
                const send = AuxSendBox.create(boxGraph, UUID.generate(), box => {
                    box.audioUnit.refer(unit.box.auxSends)
                    box.targetBus.refer(bus.input)
                    box.routing.setValue(AudioSendRouting.Post)
                    box.index.setValue(index)
                })
                const adapter = boxAdapters.adapterFor(send, AuxSendBoxAdapter)
                send.sendGain.setValue(adapter.sendGain.valueMapping.y(0))      // silent; it glides up by its ref
            }
            return {made: found === null, sent: !has}
        }).unwrapOrNull())
        if (made === null) {return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "the send failed"})}
        this.#params = null
        const ref = `${this.#trackRef(unit)}.send.${plan.bus}`
        const params = this.#allParams().filter(param => param.ref.startsWith(`${ref}.`)).map(param => this.#state(param))
        const device: Device = {key: "Send", name: `Send to ${plan.bus}`, enabled: true, ref, params}
        this.#lastAgentEdit = {label: `${unit.label} › Send to ${plan.bus}`, steps: this.#historySteps}
        this.#jamming ||= this.#project.engine.isPlaying.getValue()
        this.#status(request, {state: "applied", detail: [made.made ? `made the ${plan.bus} return` : "", made.sent ? "a new send, silent" : "the send was there"]
            .filter(part => part !== "").join("; "), result: {ref, label: device.name, device}})
    }

    // The Sounds tab's audition (2026-11-26): a sound's track as an agent would make it (the backend's code), run as the
    // producer's own edit, the last one removed first. Agents don't see it (not in the snapshot). An error, or null.
    audition(code: string, solo = false): string | null {
        this.endAudition()
        const before = new Set(this.#units().map(unit => unit.box))
        try {
            this.#project.editing.modify(() => {runScript(code, this.#env)})
        } catch (error) {
            return errorText(error)
        }
        this.#auditioning = this.#units().filter(unit => !before.has(unit.box)).map(unit => unit.box)
        if (solo) {this.#project.editing.modify(() => this.#auditioning.forEach(box => box.solo.setValue(true)))}
        this.#params = null
        return null
    }

    endAudition(): void {
        const boxes = this.#auditioning
        if (boxes.length === 0) {return}
        this.#auditioning = []
        this.#auditionEnding = true   // a sound auditioned is the page's, not a part the producer deleted
        try {
            this.#project.editing.modify(() => boxes.filter(box => box.isAttached()).forEach(box => this.#project.api.deleteAudioUnit(box)))
        } finally {
            this.#auditionEnding = false
        }
        this.#params = null
    }

    async #removeEffect(request: Apply, plan: RemoveEffectPlan): Promise<void> {
        const effect = this.#units().flatMap(unit => this.#effects(unit)).find(effect => effect.ref === this.#named(plan.ref))
        if (effect === undefined) {return this.#status(request, {state: "failed", reason: "unknown_ref", detail: plan.ref})}
        if (!(await this.#land(request, this.#onTimeline() && this.#amountOf(effect.adapter.box) !== null))) {return}
        // In compose, deleted (the producer, 2026-12-03: "in compose mode it should be able to delete elements").
        if (this.#composing()) {
            const label = effect.label
            this.#tagged(request, () => this.#project.editing.modify(() => Devices.deleteEffectDevices([effect.adapter])))
            this.#params = null
            return this.#status(request, {state: "applied", result: {ref: plan.ref, label: `${label} (deleted)`}})
        }
        // In perform, parked, not deleted (2026-11-25): switched off, its settings kept, so a dial or a later request can bring it back.
        // First it fades out through its amount (no jumps), which is then set back, so it returns as it was.
        const amount = this.#amountOf(effect.adapter.box)
        const {engine} = this.#project
        if (amount !== null && engine.isPlaying.getValue() && (amount.track.isEmpty() || this.#onTimeline())) {
            const kept = numeric(this.valueAt(amount, engine.position.getValue()))
            const silent = numeric(amount.valueMapping.y(0))
            if (this.#onTimeline()) {
                // In its lane: down over a beat, then back to its setting at the same point, as it's switched off there.
                const at = this.#writeFrom(request)
                const end = at + EffectFadeBeats * PPQN.Quarter
                this.#writeLane(request, amount, at, end - at, kept, silent, true, kept)
                while (this.#onTimeline() && engine.position.getValue() < end) {await this.#clock.tick()}
            } else {
                await this.#ramp(request, amount, kept, silent, EffectFadeBeats)
            }
            this.#tagged(request, () => this.#project.editing.modify(() => {
                effect.adapter.enabledField.setValue(false)
                amount.field.setValue((isSwitch(amount) ? kept !== 0 : kept) as never)
            }))
            this.#params = null
            return this.#status(request, {state: "applied", result: {ref: plan.ref, label: `${effect.label} (faded out and switched off)`}})
        }
        this.#tagged(request, () => this.#project.editing.modify(() => effect.adapter.enabledField.setValue(false)))
        this.#params = null
        this.#status(request, {state: "applied", result: {ref: plan.ref, label: `${effect.label} (switched off)`}})
    }

    // One edit: rolled back by openDAW if it throws; undone if it changed anything the producer holds.
    async #script(request: Apply, plan: ScriptPlan): Promise<void> {
        if (!(await this.#land(request))) {return}
        const ms: Record<string, number> = {}
        let lap = performance.now()
        const time = (name: string) => {const at = performance.now(); ms[name] = Math.round((ms[name] ?? 0) + at - lap); lap = at}
        // The project just before, to say what the script changed (shared/touched.ts: what the activity owns).
        const before = this.snapshot("full")
        time("before")
        this.#touched = new Map()
        this.#updates = 0
        let value: unknown
        let corrections: Correction[] = []
        let limited: string | null = null
        const fadesIn: Array<{ parameter: AutomatableParameterFieldAdapter, to: number }> = []
        try {
            this.#tagged(request, () => this.#project.editing.modify(() => {
                const loop = this.#loopNow()
                const spans = this.#spans()
                const kept = this.#keepingPast()
                const bpm = this.#project.timelineBox.bpm.getValue()
                const effects = this.#effectCount()
                const overlaps = this.#overlaps()
                const hadEffects = new Set(this.#effectBoxes())
                time("checksBefore")
                value = runScript(plan.code, this.#env)
                time("run")
                if (this.guarding) {
                    corrections = this.#guard()
                    time("guard")
                    if (this.#effectCount() > effects) {limited = this.#safetyLimiter()}
                    const tempo = this.#tempoProblem()
                    if (tempo !== null) {throw new Error(tempo)}
                    const moved = this.#loopProblem(loop)
                    if (moved !== null) {throw new Error(moved)}
                    const played = this.#playedProblem(spans)
                    if (played !== null) {throw new Error(played)}
                }
                time("checksAfter")
                this.#keepPast(kept)
                this.#tempoOnTimeline(bpm)
                time("keepPast")
                if (this.guarding) {
                    const overlap = this.#overlapProblem(overlaps)
                    if (overlap !== null) {throw new Error(overlap)}
                }
                time("overlap")
                // Effects the script added (an effect preset, a chain) come in at nothing and fade up (no jumps).
                if (this.#project.engine.isPlaying.getValue()) {
                    const recording = this.#project.engine.isRecording.getValue()
                    this.#effectBoxes().filter(box => !hadEffects.has(box)).forEach(box => {
                        const amount = this.#amountOf(box)
                        if (amount === null) {return}
                        fadesIn.push({parameter: amount, to: numeric(amount.getValue())})
                        const silent = amount.valueMapping.y(0)
                        if (recording) {amount.field.setValue(silent as never)} else {amount.setValue(silent as never)}
                    })
                }
            }))
            time("commit")
        } catch (error) {
            return this.#status(request, {state: "failed", reason: "invalid_args", detail: errorText(error)})
        } finally {
            this.#params = null
        }
        const touched = this.#touched
        const updates = this.#updates
        this.#touched = null
        if ([...touched.keys()].some(address => this.#held.has(address))) {
            this.#project.editing.undo()
            return this.#status(request, {state: "dropped", reason: "held", detail: "it changed a control you're holding"})
        }
        fadesIn.forEach(({parameter, to}) => void this.#fade(request, parameter, numeric(parameter.valueMapping.y(0)), to, EffectFadeBeats))
        this.#lastAgentEdit = {label: plan.description, steps: this.#historySteps}
        this.#jamming ||= this.#project.engine.isPlaying.getValue()
        const after = this.snapshot("full")
        time("after")
        const touchedNow = touchedBetween(before, after)
        time("touched")
        this.#status(request, {state: "applied",
            result: {ref: "project", label: plan.description, value: serialize(value), updates, ms,
                touched: touchedNow,
                ...(corrections.length > 0 || limited !== null ? {corrected: [...corrections.map(({field, from, to}) =>
                    `${field}: ${from} → ${to} (outside its range or its safe ceiling)`), ...(limited === null ? [] : [limited])]} : {})}})
    }

    // An effect's amount, to fade it in and out with no jump: its wet (reverbs, delay) or mix (compressor, crusher,
    // waveshaper...); null for one without (an EQ, a gate), which switches in and out as it is.
    #amountOf(box: Box): AutomatableParameterFieldAdapter | null {
        const field = primitives(box.fields()).find(field => ["wet", "mix"].includes(String(field.fieldName)))
        return field === undefined ? null : this.#project.parameterFieldAdapters.opt(field.address).unwrapOrNull()
    }

    // Every audio effect in the project, to see whether an edit added one.
    #effectBoxes(): Box[] {
        return this.#units().flatMap(unit => unit.box.audioEffects.pointerHub.incoming().map(({box}) => box))
    }

    #effectCount(): number {
        return this.#units().reduce((sum, unit) => sum + unit.box.audioEffects.pointerHub.incoming().length, 0)
    }

    // A safe default (2026-11-25, B4): an agent's edit that adds an effect, with no limiter switched on at the master,
    // puts openDAW's Maximizer at the end of the master's effects, so a heavy chain can't clip the output. A producer who
    // switched theirs off isn't overridden by edits that add nothing. Inside the edit, so it's one undo step with it.
    #safetyLimiter(): string | null {
        const master = this.#units().find(unit => unit.isOutput)
        const factory = effectFactory("Maximizer")
        if (master === undefined || factory === null) {return null}
        const limiting = master.box.audioEffects.pointerHub.incoming().some(({box}) => box instanceof MaximizerDeviceBox && box.enabled.getValue())
        if (limiting) {return null}
        this.#project.api.insertEffect(master.box.audioEffects, factory)
        return "added a Maximizer at the end of the master (a safety limiter: none was switched on)"
    }

    // Inside the script's edit: every field it wrote, brought into openDAW's declared range (Guard.ts), named as a
    // person reads it (the box and the field's path).
    #guard(): Correction[] {
        const touched = this.#touched
        if (touched === null) {return []}
        const corrections: Correction[] = []
        for (const {address, previous} of [...touched.values()]) {
            this.#project.boxGraph.findVertex(address).ifSome(vertex => {
                const correction = guardField(vertex, previous)
                if (correction === null) {return}
                const path = vertex.box.mapFields(field => field.fieldName, ...vertex.address.fieldKeys).join("/")
                corrections.push({...correction, field: `${vertex.box.name} › ${path}`})
            })
        }
        return corrections
    }

    // The loop as it is now.
    #loopNow(): { enabled: boolean, from: ppqn, to: ppqn } {
        const {loopArea} = this.#project.timelineBox
        return {enabled: loopArea.enabled.getValue(), from: loopArea.from.getValue(), to: loopArea.to.getValue()}
    }

    // A loop change that leaves the playhead outside the loop would move it (to the loop's start at the next wrap, or on
    // past it): the playhead is the producer's, so the new loop must hold where it is now (decided 2026-11-24).
    #loopProblem(before: { enabled: boolean, from: ppqn, to: ppqn }): string | null {
        const after = this.#loopNow()
        if (!after.enabled || (before.enabled && before.from === after.from && before.to === after.to)) {return null}
        const position = this.#project.engine.position.getValue()
        if (!this.#project.engine.isPlaying.getValue() || (position >= after.from && position < after.to)) {return null}
        return `not applied: the new loop (${this.#pos(after.from)} to ${this.#pos(after.to)}) leaves out the playhead at ${this.#pos(position)}, ` +
            "which would move it; the playhead is the producer's: make the loop include where it is now"
    }

    // Where each region starts and ends, by address: what a script did to the timeline's past (#playedProblem).
    // Read from the boxes: a track's list of region adapters catches up only when the edit ends, so mid-edit it misses a
    // region the script just made (2026-11-25: a part placed at bar 11 while the playhead was at bar 24 got through).
    #spans(): Map<string, { position: ppqn, complete: ppqn, box: NoteRegionBox | AudioRegionBox }> {
        // From the boxes (root → units → tracks → regions), not the adapters: a track made in this script has no adapter yet.
        type Hub = { pointerHub: { incoming(): ReadonlyArray<{ box: unknown }> } }
        const boxes = (hub: Hub | undefined): ReadonlyArray<{ tracks?: Hub, regions?: Hub }> =>
            hub === undefined ? [] : hub.pointerHub.incoming().map(pointer => pointer.box as { tracks?: Hub, regions?: Hub })
        return new Map(boxes(this.#project.rootBox.audioUnits).flatMap(unit => boxes(unit.tracks)).flatMap(track => boxes(track.regions))
            .filter((box): box is NoteRegionBox | AudioRegionBox => box instanceof NoteRegionBox || box instanceof AudioRegionBox)
            .map(box => [box.address.toString(), {position: box.position.getValue(), complete: box.position.getValue() + box.duration.getValue(), box}]))
    }

    // Regions that overlap on one track, as openDAW's ProjectValidation sees them (RegionOverlap: each next pair by
    // position): keyed by the pair, with what to tell an agent. openDAW repairs them whenever the project is loaded, so
    // also on every export (a copy): the earlier one cut short, or both deleted when they start together (2026-11-25: a
    // fill script laid a groove region over a fill and an export showed "Some data is corrupt", 4 boxes).
    #overlaps(): Map<string, string> {
        type Hub = { pointerHub: { incoming(): ReadonlyArray<{ box: unknown }> } }
        const units = this.#project.rootBox.audioUnits.pointerHub.incoming().map(pointer => pointer.box as { tracks?: Hub })
        const found = new Map<string, string>()
        for (const unit of units) {
            for (const {box} of unit.tracks?.pointerHub.incoming() ?? []) {
                if (!(box instanceof TrackBox)) {continue}
                const sorted = RegionOverlap.sortedRegions(box)
                for (let index = 1; index < sorted.length; index++) {
                    const [left, right] = [sorted[index - 1], sorted[index]]
                    if (RegionOverlap.find([left, right]).isEmpty()) {continue}
                    const span = (region: typeof left): string => `"${region.label.getValue()}" (${this.#pos(region.position.getValue())} to ` +
                        `${this.#pos(region.position.getValue() + region.duration.getValue())})`
                    found.set(`${left.address.toString()}|${right.address.toString()}`, `${span(left)} and ${span(right)}`)
                }
            }
        }
        return found
    }

    #overlapProblem(before: Map<string, string>): string | null {
        const added = [...this.#overlaps()].filter(([key]) => !before.has(key)).map(([, text]) => text)
        if (added.length === 0) {return null}
        return `not applied: regions would overlap on one track: ${added.join("; ")}. openDAW can't keep overlapping regions ` +
            "(on load and on export it cuts the earlier one short, or deletes both if they start together). End the earlier " +
            "region where the later one starts (box.duration), or start the later one where the earlier ends; muting one doesn't help"
    }

    // With the loop off, the bars already played are the producer's take (2026-11-25: a live jam's new chords and pad
    // were placed from bar 1 while the playhead was at bars 15 and 70, so they were never heard, and a fix lengthened
    // them back over bars already played). A script may not start a region, move one or lengthen one into them; it
    // starts a new region from the next bar line instead. Notes rewritten in place aren't caught here (stages, for now).
    // A new notes region placed into the bars played is moved up instead (2026-11-24: an edit is planned a few bars before
    // it lands, so a part placed at "the next bar" was often refused when it landed, the workers retried for minutes, and
    // the parts they'd parked left gaps): it starts at the current bar, its loop going on in step, as if it had started where
    // it was placed. One that would end by then is moved whole. Moved or lengthened regions are still refused.
    #playedProblem(before: Map<string, { position: ppqn, complete: ppqn }>): string | null {
        const {engine, timelineBox} = this.#project
        if (!engine.isPlaying.getValue() || timelineBox.loopArea.enabled.getValue() || this.#composing()) {return null}
        const bar = this.#bar()
        const played = Math.floor(engine.position.getValue() / bar) * bar
        const problems = [...this.#spans()].flatMap(([address, {position, complete, box}]) => {
            const was = before.get(address)
            if (was === undefined) {
                if (position >= played) {return []}
                if (!(box instanceof NoteRegionBox)) {return [`a new region from ${this.#pos(position)} to ${this.#pos(complete)}`]}
                const loopDuration = box.loopDuration.getValue()
                if (complete <= played + bar) {
                    box.position.setValue(played)
                } else {
                    const cut = played - position
                    box.position.setValue(played)
                    box.duration.setValue(complete - played)
                    if (loopDuration > 0) {box.loopOffset.setValue((box.loopOffset.getValue() + cut) % loopDuration)}
                }
                return []
            }
            if (position < was.position && position < played) {return [`a region moved back to ${this.#pos(position)}`]}
            if (complete > was.complete && was.complete < played) {
                return [`a region that ended at ${this.#pos(was.complete)} lengthened to ${this.#pos(complete)}`]
            }
            return []
        })
        if (problems.length === 0) {return null}
        return `not applied: the loop is off and bars before ${this.#pos(played)} are already played (the producer's take); ` +
            `${problems.join("; ")} would reach into them. Start a new region at \`here\` (the bar this edit landed on, ` +
            `${this.#pos(played)}), running to the song's end`
    }

    // With the loop off, an edit to a part's notes changes only what's still to play (2026-11-25: stages rewrote the
    // notes of regions running from bar 1, so the take replayed only the last stage). Before a script, each region the
    // playhead is inside has its notes copied aside (#keepingPast); after, one whose notes changed is split where the
    // playhead is (the next sixteenth): the bars before keep the copied notes as a new region, the region itself (its
    // ref unchanged) starts there with the new ones, its pattern in phase. An unchanged one's copy is dropped.
    #keepingPast(): Kept[] {
        const {engine, timelineBox} = this.#project
        if (!engine.isPlaying.getValue() || timelineBox.loopArea.enabled.getValue() || this.#composing()) {return []}
        const at = Math.ceil(engine.position.getValue() / PPQN.SemiQuaver) * PPQN.SemiQuaver
        return this.#units().flatMap(unit => unit.tracks.values().flatMap(track => track.regions.collection.asArray()))
            .filter((region): region is NoteRegionBoxAdapter => region instanceof NoteRegionBoxAdapter)
            .filter(region => region.position < at && region.complete > at && region.hasCollection)
            .map(region => {
                const saved = noteFields(region.optCollection.unwrap())
                return {region, saved, notes: notesText(saved), at, loop: [region.loopOffset, region.loopDuration] as [number, number]}
            })
    }

    #keepPast(kept: Kept[]): void {
        kept.forEach(({region, saved, notes, at, loop: [wasOffset, wasLoop]}) => {
            const changed = region.box.isAttached() && (region.loopDuration !== wasLoop || region.loopOffset !== wasOffset)
            if (!region.box.isAttached() || (!changed && notesText(noteFields(region.optCollection.unwrap())) === notes)) {return}
            const {boxGraph} = this.#project
            const copy = NoteEventCollectionBox.create(boxGraph, UUID.generate())
            saved.forEach(([position, duration, pitch, velocity, playCount, playCurve, cent, chance]) => NoteEventBox.create(boxGraph, UUID.generate(), box => {
                box.position.setValue(position); box.duration.setValue(duration); box.pitch.setValue(pitch); box.velocity.setValue(velocity)
                box.playCount.setValue(playCount); box.playCurve.setValue(playCurve); box.cent.setValue(cent); box.chance.setValue(chance)
                box.events.refer(copy.events)
            }))
            const {position, duration, loopOffset, loopDuration} = region
            const played = at - position
            region.box.position.setValue(at)
            region.box.duration.setValue(duration - played)
            region.box.loopOffset.setValue((loopOffset + played) % loopDuration)
            // The bars played keep their loop as it was (a part at half time doubles it in the script).
            const past = region.copyTo({position, duration: played, loopOffset: wasOffset, loopDuration: wasLoop})
            past.box.events.refer(copy.owners)
        })
    }

    // With the loop off, a tempo set by a script (api.setBpm, a step) is also written to the tempo track where the
    // playhead is, so the take replays it (2026-11-25: a live jam's lofi slowdown, eight steps, replayed at one tempo).
    // A step: the tempo playing now, then the new one, at the same position; later points are dropped (from here, this).
    #tempoOnTimeline(before: number): void {
        const {engine, timelineBox, boxGraph} = this.#project
        const after = timelineBox.bpm.getValue()
        if (after === before || !engine.isPlaying.getValue() || timelineBox.loopArea.enabled.getValue()) {return}
        const {tempoTrack} = timelineBox
        const collection = tempoTrack.events.targetVertex
        if (collection.isEmpty() || !(collection.unwrap().box instanceof ValueEventCollectionBox)) {return}
        const events = (collection.unwrap().box as ValueEventCollectionBox).events
        const points = events.pointerHub.incoming().map(pointer => pointer.box)
            .filter((box): box is ValueEventBox => box instanceof ValueEventBox)
        const automated = tempoTrack.enabled.getValue() && points.length > 0
        const now = automated ? engine.bpm.getValue() : before
        const at = Math.ceil(engine.position.getValue() / PPQN.SemiQuaver) * PPQN.SemiQuaver
        points.filter(point => !automated || point.position.getValue() >= at).forEach(point => point.delete())
        const point = (position: ppqn, value: number, index: number): void => {
            ValueEventBox.create(boxGraph, UUID.generate(), box => {
                box.events.refer(events)
                box.position.setValue(position)
                box.value.setValue(value)
                box.index.setValue(index)
                box.interpolation.setValue(0)
            })
        }
        if (!automated) {point(0, before, 0)}
        point(at, now, 0)
        point(at, after, 1)
        tempoTrack.enabled.setValue(true)
    }

    // The tempo lane's events as a fingerprint, and its last tempo (2026-11-25: a script's tempo glide changed no field,
    // so the ledger never gave the tempo to the trap dial's direction, and the dial left it at 136 at every position).
    #tempoLane(): { tempoLane: { sig: string, last: number } } | null {
        if (!this.#tempoAutomated()) {return null}
        const collection = this.#project.timelineBox.tempoTrack.events.targetVertex.unwrap().box
        if (!(collection instanceof ValueEventCollectionBox)) {return null}
        const events = collection.events.pointerHub.incoming().map(pointer => pointer.box)
            .filter((box): box is ValueEventBox => box instanceof ValueEventBox)
            .map(box => [box.position.getValue(), box.value.getValue()] as const).sort((a, b) => a[0] - b[0])
        if (events.length === 0) {return null}
        return {tempoLane: {sig: events.map(([at, bpm]) => `${at}@${Math.round(bpm * 100) / 100}`).join(","), last: events[events.length - 1][1]}}
    }

    #tempoAutomated(): boolean {
        const {tempoTrack} = this.#project.timelineBox
        return tempoTrack.enabled.getValue() && tempoTrack.events.targetVertex.mapOr(collection =>
            collection.box instanceof ValueEventCollectionBox && collection.box.events.pointerHub.incoming().length > 0, false)
    }

    // The project's tempo and every tempo event, against openDAW's TempoRange (in BPM). A tempo event's value is a plain
    // value-event field with no declared range, so the field guard can't catch it: a script that wrote normalized values
    // ((bpm - 60) / 180) set the tempo to 0.33 BPM and the playhead all but stopped for 6 minutes (2026-11-23). Thrown
    // inside the edit, so openDAW rolls the whole script back.
    #tempoProblem(): string | null {
        const {timelineBox} = this.#project
        const bad = (bpm: number): boolean => !Number.isFinite(bpm) || bpm < TempoRange.min || bpm > TempoRange.max
        const range = `${TempoRange.min} to ${TempoRange.max} BPM`
        if (bad(timelineBox.bpm.getValue())) {return `not applied: the tempo would be ${timelineBox.bpm.getValue()} BPM, outside ${range}`}
        const collection = timelineBox.tempoTrack.events.targetVertex
        if (collection.isEmpty()) {return null}
        const box = collection.unwrap().box
        if (!(box instanceof ValueEventCollectionBox)) {return null}
        const values = box.events.pointerHub.incoming()
            .map(pointer => pointer.box).filter((box): box is ValueEventBox => box instanceof ValueEventBox)
            .map(box => box.value.getValue())
        const out = values.filter(bad)
        return out.length === 0 ? null : `not applied: tempo events are in BPM (${range}), as the project's tempo is, not normalized; ` +
            `this would set ${out.length} to ${out.slice(0, 3).map(value => Math.round(value * 1000) / 1000).join(", ")}`
    }

    // A ref as a script sees it: the adapter openDAW's UI uses.
    #resolve(ref: string): unknown {
        if (/^r\d+$/.test(ref)) {
            const key = [...this.#regionRefs].find(([, value]) => value === ref)?.[0]
            return this.#units().flatMap(unit => unit.tracks.values().flatMap(track => track.regions.collection.asArray()))
                .find(region => region.address.toString() === key) ?? null
        }
        if (/\.fx\d+$/.test(ref)) {
            return this.#units().flatMap(unit => this.#effects(unit)).find(effect => effect.ref === ref)?.adapter ?? null
        }
        return this.#units().find(unit => this.#trackRef(unit) === this.#named(ref)) ?? null
    }

    // Runs an edit tagged as the requesting agent's (origin tagging).
    #tagged<R>(request: Apply, edit: () => R): R {
        this.#applying = {actor: request.from, request: request.id}
        try {
            return edit()
        } finally {
            this.#applying = null
        }
    }

    // Playing with the loop off (a jam, recorded or not): the song runs on, so a change belongs at its place in the timeline.
    // Not in compose, where a change is the song's setting throughout and nothing played is a take.
    #onTimeline(): boolean {
        return this.#project.engine.isPlaying.getValue() && !this.#project.timelineBox.loopArea.enabled.getValue() && !this.#composing()
    }

    // A modulation (ModulatePlan): one value region on the parameter's lane, its cycle looping, written as boxes (as
    // #writeLane). Loop on: over the loop's bars, the cycle fitted to divide them, so every pass plays it whole and the
    // passes join. Loop off: from where it lands to the song's end. Its phase puts the value where it lands at the one
    // playing there, on its way up, so nothing jumps (2026-11-25, the producer: no value jumps). Off (low = high): the
    // modulation is cleared from where it lands (the whole loop, loop on), gliding to that value; a lane left empty
    // goes, so the parameter is the mixer's setting again.
    async #modulate(request: Apply, plan: ModulatePlan): Promise<void> {
        const param = this.#param(plan.ref)
        if (param === null) {return this.#status(request, {state: "failed", reason: "unknown_ref", detail: plan.ref})}
        const {parameter} = param
        if (isSwitch(parameter) || isStepped(parameter)) {
            return this.#status(request, {state: "failed", reason: "invalid_args", detail: `${param.label} is a switch or a choice: it can't sweep`})
        }
        if (parameter.optTracks().isEmpty()) {return this.#status(request, {state: "failed", reason: "not_allowed", detail: `${param.label} can't have an automation lane`})}
        if (![plan.low, plan.high, plan.beats].every(Number.isFinite) || plan.beats <= 0) {
            return this.#status(request, {state: "failed", reason: "invalid_args", detail: `low ${plan.low}, high ${plan.high}, beats ${plan.beats}`})
        }
        const ceiling = ceilingOf(parameter.field)
        const ranged = (value: number): number => {
            const clamped = numeric(parameter.valueMapping.clamp(value as never))
            return ceiling !== null && clamped > ceiling ? ceiling : clamped
        }
        const low = ranged(Math.min(plan.low, plan.high)), high = ranged(Math.max(plan.low, plan.high))
        const held = (): boolean => this.#held.has(parameter.address.toString())
        if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        if (!(await this.#land(request, this.#onTimeline()))) {return}
        if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        const {timelineBox, editing} = this.#project
        const at = this.#writeFrom(request)
        const {loopArea} = timelineBox
        const looped = loopArea.enabled.getValue()
        const [start, end] = looped ? [loopArea.from.getValue(), loopArea.to.getValue()]
            : [at, Math.max(timelineBox.durationInPulses.getValue(), at + 64 * PPQN.Quarter)]
        const from = numeric(this.valueAt(parameter, at))
        const unit = (value: number): number => numeric(parameter.valueMapping.x(value as never))
        const lane = `in the timeline (automation, ${looped ? "the loop" : `from ${this.#pos(at)}`})`
        if (high - low < 1e-6) {
            let emptied = false
            const cleared = this.#tagged(request, () => editing.modify(() => {
                parameter.track.ifSome(track => {
                    // To its last region's end: a repeating automation (automate's until) can run past the song.
                    const last = Math.max(end, ...track.regions.collection.asArray().map(region => region.complete))
                    RegionClipResolver.fromRange(track, looped ? start : at, looped ? end : last)()
                    if (track.regions.collection.asArray().length > 0) {return}
                    // The field plays once the lane is gone: it starts where the modulation was, then glides.
                    parameter.field.setValue(from as never)
                    track.box.delete()
                    emptied = true
                })
                return true
            }).unwrapOrNull()) === true
            if (!cleared) {return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "the modulation couldn't be cleared"})}
            if (emptied) {
                await this.#ramp(request, parameter, from, low, GlideBeats)
            } else {
                this.#writeLane(request, parameter, looped ? start : at, looped ? end - start : GlideBeats * PPQN.Quarter, looped ? low : from, low, true)
            }
            return this.#status(request, {state: "applied", detail: `modulation off, ${lane}`, result: {ref: param.ref, label: param.label, from, to: low}})
        }
        const asked = plan.beats * PPQN.Quarter
        const period = Math.round(looped ? (end - start) / Math.max(1, Math.round((end - start) / asked)) : asked)
        const triangle = plan.shape !== "sine"
        // phase 0 is low, 0.5 high.
        const value = (phase: number): number => triangle
            ? phase < 0.5 ? low + (high - low) * 2 * phase : high - (high - low) * 2 * (phase - 0.5)
            : low + (high - low) * (1 - Math.cos(2 * Math.PI * phase)) / 2
        const u = (Math.min(high, Math.max(low, from)) - low) / (high - low)
        const first = triangle ? u / 2 : Math.acos(1 - 2 * u) / (2 * Math.PI)
        const wrap = (x: number, n: number): number => ((x % n) + n) % n
        const offset = wrap(at - start, period)                 // where it lands in the cycle
        const phaseAt = (t: number): number => wrap(first + (t - offset) / period, 1)
        const corners = triangle ? [0, 0.5] : Array.from({length: 16}, (_, k) => k / 16)
        const times = [...new Set([0, period, ...corners.map(corner => Math.round(wrap((corner - first) * period + offset, period)))])].sort((a, b) => a - b)
        const beats = Number((period / PPQN.Quarter).toFixed(2))
        const label = `${ModulationLabel} ${low.toFixed(2)}–${high.toFixed(2)}, every ${beats} beats, ${triangle ? "triangle" : "sine"}`
        const written = this.#tagged(request, () => editing.modify(() => {
            const point = this.#laneRegion(parameter, start, end - start, period, label)
            times.forEach(t => point(t, unit(value(phaseAt(t === period ? 0 : t))), 0, true))
            return true
        }).unwrapOrNull()) === true
        if (!written) {return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "the automation lane couldn't be written"})}
        this.#status(request, {state: "applied", detail: `${label}, ${lane}`, result: {ref: param.ref, label: param.label, from, to: high}})
    }

    // Automation drawn point by point (AutomatePlan): one value region on the parameter's lane over timeline bars from..to,
    // written at once as boxes (as #writeLane), replacing what the lane had there. A point before the first one holds the
    // value playing at the span's start, so the span begins where the song was. Switches and stepped choices only step.
    async #draw(request: Apply, plan: AutomatePlan): Promise<void> {
        const param = this.#param(plan.ref)
        if (param === null) {return this.#status(request, {state: "failed", reason: "unknown_ref", detail: plan.ref})}
        const {parameter} = param
        if (parameter.optTracks().isEmpty()) {return this.#status(request, {state: "failed", reason: "not_allowed", detail: `${param.label} can't have an automation lane`})}
        const bar = this.#bar()
        const invalid = (detail: string) => this.#status(request, {state: "failed", reason: "invalid_args", detail})
        if (!Number.isInteger(plan.from) || !Number.isInteger(plan.to) || plan.from < 1 || plan.to <= plan.from) {
            return invalid(`bars ${plan.from} to ${plan.to}: from is a bar from 1, to a later one (not included)`)
        }
        const span = (plan.to - plan.from) * bar
        let start = (plan.from - 1) * bar
        if (!Array.isArray(plan.points) || plan.points.length === 0 || plan.points.length > MaxPoints) {
            return invalid(`${plan.points?.length ?? 0} points: 1 to ${MaxPoints}`)
        }
        const outside = plan.points.find(point => !Number.isFinite(point.beat) || !Number.isFinite(point.value)
            || point.beat < 0 || point.beat * PPQN.Quarter > span)
        if (outside !== undefined) {return invalid(`a point at beat ${outside.beat} (value ${outside.value}): beats run from 0 to ${span / PPQN.Quarter}, the span's length`)}
        const switched = isSwitch(parameter), stepped = switched || isStepped(parameter)
        const ceiling = ceilingOf(parameter.field)
        const ranged = (value: number): number => {
            if (switched) {return value !== 0 ? 1 : 0}
            const clamped = numeric(parameter.valueMapping.clamp(value as never))
            const capped = ceiling !== null && clamped > ceiling ? ceiling : clamped
            return isStepped(parameter) ? Math.round(capped) : capped
        }
        const points = [...plan.points].sort((a, b) => a.beat - b.beat)
            // A point on the span's end (a fade's last, 2026-12-05 scenario staged-name: refused, the fade never written)
            // goes just inside it, a tick before.
            .map(point => ({at: Math.min(span - 1, Math.round(point.beat * PPQN.Quarter)), value: ranged(point.value), glide: point.glide === true && !stepped}))
        const held = (): boolean => this.#held.has(parameter.address.toString())
        if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        if (!(await this.#land(request))) {return}
        if (held()) {return this.#status(request, {state: "dropped", reason: "held"})}
        // Perform with the loop off: the bars played, the one playing included, are the producer's take.
        const {engine, editing} = this.#project
        const next = (Math.floor(engine.position.getValue() / bar) + 1) * bar
        // A span that has gone by while it was planned starts at the next bar instead, its shape whole (2026-12-08, session
        // ca60f932: the producer's crunch, demonstrated, came back as bars 24 to 27 when the playhead was at 29, refused,
        // and nothing was heard). The bars played stay as they were.
        const moved = this.#onTimeline() && start < next
        if (moved) {start = next}
        // Repeating to `until` (a bar after the pass): the region runs there, its pass looping.
        const length = Number.isInteger(plan.until) && plan.until! > plan.to ? (plan.until! - plan.from) * bar : span
        const bars = `${moved ? `bars ${start / bar + 1}–${(start + span) / bar} (moved on from ${plan.from}–${plan.to - 1}, played by then)` : `bars ${plan.from}–${plan.to - 1}`}${length > span ? `, repeating to bar ${(start + length) / bar}` : ""}`
        const before = numeric(this.valueAt(parameter, start))
        if (points[0].at > 0) {points.unshift({at: 0, value: before, glide: false})}
        const unit = (value: number): number => numeric(parameter.valueMapping.x((switched ? value !== 0 : value) as never))
        const label = `${AutomationLabel}, ${bars}, ${plan.points.length} points`
        const written = this.#tagged(request, () => editing.modify(() => {
            const write = this.#laneRegion(parameter, start, length, span, label)
            // Two points at one position (a step) take indexes 0 and 1; openDAW keeps at most two there.
            const indexes = new Map<number, number>()
            points.forEach(point => {
                const index = indexes.get(point.at) ?? 0
                if (index > 1) {return}
                indexes.set(point.at, index + 1)
                write(point.at, unit(point.value), index, point.glide)
            })
            return true
        }).unwrapOrNull()) === true
        if (!written) {return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "the automation lane couldn't be written"})}
        this.#status(request, {state: "applied", detail: `${label}, in the timeline${engine.isPlaying.getValue() && this.#project.timelineBox.loopArea.enabled.getValue() ? " (every pass of the loop it covers)" : ""}`,
            result: {ref: param.ref, label: param.label, from: before, to: points[points.length - 1].value}})
    }

    // An agent's set or ramp in a loop-off jam, written into the parameter's automation lane where it lands (2026-11-25:
    // parks and fades were mixer settings only, so an export played the final mix for the whole song: parts muted from
    // bar 1, a master faded to -60 dB). A small value region per change, just ahead of the playhead: a step (the value
    // playing, then the new one) or a ramp (two points, linear). openDAW holds a lane's first value before its first
    // region and each region's last value after it, so the song before the change plays as it did. Written as boxes,
    // past openDAW's recorder (whose per-tick regions hung the engine, see #ramp), and a later change on the same lane
    // cuts this one's region where it starts (RegionClipResolver), as a recorded take would.
    async #automate(request: Apply, param: Param, to: number, beats: number): Promise<void> {
        const {parameter} = param
        const {engine} = this.#project
        const key = parameter.address.toString()
        const at = this.#writeFrom(request)
        const duration = beats > 0 ? beats * PPQN.Quarter : PPQN.SemiQuaver
        const from = numeric(this.valueAt(parameter, at))
        if (parameter.optTracks().isEmpty()) {return this.#status(request, {state: "failed", reason: "not_allowed", detail: `${param.label} can't have an automation lane`})}
        this.#ramping.set(key, request.id)
        const written = this.#writeLane(request, parameter, at, duration, from, to, beats > 0)
        if (!written) {
            this.#ramping.delete(key)
            return this.#status(request, {state: "failed", reason: "opendaw_error", detail: "the automation lane couldn't be written"})
        }
        this.#jamming = true
        this.#report(param, from, to, request)
        if (beats > 0) {this.#status(request, {state: "running", landsAt: this.#pos(at)})}
        const mine = (): boolean => this.#ramping.get(key) === request.id
        const end = at + duration
        while (mine() && this.#onTimeline() && engine.position.getValue() < end) {await this.#clock.tick()}
        if (mine()) {this.#ramping.delete(key)}
        const lane = `in the timeline (automation, ${this.#pos(at)}${beats > 0 ? ` to ${this.#pos(end)}` : ""})`
        if (!mine() && this.#ramping.has(key)) {
            return this.#status(request, {state: "applied", detail: `${lane}; a later change of this control takes over from where it starts`,
                result: {ref: param.ref, label: param.label, from, to}})
        }
        this.#status(request, {state: "applied", detail: lane, result: {ref: param.ref, label: param.label, from, to}})
    }

    // Inside an edit: a new value region on a parameter's lane (the lane made if it has none) from `at` for `duration`,
    // its content looping every `loop`, cutting what the lane had there (RegionClipResolver, as a recorded take would).
    // Returns how to put a point in it: its position from the region's start, its value in the field's unit.
    #laneRegion(parameter: AutomatableParameterFieldAdapter, at: ppqn, duration: ppqn, loop: ppqn, label: string)
        : (position: ppqn, value: number, index: number, linear: boolean) => void {
        const {boxGraph, boxAdapters} = this.#project
        const owner = parameter.optTracks().unwrap()
        const track = owner.controls(parameter.field).unwrapOrElse(() =>
            boxAdapters.adapterFor(owner.create(TrackType.Value, parameter.field), TrackBoxAdapter))
        RegionClipResolver.fromRange(track, at, at + duration)()
        const collection = ValueEventCollectionBox.create(boxGraph, UUID.generate())
        ValueRegionBox.create(boxGraph, UUID.generate(), box => {
            box.position.setValue(at)
            box.duration.setValue(duration)
            box.loopDuration.setValue(loop)
            box.hue.setValue(ColorCodes.forTrackType(TrackType.Value))
            box.label.setValue(label)
            box.events.refer(collection.owners)
            box.regions.refer(track.box.regions)
        })
        return (position, value, index, linear) => {
            const event = ValueEventBox.create(boxGraph, UUID.generate(), box => {
                box.events.refer(collection.events)
                box.position.setValue(position)
                box.index.setValue(index)
                box.value.setValue(value)
            })
            InterpolationFieldAdapter.write(event.interpolation, linear ? Interpolation.Linear : Interpolation.None)
        }
    }

    // One value region on a parameter's lane (made if it has none), from `at` for `duration`: from → to, linear or a step.
    // back: a step to this value at the end (a parked effect's amount, set back once it's switched off).
    // request null: the producer's hand (#handDone), not tagged as anyone's edit.
    #writeLane(request: Apply | null, parameter: AutomatableParameterFieldAdapter, at: ppqn, duration: ppqn, from: number, to: number,
               linear: boolean, back?: number): boolean {
        const {editing} = this.#project
        const unit = (value: number): number => parameter.valueMapping.x((isSwitch(parameter) ? value !== 0 : value) as never)
        if (parameter.optTracks().isEmpty()) {return false}
        const tagged = <R>(edit: () => R): R => request === null ? edit() : this.#tagged(request, edit)
        return tagged(() => editing.modify(() => {
            const write = this.#laneRegion(parameter, at, duration, duration,
                request === null ? "Producer" : request.from === "agent:team_lead" ? "Team Lead" : "TakeDo")
            const point = (position: ppqn, value: number, index: number, linear: boolean): void => write(position, unit(value), index, linear)
            if (linear) {
                // A level's power curve as a point a beat (lane segments are straight), at most 64.
                const steps = isDecibel(parameter) && Math.abs(to - from) > 1
                    ? Math.min(64, Math.max(4, Math.round(duration / PPQN.Quarter))) : 1
                for (let step = 0; step < steps; step++) {
                    point(Math.round(duration * step / steps), sweep(parameter, from, to, step / steps), 0, true)
                }
                point(duration, to, 0, false)
                if (back !== undefined) {point(duration, back, 1, false)}
            } else {
                point(0, from, 0, false)
                point(0, to, 1, false)
                point(duration, to, 0, false)
            }
            return true
        }).unwrapOrNull()) === true
    }

    // An effect fading in or out through its amount (wet or mix) over `beats`, where it plays: into its lane in a
    // loop-off jam, else live, as a knob turned. Nothing to fade when stopped.
    async #fade(request: Apply, parameter: AutomatableParameterFieldAdapter, from: number, to: number, beats: number): Promise<void> {
        const {engine} = this.#project
        if (!engine.isPlaying.getValue()) {return}
        if (this.#onTimeline()) {
            const at = this.#nextWritable()
            this.#writeLane(request, parameter, at, beats * PPQN.Quarter, from, to, true)
            return
        }
        await this.#ramp(request, parameter, from, to, beats)
    }

    // A change written into a lane changes no field, so it's reported here, as the agent's.
    #report(param: Param, from: number, to: number, request: Apply): void {
        this.#seq++
        this.#connection.send({type: "change", event: {
            seq: this.#seq, t: Date.now(), pos: this.#pos(), playing: this.#project.engine.isPlaying.getValue(),
            actor: request.from, via: "edit", request: request.id,
            changes: [{kind: "value", ref: param.ref, label: param.label, from, to}]}})
    }

    // Like a knob drag: one mark before, unmarked writes each clock tick, one mark after, so the ramp is one undo step.
    // Returns false if a later ramp on the same parameter took over before this one finished.
    async #ramp(request: Apply, parameter: AutomatableParameterFieldAdapter, from: number, to: number,
                beats: number): Promise<boolean> {
        const {editing, engine} = this.#project
        const key = parameter.address.toString()
        this.#ramping.set(key, request.id)
        const mine = (): boolean => this.#ramping.get(key) === request.id
        // While recording, the field is written past openDAW's parameter adapter, so the ramp isn't recorded as automation
        // (2026-11-25: openDAW records every write, one per tick; a loop-off recording's growing automation region hung
        // its engine ~10 bars after the first ramp, `make jam-probe EDITS=ramp`; at one write per 200 ms the agents'
        // parallel long ramps still hung it by bar 25). The take keeps the value as it ends up, not the ramp's shape.
        const write = (value: number): void => {
            this.#applying = {actor: request.from, request: request.id}
            const written = isSwitch(parameter) ? value !== 0 : value
            try {
                editing.modify(() => engine.isRecording.getValue() ? parameter.field.setValue(written) : parameter.setValue(written), false)
            } finally {
                this.#applying = null
            }
        }
        editing.mark()
        const now = (): number => performance.now()
        const startMs = now()
        const durationMs = beats * 60000 / engine.bpm.getValue()
        let wroteAt = -Infinity
        while (durationMs > 0) {
            if (!mine()) {
                editing.mark()
                return false
            }
            const progress = Math.min(1, (now() - startMs) / durationMs)
            // A write each RampWriteMs, not each tick (10 ms): every write is an edit the audio thread applies, and a style
            // change runs ~30 ramps at once (2026-12-06, the producer: "the audio breaks up when a large direction starts").
            if (progress >= 1 || now() - wroteAt >= RampWriteMs) {
                write(sweep(parameter, from, to, progress))
                wroteAt = now()
            }
            if (progress >= 1 || this.#held.has(key)) {break}
            await this.#clock.tick()
        }
        if (durationMs <= 0) {write(to)}
        editing.mark()
        if (mine()) {this.#ramping.delete(key)}
        return true
    }

    // A parameter's value across the loop (or the 4 bars from the playhead, loop off), `points` evenly spaced, as the
    // engine plays it: for scenarios to see a modulation move (test/scenario.mjs, a watch step). null: no such parameter.
    sweep(ref: string, points: number = 64): number[] | null {
        const param = this.#param(ref)
        if (param === null) {return null}
        const {timelineBox: {loopArea}, engine} = this.#project
        const [from, to] = loopArea.enabled.getValue() ? [loopArea.from.getValue(), loopArea.to.getValue()]
            : [engine.position.getValue(), engine.position.getValue() + 16 * PPQN.Quarter]
        return Array.from({length: points}, (_, k) => numeric(this.valueAt(param.parameter, from + (to - from) * k / points)))
    }

    // A parameter set as the producer would (not tagged as an agent's): tests, and a direct control on a card (the
    // producer's own hand, so it's recorded and the Team Lead sees it as theirs). False if there's no such ref. A
    // gesture's writes go unmarked (mark false) between gestureMark() calls, so a drag is one undo step, as a knob's is.
    setAsProducer(ref: string, value: number, mark: boolean = true): boolean {
        if (ref === "tempo") {
            if (!Number.isFinite(value)) {return false}
            this.#project.editing.modify(() => this.#project.timelineBox.bpm.setValue(value), mark)
            return true
        }
        // A track deleted by hand ("t3.deleted", 1), as openDAW's own delete does it.
        const deleted = /^(t\d+)\.deleted$/.exec(ref)?.[1]
        if (deleted !== undefined) {
            const unit = this.#units().find(unit => this.#trackRef(unit) === deleted)
            if (unit === undefined || value < 0.5) {return false}
            this.#project.editing.modify(() => this.#project.api.deleteAudioUnit(unit.box), mark)
            this.#params = null
            return true
        }
        // An effect switched on or off by hand ("t3.fx1.enabled": a bypass toggle on a member's card, 2026-11-26).
        const effect = this.#enabledOf(ref)
        if (effect !== null) {
            this.#project.editing.modify(() => effect.adapter.enabledField.setValue(value >= 0.5), mark)
            return true
        }
        const param = this.#param(ref)
        if (param === null || !Number.isFinite(value)) {return false}
        if (/\.mix\.mute$/.test(param.ref) && value < 0.5) {this.#unparkTrack(param.ref)}
        const {parameter} = param
        const written = isSwitch(parameter) ? value >= 0.5
            : isStepped(parameter) ? Math.round(parameter.valueMapping.clamp(value)) : parameter.valueMapping.clamp(value)
        // While recording, past openDAW's recorder, as the agents' writes are (#ramp): each parameter it records opens an
        // automation region that grows every frame until stop (2026-11-27: a 15-minute recorded jam, each card dial the
        // producer touched left one growing, ~1400 box updates every 5 s by the end, and the dropouts climbed with them,
        // the engine's render flat; `make jam-probe EDITS=hand`). The hand is heard at once; in a loop-off jam it goes
        // into the lane as one region when the gesture ends (#handDone), so the song keeps it in its place.
        // Over an automation lane in a loop-off jam, not recording: the lane plays, not the mixer's setting, so a hand
        // that set only the setting went unheard (2026-12-05, the producer's level sliders on a Perform song: the Team
        // Lead's fades were lanes, and a slider's first touch read as the lane's -60 dB). Written into the lane as it
        // moves, a step where the playhead is (at most every 150 ms), then one region over the gesture when it ends.
        // Its lane as #laneRegion finds it: parameter.track stays empty for a lane made after the parameter's adapter
        // (session 2ec0173e: the crusher's mix and the delay's wet, lanes from their fade-ins, read as laneless, so the hand
        // set only the setting under the lane, and was heard once let go, when the backend's set went into the lane).
        const lane = parameter.track.nonEmpty() ? parameter.track : parameter.optTracks().flatMap(owner => owner.controls(parameter.field))
        // Recording too: the lane is written directly, not through openDAW's recorder (session 46766dae: recording, the
        // crusher's mix set only the setting under its lane and was heard once let go; hold-crusher-mix-recording).
        const laned = lane.nonEmpty() && this.#onTimeline()
        if (laned) {
            // Held over a lane, each move is written into it where agents write theirs, heard: from the first sixteenth
            // LeadMs past the playhead (#nextWritable), at least a beat or 0.6 s long, at most every 100 ms; let go, the
            // gesture goes in as one region (#handDone). A step from the playhead started behind the engine, which renders
            // the 150 ms output buffer ahead, and a lane switched off still played in the engine (2026-12-08, sessions
            // 47a792fe to 2ec0173e: a low-pass, the crusher's mix, a delay's wet, each a lane, heard only once let go).
            const key = parameter.address.toString(), now = this.#project.engine.position.getValue()
            if (!this.#hand.has(key)) {
                this.#hand.set(key, {parameter, at: now, from: numeric(this.valueAt(parameter, now)), to: numeric(written)})
            }
            const held = this.#hand.get(key)!
            held.to = numeric(written)
            const clock = performance.now()
            if (held.heard === undefined || clock - held.heard >= 100) {
                held.heard = clock
                const reach = Math.max(PPQN.Quarter, Math.ceil(PPQN.secondsToPulses(0.6, this.#project.engine.bpm.getValue()) / PPQN.SemiQuaver) * PPQN.SemiQuaver)
                const at = this.#nextWritable(), wrote = this.#writeLane(null, parameter, at, reach, numeric(written), numeric(written), false)
                this.#handNote({ref: param.ref, route: "lane", now: Math.round(now), at, wrote, to: numeric(written),
                    there: numeric(this.valueAt(parameter, at + PPQN.SemiQuaver)), playing: numeric(this.valueAt(parameter, this.#project.engine.position.getValue()))})
            }
            if (mark) {this.#handDone()}
            return true
        }
        if (this.#project.engine.isRecording.getValue()) {
            const key = parameter.address.toString()
            if (!this.#hand.has(key)) {
                this.#hand.set(key, {parameter, at: this.#project.engine.position.getValue(),
                    from: numeric(this.valueAt(parameter, this.#project.engine.position.getValue())), to: numeric(written)})
            }
            this.#hand.get(key)!.to = numeric(written)
            this.#project.editing.modify(() => parameter.field.setValue(written as never), mark)
            if (mark) {this.#handDone()}
            return true
        }
        this.#project.editing.modify(() => parameter.setValue(written), mark)
        this.#handNote({ref: param.ref, route: "set", to: numeric(written), lane: parameter.track.nonEmpty() || parameter.optTracks().flatMap(owner => owner.controls(parameter.field)).nonEmpty(),
            onTimeline: this.#onTimeline(), playing: numeric(this.valueAt(parameter, this.#project.engine.position.getValue()))})
        return true
    }

    #handNote(note: Record<string, unknown>): void {
        if (this.#hands.length >= 60) {return}
        const level = (globalThis as { takedoLevel?: () => number | null }).takedoLevel?.() ?? null
        this.#hands.push({t: Date.now(), pos: this.#pos(this.#project.engine.position.getValue()), ...note, level: level === null ? null : Number(level.toFixed(3))})
    }

    gestureMark(): void {
        this.#handDone()
        this.#project.editing.mark()
    }

    // A gesture made while recording, ended: in a loop-off jam, one value region on each touched parameter's lane, from
    // where the hand took it to where it let go (linear, at least a sixteenth), so the take keeps it; else (loop on) the
    // mixer's setting stays, as an agent's does.
    #handDone(): void {
        if (this.#hand.size === 0) {return}
        const touched = [...this.#hand.values()]
        this.#hand.clear()
        if (!this.#onTimeline()) {return}
        const now = this.#project.engine.position.getValue()
        touched.forEach(({parameter, at, from, to}) => {
            const start = Math.max(0, Math.min(at, now - PPQN.SemiQuaver))
            this.#writeLane(null, parameter, start, Math.max(PPQN.SemiQuaver, now - start), from, to, !isSwitch(parameter) && !isStepped(parameter))
        })
    }

    // Whether a ref is a parameter that can be set (a direct control's binding).
    hasParam(ref: string): boolean {return this.#param(ref) !== null || this.#enabledOf(ref) !== null}

    #enabledOf(ref: string): Effect | null {
        const match = /^(.+\.fx\d+)\.enabled$/.exec(this.#named(ref))
        if (match === null) {return null}
        return this.#units().flatMap(unit => this.#effects(unit)).find(effect => effect.ref === match[1]) ?? null
    }

    // Requests still waiting for their bar or under way. They outlive a backend restart (2026-11-22: the board keeps the
    // plan, and the backend that comes back is told which are still coming, so it doesn't plan them again).
    waiting(): string[] {return [...this.#labels.keys()]}

    // A ref by a track's name that isn't there yet: the part the same plan stages for this bar, made as the bar comes
    // (2026-12-03, session 10f89262: a new pad's fade by name was refused on arrival, before its track was made). Waits
    // for it until two bars past its landing.
    async #madeBy(request: Apply, ref: string): Promise<Param | null> {
        const {engine} = this.#project
        if (/^(t\d+|master)(\.|$)/.test(ref) || request.when.at !== "bar" || !engine.isPlaying.getValue()) {return null}
        const landing = this.#landing(request)
        if ("error" in landing) {return null}
        this.#status(request, {state: "scheduled", landsAt: `${this.#pos(landing.at)} (once ${ref} is made)`})
        let last = engine.position.getValue()
        const limit = (landing.after ?? Math.max(0, landing.at - last)) + 2 * this.#bar()
        let played = 0
        while (engine.isPlaying.getValue() && played < limit && !this.#cancelled.has(request.id)) {
            await this.#clock.tick()
            const found = this.#param(ref)
            if (found !== null) {return found}
            const position = engine.position.getValue()
            played += this.#advance(last, position)
            last = position
        }
        return null
    }

    // Reports scheduled and waits for the landing; false (after reporting failed) if it can't land.
    // lane: the request writes an automation lane (a loop-off jam), which must be written ahead of the playhead to play.
    // It wakes a lead and a sixteenth early and keeps where it lands (#writeFrom), so its region starts on the bar line
    // itself, not on the first sixteenth writable after it (2026-12-04, review: lanes started a sixteenth late).
    async #land(request: Apply, lane = false): Promise<boolean> {
        const {engine} = this.#project
        // Taken back by an agent before it landed (BackendToPage "cancel"): dropped, and said so.
        const cancelled = (): boolean => {
            if (!this.#cancelled.delete(request.id)) {return false}
            this.#status(request, {state: "dropped", reason: "cancelled", detail: "cancelled before it landed"})
            return true
        }
        if (cancelled()) {return false}
        // A set or ramp still waiting when one sent after it on the same control lands is dropped (2026-12-04, session
        // bbb6b0ee: a pad's top cut to 2000 Hz planned for "bar 67", 67 bars of playing away, landed after the producer
        // had approved the 438 Hz a later fix gave it, and undid it). A plan's steps, sent in their order, all land.
        const mine = this.#order.get(request.id) ?? 0
        const superseded = (): boolean => {
            if (request.plan.op !== "set" && request.plan.op !== "ramp") {return false}
            // By the control, however it's named: "Pad.mix.volume" and t5.mix.volume are the same once t5 is the Pad.
            if ((this.#landedAt.get(this.#named(request.plan.ref)) ?? 0) <= mine) {return false}
            this.#status(request, {state: "dropped", reason: "cancelled", detail: "a later change of this control landed first"})
            return true
        }
        // In compose nothing waits for a bar (2026-12-03, the producer: "in compose mode changes should happen as soon as
        // possible. they should not be scheduled").
        if (!engine.isPlaying.getValue() || request.when.at === "asap" || this.#composing()) {
            this.#status(request, {state: "scheduled", landsAt: this.#pos()})
            return true
        }
        const landing = this.#landing(request)
        if ("error" in landing) {
            this.#status(request, {state: "failed", reason: landing.error, detail: landing.detail})
            return false
        }
        const bars = landing.after === undefined ? 0 : Math.round(landing.after / this.#bar())
        this.#status(request, {state: "scheduled",
            landsAt: `${this.#pos(landing.at)}${bars > 0 ? ` (after ${bars} bars of playing)` : ""}`})
        const early = lane ? PPQN.secondsToPulses(LeadMs / 1000, engine.bpm.getValue()) + PPQN.SemiQuaver : 0
        let last = engine.position.getValue()
        if (landing.after !== undefined) {
            // Played time, counting each pass of the loop.
            let played = 0
            while (engine.isPlaying.getValue() && played < landing.after - early) {
                await this.#clock.tick()
                if (cancelled() || superseded()) {return false}
                const position = engine.position.getValue()
                played += this.#advance(last, position)
                last = position
            }
            if (lane) {this.#landsOn.set(request.id, engine.position.getValue() + Math.max(0, landing.after - played))}
            return true
        }
        // Armed once the playhead is before the landing, or has jumped back (the loop wrapped): in a loop, a landing
        // already passed waits for the next pass, and one on the loop's start lands as the loop wraps.
        let armed = last < landing.at
        while (engine.isPlaying.getValue()) {
            if (cancelled() || superseded()) {return false}
            const position = engine.position.getValue()
            if (position < landing.at || position < last) {armed = true}
            if (armed && position >= landing.at - early) {break}
            last = position
            await this.#clock.tick()
        }
        if (lane) {this.#landsOn.set(request.id, landing.at)}
        return true
    }

    // Where a lane write starts: where its request landed (#land), unless that can no longer be written.
    #writeFrom(request: Apply): ppqn {
        const landed = this.#landsOn.get(request.id)
        this.#landsOn.delete(request.id)
        return Math.max(this.#nextWritable(), landed ?? 0)
    }

    // The first sixteenth at least LeadMs ahead of the playhead: the earliest a lane point can be written and still play.
    #nextWritable(): ppqn {
        const {engine} = this.#project
        const lead = PPQN.secondsToPulses(LeadMs / 1000, engine.bpm.getValue())
        return Math.ceil((engine.position.getValue() + lead) / PPQN.SemiQuaver) * PPQN.SemiQuaver
    }

    // The next beat or bar at least LeadMs ahead of the playhead, or a given bar; asap is now (nothing waits for it).
    // A bar with an anchor (from: a plan's steps, decided 2026-11-24) counts bars of playing after the anchor: 1 is the
    // first bar line after it, 2 the next, through every pass of the loop. So a plan's steps land in their order however
    // the loop changes meanwhile (a 4-bar loop widened to 16 mid-plan landed a tempo plan's first steps last, and the
    // tempo went back up). One whose time has gone by lands on the next bar line. Without an anchor, a bar is the
    // timeline's: in a loop, a bar inside it lands the next time the playhead reaches it, a bar past its end counts
    // played bars from the playhead, as if the loop were unrolled; a bar before the loop is refused.
    #landing(request: Apply): Landing {
        const {engine, timelineBox: {loopArea}} = this.#project
        const position = engine.position.getValue()
        const earliest = position + PPQN.secondsToPulses(LeadMs / 1000, engine.bpm.getValue())
        const looping = loopArea.enabled.getValue()
        const [loopFrom, loopTo] = [loopArea.from.getValue(), loopArea.to.getValue()]
        const {when} = request
        if (when.at === "bar" && when.from !== undefined) {
            const bar = this.#bar()
            const offset = (Math.floor(when.from.position / bar) + Math.max(1, when.bar)) * bar - when.from.position
            const due = offset - (this.#played - when.from.played)
            const after = due >= 0 ? due : ((due % bar) + bar) % bar
            const target = position + after
            return {at: looping && loopTo > loopFrom && target >= loopTo ? loopFrom + (target - loopFrom) % (loopTo - loopFrom) : target, after}
        }
        if (when.at === "bar") {
            const at = (when.bar - 1) * this.#bar()
            if (looping && at < loopFrom) {
                return {error: "not_allowed", detail: `bar ${when.bar} is before the loop (${this.#pos(loopFrom)} to ${this.#pos(loopTo)})`}
            }
            if (looping && loopTo > loopFrom && at >= loopTo) {
                const after = at - (position >= loopFrom && position < loopTo ? position : loopFrom)
                const bar = this.#bar()
                return {at: loopFrom + (at - loopFrom) % (loopTo - loopFrom), after: after >= 0 ? after : ((after % bar) + bar) % bar}
            }
            if (!looping && at < earliest) {return {error: "too_late", detail: `bar ${when.bar} has passed`}}
            return {at}
        }
        if (when.at === "asap") {return {at: position}}
        const unit = when.unit === "bar" ? this.#bar() : PPQN.Quarter
        const at = Math.ceil(earliest / unit) * unit
        return {at: looping && at >= loopTo ? loopFrom : at}
    }

    #status(request: Apply, status: Omit<Status, "request" | "t" | "pos">): void {
        const full: Status = {request: request.id, t: Date.now(), pos: this.#pos(), ...status}
        const order = this.#order.get(request.id)
        if ((status.state === "running" || status.state === "applied") && (request.plan.op === "set" || request.plan.op === "ramp") && order !== undefined) {
            const control = this.#named(request.plan.ref)
            this.#landedAt.set(control, Math.max(order, this.#landedAt.get(control) ?? 0))
        }
        if (status.state === "applied" || status.state === "dropped" || status.state === "failed") {
            this.#order.delete(request.id)
            this.#cancelled.delete(request.id)   // a cancel that came too late for it is done with too
            this.#landsOn.delete(request.id)
        }
        this.#connection.send({type: "status", status: full})
        if (status.state === "applied") {this.#parkAfter(request, status)}
        const label = this.#labels.get(request.id) ?? this.#label(request)
        if (status.state === "applied" || status.state === "dropped" || status.state === "failed") {
            this.#labels.delete(request.id)
        } else {
            this.#labels.set(request.id, label)
        }
        this.#activity.forEach(listener => listener({request, label, status: full}))
    }

    // A fade out that parks its track (RampPlan.park): once the ramp has landed at its value, and no later change of the
    // level took over, the page mutes the track as a request of its own (id "<ramp>/park"; the backend ignores statuses
    // of requests it didn't send). Here, not in the backend, so a backend restart mid-fade can't leave it unparked.
    #parkAfter(request: Apply, status: Omit<Status, "request" | "t" | "pos">): void {
        const {plan} = request
        if (plan.op !== "ramp" || plan.park !== true || !/\.mix\.volume$/.test(plan.ref)) {return}
        const reached = status.result?.to !== undefined && Math.abs(status.result.to - plan.to) <= 0.5
        if (!reached || /handed over|takes over/.test(status.detail ?? "")) {return}
        const ref = plan.ref.replace(/\.mix\.volume$/, ".mix.mute")
        queueMicrotask(() => this.apply({...request, id: `${request.id}/park`, plan: {op: "set", ref, to: 1}, when: {at: "asap"}}))
    }

    // ---------- observing changes ----------

    #observe(update: Update): void {
        this.#revision++
        if (this.#touched !== null) {
            this.#updates++
            const key = update instanceof PrimitiveUpdate ? update.address.toString() : null
            if (update instanceof PrimitiveUpdate && key !== null && !this.#touched.has(key)) {
                this.#touched.set(key, {address: update.address, previous: update.oldValue})
            }
        }
        if (!(update instanceof PrimitiveUpdate)) {
            this.#params = null
            // A track deleted (2026-12-05, session 726bad37: the producer deleted two parts by hand and the Team Lead,
            // never told, said it would leave their mutes): its mute, 0 → 1, by whoever deleted it, labelled so.
            if (update instanceof DeleteUpdate && update.name === AudioUnitBox.ClassName && !this.#auditionEnding) {
                const key = UUID.toString(update.uuid), ref = this.#refs.get(key)
                if (ref !== undefined) {this.#value(`${ref}.deleted`, `${this.#unitLabels.get(key) ?? ref} › Deleted`, 0, 1)}
            }
            return
        }
        // The tempo, a field and not a parameter (2026-12-05, session 726bad37: the producer's 80 → 63 BPM reached no
        // one, and the Team Lead said it hadn't set it): reported as "tempo".
        if (update.address.equals(this.#project.timelineBox.bpm.address)) {
            this.#value("tempo", "Tempo", numeric(update.oldValue), numeric(update.newValue))
            return
        }
        const param = this.#allParams().find(param => param.parameter.address.equals(update.address))
        if (param === undefined) {
            // An effect switched on or off (a bypass toggle on a card, or an agent parking it): reported as its
            // "enabled", 0 or 1, so the team sees the producer's hand on it.
            const effect = this.#units().flatMap(unit => this.#effects(unit)).find(effect => effect.adapter.enabledField.address.equals(update.address))
            if (effect === undefined || this.#parking) {return}
            this.#seq++
            const actor: Actor = this.#applying?.actor ?? "user"
            this.#connection.send({type: "change", event: {
                seq: this.#seq, t: Date.now(), pos: this.#pos(), playing: this.#project.engine.isPlaying.getValue(),
                actor, via: actor === "user" ? "gesture" : "edit", request: this.#applying?.request,
                changes: [{kind: "value", ref: `${effect.ref}.enabled`, label: `${effect.label} on`, from: update.oldValue ? 1 : 0, to: update.newValue ? 1 : 0}]
            }})
            return
        }
        this.#value(param.ref, param.label, numeric(update.oldValue), numeric(update.newValue))
    }

    // A value changed, by the producer's hand or an agent's edit: a drag's steps folded into one change.
    #value(ref: string, label: string, from: number, to: number): void {
        this.#seq++
        const actor: Actor = this.#applying?.actor ?? "user"
        if (actor === "user") {this.#lastTouched.set(ref, this.#seq)}
        const pending = this.#pending.get(ref)
        if (pending !== undefined && pending.actor === actor) {
            clearTimeout(pending.timer)
            pending.change.to = to
            pending.timer = setTimeout(() => this.#flush(ref), GestureFoldMs)
            return
        }
        if (pending !== undefined) {this.#flush(ref)}
        this.#pending.set(ref, {
            change: {kind: "value", ref, label, from, to},
            actor, request: this.#applying?.request,
            timer: setTimeout(() => this.#flush(ref), GestureFoldMs)
        })
    }

    #flush(ref: string): void {
        const pending = this.#pending.get(ref)
        if (pending === undefined) {return}
        clearTimeout(pending.timer)
        this.#pending.delete(ref)
        this.#connection.send({type: "change", event: {
            seq: this.#seq, t: Date.now(), pos: this.#pos(), playing: this.#project.engine.isPlaying.getValue(),
            actor: pending.actor, via: pending.actor === "user" ? "gesture" : "edit", request: pending.request,
            changes: [pending.change]
        }})
    }

    // ---------- refs ----------

    #units(): ReadonlyArray<AudioUnitBoxAdapter> {return this.#project.rootBoxAdapter.audioUnits.adapters()}

    #trackRef(unit: AudioUnitBoxAdapter): string {
        if (unit.isOutput) {return "master"}
        const key = unit.address.toString()
        this.#unitLabels.set(key, unit.label)
        let ref = this.#refs.get(key)
        if (ref === undefined) {
            ref = `t${this.#nextTrack++}`
            this.#refs.set(key, ref)
        }
        return ref
    }

    #trackLabel(unit: AudioUnitBoxAdapter): string {return unit.isOutput ? "Master" : unit.label}

    #effects(unit: AudioUnitBoxAdapter): Effect[] {
        const track = this.#trackRef(unit)
        return unit.audioEffects.mapOr(effects => effects.adapters(), []).map(adapter => {
            const key = adapter.address.toString()
            let ref = this.#effectRefs.get(key)
            if (ref === undefined) {
                const next = this.#nextEffect.get(track) ?? 1
                this.#nextEffect.set(track, next + 1)
                ref = `${track}.fx${next}`
                this.#effectRefs.set(key, ref)
            }
            return {ref, label: `${this.#trackLabel(unit)} › ${adapter.labelField.getValue()}`, adapter}
        })
    }

    // Parking (2026-11-27, the producer: why do parked tracks still play their chains?): openDAW's mute is a gain at the
    // end of the strip, so a muted part's instrument and effects run on (park-bench, 16 synth+reverb tracks: 0.58 ms a
    // block playing, 0.55 muted, 0.21 muted with them switched off). Every path parks by muting (a style change, a
    // worker's replaces, the mute tool, the producer's own switch), so it's done here, once for all: a track muted for
    // ParkAfterMs has its instrument and the effects that were on switched off, and when it's unmuted, by anyone, they're
    // switched back on: at once for a set or the producer's hand (before an unmute lands), else as soon as it's seen.
    // Written outside the undo history and not reported as a change: housekeeping, not anyone's edit.
    #watchParking(): void {
        const timer = setInterval(() => {
            const now = Date.now()
            for (const unit of this.#units()) {
                if (unit.isOutput) {continue}
                const key = unit.address.toString()
                // Parked before this page opened it (a project saved with parts parked: 2026-12-07, session 4a4d7aa2, the
                // producer's demo_bach with its bass, drums and pad parked to bring in; unmuted, the drums stayed silent,
                // their instrument off): muted with its instrument off is parked, its effects that are off with it.
                if (!this.#seen.has(key)) {
                    this.#seen.add(key)
                    if (this.#now(unit.namedParameter.mute) !== 0 && !this.#parked.has(key) && unit.inputAdapter.mapOr(input => !input.enabledField.getValue(), false)) {
                        this.#parked.set(key, {instrument: true, effects: this.#effects(unit).filter(effect => !effect.adapter.enabledField.getValue())
                            .map(effect => effect.adapter.enabledField.address)})
                    }
                }
                if (this.#now(unit.namedParameter.mute) !== 0) {
                    const since = this.#mutedSince.get(key) ?? now
                    this.#mutedSince.set(key, since)
                    const waking = (this.#waking.get(key) ?? 0) > now
                    if (!this.#parked.has(key) && !waking && now - since >= ParkAfterMs) {this.#park(unit)}
                } else {
                    this.#mutedSince.delete(key)
                    this.#waking.delete(key)
                    if (this.#parked.has(key)) {this.#unpark(unit)}
                }
            }
        }, 250)
        this.#terminator.own({terminate: () => clearInterval(timer)})
    }

    #park(unit: AudioUnitBoxAdapter): void {
        const instrument = unit.inputAdapter.mapOr(input => input.enabledField.getValue(), false)
        const effects = this.#effects(unit).filter(effect => effect.adapter.enabledField.getValue()).map(effect => effect.adapter.enabledField.address)
        if (!this.#quietly(() => {
            if (instrument) {unit.inputAdapter.ifSome(input => input.enabledField.setValue(false))}
            this.#effects(unit).forEach(effect => {if (effects.some(address => address.equals(effect.adapter.enabledField.address))) {effect.adapter.enabledField.setValue(false)}})
        })) {return}
        // Its instrument on again when it's unmuted, even one off already (switched off by hand, or saved parked): a part
        // is unmuted to be heard (2026-12-07, session 4a4d7aa2: the producer's parked drums stayed silent unmuted).
        this.#parked.set(unit.address.toString(), {instrument: unit.inputAdapter.nonEmpty(), effects})
    }

    // Only what parking switched off: an effect the producer bypassed stays bypassed.
    #unpark(unit: AudioUnitBoxAdapter): void {
        const key = unit.address.toString(), parked = this.#parked.get(key)
        if (parked === undefined) {return}
        if (!this.#quietly(() => {
            if (parked.instrument) {unit.inputAdapter.ifSome(input => input.enabledField.setValue(true))}
            this.#effects(unit).forEach(effect => {if (parked.effects.some(address => address.equals(effect.adapter.enabledField.address))) {effect.adapter.enabledField.setValue(true)}})
        })) {return}
        this.#parked.delete(key)
        this.#mutedSince.delete(key)
    }

    // An unmute on its way (a set landing bars from now): switched on now and kept on until it lands (a minute at most).
    #unparkTrack(muteRef: string): void {
        const track = muteRef.replace(/\.mix\.mute$/, "")
        const unit = this.#units().find(candidate => this.#trackRef(candidate) === track)
        if (unit === undefined) {return}
        this.#waking.set(unit.address.toString(), Date.now() + 60000)
        this.#unpark(unit)
    }

    // A write to the project outside its undo history (parking): false when another edit is open, to try again later.
    #quietly(write: () => void): boolean {
        const {boxGraph} = this.#project
        if (boxGraph.inTransaction()) {return false}
        this.#parking = true
        boxGraph.beginTransaction()
        try {
            write()
        } finally {
            // Ended whatever happened: a throw in write() left the box graph mid-transaction for good.
            boxGraph.endTransaction()
            this.#parking = false
        }
        return true
    }

    // A track's MIDI effects (t1.mfx1, by their place in the chain), each with the boxes its parameters are in: its own,
    // and a Zeitgeist's groove ("groove/"), which it points to.
    #midiEffects(unit: AudioUnitBoxAdapter): Array<{ ref: string, label: string, adapter: DeviceBoxAdapter, boxes: Array<[string, Box]> }> {
        const track = this.#trackRef(unit)
        return unit.midiEffects.mapOr(effects => effects.adapters(), []).map((adapter, index) => {
            const groove = (adapter.box as unknown as { groove?: { targetVertex: { nonEmpty(): boolean, unwrap(): { box: Box } } } }).groove
            const boxes: Array<[string, Box]> = [["", adapter.box]]
            if (groove?.targetVertex?.nonEmpty()) {boxes.push(["groove/", groove.targetVertex.unwrap().box])}
            return {ref: `${track}.mfx${index + 1}`, label: `${this.#trackLabel(unit)} › ${adapter.labelField.getValue()}`, adapter, boxes}
        })
    }

    // Every parameter agents can write: each channel's mix controls and every audio effect's automatable parameters,
    // by their path in the box (as the catalog lists them).
    #allParams(): ReadonlyArray<Param> {
        if (this.#params !== null) {return this.#params}
        const {parameterFieldAdapters} = this.#project
        this.#params = this.#units().flatMap(unit => {
            const ref = this.#trackRef(unit)
            const label = this.#trackLabel(unit)
            const {volume, panning, mute, solo} = unit.namedParameter
            const mix: Param[] = [["volume", volume], ["pan", panning], ["mute", mute], ["solo", solo]]
                .map(([name, parameter]) => ({ref: `${ref}.mix.${name}`, label: `${label} › ${(parameter as AutomatableParameterFieldAdapter).name}`,
                    parameter: parameter as AutomatableParameterFieldAdapter}))
            const effects = this.#effects(unit).flatMap(effect => {
                const box = effect.adapter.box
                return primitives(box.fields()).flatMap(field => parameterFieldAdapters.opt(field.address).match({
                    none: () => [],
                    some: parameter => [{
                        ref: `${effect.ref}.${box.mapFields(field => field.fieldName, ...field.address.fieldKeys).join("/")}`,
                        label: `${effect.label} › ${parameter.name}`, parameter
                    }]
                }))
            })
            // A MIDI effect's too, and a Zeitgeist's groove's, which lives in a box of its own (2026-11-27, the producer:
            // swing is just a change of Zeitgeist's groove, so the swing dial is bound to it: t1.mfx1.groove/amount).
            const midi = this.#midiEffects(unit).flatMap(effect => effect.boxes.flatMap(([prefix, box]) =>
                primitives(box.fields()).flatMap(field => parameterFieldAdapters.opt(field.address).match({
                    none: () => [],
                    some: parameter => [{
                        ref: `${effect.ref}.${prefix}${box.mapFields(field => field.fieldName, ...field.address.fieldKeys).join("/")}`,
                        label: `${effect.label} › ${prefix}${parameter.name}`, parameter
                    }]
                }))))
            // The instrument's own (t2.in.cutoff, 2026-11-27: the lofi template's bass glides a Cubed's filter there).
            const instrument = unit.inputAdapter.mapOr(input => primitives(input.box.fields()).flatMap(field => parameterFieldAdapters.opt(field.address).match({
                none: () => [],
                some: parameter => [{
                    ref: `${ref}.in.${input.box.mapFields(field => field.fieldName, ...field.address.fieldKeys).join("/")}`,
                    label: `${label} › ${parameter.name}`, parameter
                }]
            })), [] as Param[])
            // A kit's pads, by their note (t2.pad42.volume: the closed hat's own level; 2026-12-06, the producer's "lower the
            // hihats" turned the whole kit down).
            const pads = unit.inputAdapter.mapOr(input => input instanceof PlayfieldDeviceBoxAdapter
                ? input.samples.adapters().flatMap(pad => (["volume", "panning", "mute"] as const).map(name => ({
                    ref: `${ref}.pad${pad.indexField.getValue()}.${name === "panning" ? "pan" : name}`,
                    label: `${label} › ${pad.fileLabel} › ${pad.namedParameter[name].name}`,
                    parameter: pad.namedParameter[name] as AutomatableParameterFieldAdapter
                }))) : [], [] as Param[])
            // Sends by their return bus's name (t2.send.Reverb.gain): a send a plan makes has that ref before it's made.
            const sends = unit.auxSends.adapters().flatMap(send => {
                const bus = this.#sendBus(send)
                return bus === "" ? [] : ([["gain", send.sendGain], ["pan", send.sendPan]] as const).map(([name, parameter]) => {
                    // A send isn't a device, so openDAW finds no lanes for its parameters until an editor registers
                    // them; its own track's are where openDAW's UI puts them (2026-12-05, session d4535772: a dub mix's
                    // echo swells refused, "can't have an automation lane"). Registering is a map entry: idempotent.
                    if (parameter.optTracks().isEmpty()) {parameter.registerTracks(unit.tracks)}
                    return {ref: `${ref}.send.${bus}.${name}`, label: `${label} › Send to ${bus} › ${parameter.name}`, parameter: parameter as AutomatableParameterFieldAdapter}
                })
            })
            return [...mix, ...effects, ...midi, ...instrument, ...pads, ...sends]
        })
        return this.#params
    }

    #param(ref: string): Param | null {
        const named = this.#named(ref)
        return this.#allParams().find(param => param.ref === named) ?? null
    }

    // A ref that starts with a track's name ("Chord Bed.mix.volume") as one with its ref (t3.mix.volume): a step staged
    // for a track the same plan creates has no ref yet when it's planned (2026-11-24: a new part's fade-in failed and
    // it stayed at -60 dB). The longest matching name wins; a ref that's already a ref is left alone.
    #named(ref: string): string {
        const unit = this.#units().filter(unit => ref === unit.label || ref.startsWith(`${unit.label}.`))
            .sort((a, b) => b.label.length - a.label.length)[0]
        return unit === undefined || /^(t\d+|master)(\.|$)/.test(ref) ? ref : `${this.#trackRef(unit)}${ref.slice(unit.label.length)}`
    }

    #bar(): ppqn {
        const [nominator, denominator] = this.#signature()
        return PPQN.fromSignature(nominator, denominator)
    }

    #signature(): [number, number] {
        const {signature} = this.#project.timelineBox
        return [signature.nominator.getValue(), signature.denominator.getValue()]
    }

    #pos(position: ppqn = this.#project.engine.position.getValue()): string {
        const [nominator, denominator] = this.#signature()
        return PPQN.toString(position, nominator, denominator).replace(/:0$/, "")
    }
}
