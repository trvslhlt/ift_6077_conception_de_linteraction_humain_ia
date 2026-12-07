import type {Activity} from "./ledger.ts"
import {padsOf} from "./analysis.ts"
import type Anthropic from "@anthropic-ai/sdk"
import {type Actor, type Decided, type Device, type ParamState, type Plan, type Snapshot, type Status, target, type When} from "../../shared/protocol.ts"
import type {Catalog} from "./catalog.ts"
import type {EditContext} from "./context.ts"

// The fixed operations (FEATURES.md, "The team"): each class holds one area's tools (the mix engineer's levels and sends,
// the arranger's mutes, the effect designer's devices), and turns a tool call into a step: a plan with a landing, carried
// out through the Coordinator with claims (performStep). They make no model calls of their own: a worker (utility.ts)
// borrows their tools, and code (the fast path, restyle, the style mix) calls performStep directly. Whatever they don't
// cover, a worker does with a script (STRATEGY.md, "Keep the open path").

// What the team won't do, decided for now; everything else openDAW supports is fair game, tempo, transport and
// settings included (nothing is the producer's by default, decided 2026-11-07).
export const Limits = "use only openDAW's built-in devices that the catalog allows (nothing installed or loaded from outside: no plugins, no scriptable or neural devices, no external MIDI)."

// What a worker works on: the producer's message (or the direction's), and the Team Lead's piece of it (null: the whole).
export type Task = { message: string, piece: string | null }
export type Member = {
    readonly agent: Actor, readonly role: string, readonly name: string
    readonly area: string                           // what the role covers
    readonly can: string                            // its fast operations: what it does quickly and cheaply
    may(plan: Plan): boolean
}

// says: what it did, for the reply ("Keys muted"). then: steps on the effect an add_effect made, once it's on (its
// parameters have no refs before), from the effect and a fresh snapshot.
// board: the board's step it carries out (board.ts), linked to its request.
// activity: the direction (and piece) it belongs to, for the ledger (ledger.ts).
export type Step = { plan: Plan, when: When, says: string, then?: (added: Device, now: Snapshot, anchored: boolean) => Step[], board?: string,
    activity?: Activity, decided?: Decided }

const MinDb = -60, MaxDb = 6
const db = (value: number): string => value <= MinDb ? "-inf dB" : `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`
const barOf = (pos: string): number => Number(pos.split(".")[0])

// Planning takes seconds (a bar or two), so a plan whose first bar has passed by the time it's carried out slides later
// as a whole, keeping its spacing ("mute at the next bar, back two bars later"). Not in a loop, where a passed bar
// comes round again. Returns the bars it slid by.
const slide = (steps: Step[], now: Snapshot): number => {
    if (now.playback.loop.on || !now.playback.playing || now.playback.mode === "compose") {return 0}
    // Anchored bars count bars of playing from the message (the page lands a late one on the next bar line).
    const bars = steps.flatMap(step => step.when.at === "bar" && step.when.from === undefined ? [step.when.bar] : [])
    if (bars.length === 0) {return 0}
    // In the bar's last beat the next downbeat is too close to land on (the adapter keeps a lead), so aim one later.
    const beat = Number(now.playback.pos.split(".")[1] ?? 1)
    const first = now.playback.bar + (beat >= now.timeline.signature[0] ? 2 : 1)
    const by = first - Math.min(...bars)
    if (by <= 0) {return 0}
    steps.forEach(step => {if (step.when.at === "bar" && step.when.from === undefined) {step.when = {at: "bar", bar: step.when.bar + by}}})
    return by
}

// One step on its own, for a member that reports back to its model rather than the chat (the utility): claim, slide if
// late, request, release. Returns what happened, as the reply would say it; onStatus sees the step's progress.
export const performStep = async (context: EditContext, agent: Actor, step: Step, reason: string,
                                  onStatus: (status: Status) => void = () => {}): Promise<string> => {
    // Only its timing: a snapshot without the tracks, cheap for the page however big the project (a style change sends
    // dozens of steps; 2026-12-07, session 5fa272c1: a whole snapshot each blocked the page for seconds as the parts landed).
    const now = await context.snapshot("playback")
    const slid = now === null ? 0 : slide([step], now)
    const claimed = context.claim(agent, [target(step.plan)], reason)
    if (!claimed.ok) {return `${step.says}: not done, ${claimed.holder.replace("agent:", "")} is working on it`}
    try {
        let landsAt = ""
        const status = await context.request(agent, step.plan, step.when, now?.at.seq ?? 0, reason,
            update => {
                landsAt = update.landsAt ?? landsAt
                onStatus(update)
            }, step.board, step.activity, step.decided)
        return [`${describe(step, status, landsAt)}${slid > 0 ? ` (${slid} bar${slid > 1 ? "s" : ""} later than planned)` : ""}`,
            ...await followUp(context, agent, step, status, reason)].join("; ")
    } finally {
        context.release(agent, [target(step.plan)])
    }
}

// A step's follow-ups (ramps on the effect it just added), each carried out on its own once the step has applied.
const followUp = async (context: EditContext, agent: Actor, step: Step, status: Status, reason: string): Promise<string[]> => {
    const added = status.result?.device
    if (status.state !== "applied" || step.then === undefined || added === undefined) {return []}
    const now = await context.snapshot()
    if (now === null) {return []}
    // A ramp's bar counts like the step that added the effect: from its anchor (bars of playing), else the timeline.
    const from = step.when.at === "bar" ? step.when.from : undefined
    return Promise.all(step.then(added, now, from !== undefined).map(next => performStep(context, agent,
        {...(from !== undefined && next.when.at === "bar" ? {...next, when: {...next.when, from}} : next), activity: step.activity}, reason)))
}

const describe = (step: Step, status: Status, landsAt: string): string => {
    if (status.state === "applied") {return `${step.says}${landsAt ? ` from ${landsAt}` : ""}`}
    if (status.state === "dropped") {return status.reason === "cancelled" ? `${step.says}: cancelled` : `${step.says}: not done, you're holding it`}
    return `${step.says}: not done (${status.detail ?? status.reason ?? status.state})`
}

// Whether a step's result (performStep's, describing its status) says it didn't land: refused, failed or held.
export const notDone = (result: string): boolean => /not done/.test(result)

// ---------- the operations' tools ----------

const tool = (name: string, description: string, properties: Record<string, unknown>): Anthropic.Tool => ({
    name, description, strict: true,
    input_schema: {type: "object", properties, required: Object.keys(properties), additionalProperties: false}
})
const AtBar = {type: "integer", description: "Bars of playing after the producer's message it lands on (1: the next bar line, 2: the one after), whatever the loop; 0 for the next bar"}
const OverBeats = {type: "integer", enum: [0, 1, 2, 4, 8, 16, 32], description: "How long the change takes; 0 is instant"}
const whenFor = (bar: number): When => bar > 0 ? {at: "bar", bar} : {at: "next", unit: "bar"}
const loopBars = (snapshot: Snapshot) => {
    const {loop} = snapshot.playback
    return {on: loop.on, from_bar: barOf(loop.from), to_bar: barOf(loop.to) - 1}
}

// The project as members read it: the tracks, their mix and effects, where the playhead is.
export const projectFor = (snapshot: Snapshot, withParams: boolean) => ({
    tempo: snapshot.timeline.bpm, meter: snapshot.timeline.signature.join("/"),
    playback: {playing: snapshot.playback.playing, bar: snapshot.playback.bar, loop: loopBars(snapshot)},
    tracks: snapshot.tracks.map(track => ({
        ref: track.ref, name: track.name, instrument: track.instrument, ...(track.device?.sound !== undefined ? {sound: track.device.sound} : {}), bars: track.bars,
        volume_db: Number(track.mix.volume.toFixed(1)), pan: Number(track.mix.pan.toFixed(2)), muted: track.mix.mute,
        // A kit's drums, each with its own level, pan and mute (tN.padNOTE.volume): "the hats down" is theirs, not the kit's.
        ...(padsOf(track) !== null ? {drums: padsOf(track)!.map(pad => ({ref: `${track.ref}.pad${pad.note}`, name: pad.name,
            ...(pad.volume !== undefined ? {volume_db: Number(pad.volume.toFixed(1))} : {}), ...(pad.mute === true ? {muted: true} : {})}))} : {}),
        ...(track.kind === "bus" ? {return_bus: true} : {}), ...(track.sends !== undefined && track.sends.length > 0 ? {sends: track.sends.map(send => ({...send, ref: `${track.ref}.send.${send.bus}.gain`}))} : {}),
        effects: track.effects.map(effect => ({ref: effect.ref, device: effect.key, name: effect.name,
            ...(withParams ? {params: effect.params?.map(param => ({ref: param.ref, name: param.name, value: param.value,
                    shows: param.display, range: [param.min, param.max], ...(param.stepped ? {stepped: true} : {})}))} : {})}))
    })),
    master: {volume_db: Number(snapshot.master.volume.toFixed(1)),
        effects: snapshot.master.effects.map(effect => ({ref: effect.ref, device: effect.key, name: effect.name}))}
})

export abstract class LlmMember implements Member {
    abstract readonly agent: Actor
    abstract readonly role: string
    abstract readonly name: string
    abstract readonly area: string
    abstract readonly can: string

    abstract may(plan: Plan): boolean
    abstract tools(snapshot: Snapshot): Anthropic.Tool[]
    // A tool call → a step, or why it can't be one.
    abstract step(name: string, input: Record<string, unknown>, snapshot: Snapshot): Step | string
    context(_snapshot: Snapshot): object {return {}}
    // Answers a lookup tool (information, not an edit); null for the plan's own tools.
    lookup(_name: string, _input: Record<string, unknown>): string | null {return null}
    protected withParams = false
}

const trackName = (snapshot: Snapshot, ref: string): string =>
    ref === "master" ? "the master" : snapshot.tracks.find(track => track.ref === ref)?.name ?? ref

// ---------- the mix engineer ----------

// The return buses sends go to (2026-11-25, style mix profiles: a style's space is shared reverb and delay, every part
// sending into one): each made the first time a track sends to it, its effect fully wet; a send's level is how much of
// a track goes into that space.
export const Returns = {
    Reverb: {factory: "DattorroReverb", settings: [{param: "wet", value: 0}, {param: "dry", value: -96}, {param: "preDelay", value: 20},
        {param: "decay", value: 0.75}, {param: "damping", value: 0.3}]},
    Delay: {factory: "Delay", settings: [{param: "wet", value: 0}, {param: "dry", value: -96}, {param: "delayMusical", value: 13},
        {param: "feedback", value: 0.35}, {param: "filter", value: -0.3}]}
} as const
export type Return = keyof typeof Returns
const SendFloorDb = -60

export class MixEngineer extends LlmMember {
    readonly agent: Actor = "agent:mix_engineer"
    readonly role = "mix_engineer"
    readonly name = "Mix engineer"
    readonly area = "balance between parts: levels, panning, EQ, compression, sidechain"
    readonly can = "set or ramp each track's and the master's volume, each track's pan, and its sends to the shared reverb and delay"

    may(plan: Plan): boolean {
        return plan.op === "send" || ((plan.op === "ramp" || plan.op === "set") && /\.(mix\.(volume|pan)|send\.[^.]+\.(gain|pan))$/.test(plan.ref))
    }

    tools(snapshot: Snapshot): Anthropic.Tool[] {
        const tracks = ["master", ...snapshot.tracks.map(track => track.ref)]
        return [
            tool("volume", "Set or ramp a track's (or the master's) volume.", {
                track: {type: "string", enum: tracks}, to_db: {type: "number", description: `-60 to +6 dB`},
                over_beats: OverBeats, at_bar: AtBar}),
            tool("pan", "Set or ramp a track's pan position.", {
                track: {type: "string", enum: snapshot.tracks.map(track => track.ref)},
                to: {type: "number", description: "-1 hard left, 0 centre, +1 hard right"}, over_beats: OverBeats, at_bar: AtBar}),
            tool("send", "Send a track into the shared reverb or delay (return buses every part can send to, made the first time), or change how much it sends: the send glides to its level. A style's space: most parts in one reverb, a little of a lead or snare in the delay.", {
                track: {type: "string", enum: snapshot.tracks.filter(track => track.kind !== "bus").map(track => track.ref)},
                bus: {type: "string", enum: Object.keys(Returns)},
                to_db: {type: "number", description: `How much it sends: -60 (none) to 0 dB; -20 a touch, -12 clearly in the space, -6 drenched`},
                over_beats: OverBeats, at_bar: AtBar})
        ]
    }

    step(name: string, input: Record<string, unknown>, snapshot: Snapshot): Step | string {
        const track = String(input.track), beats = Number(input.over_beats), bar = Number(input.at_bar)
        if (name === "volume") {
            const to = Math.min(MaxDb, Math.max(MinDb, Number(input.to_db)))
            return {plan: {op: "ramp", ref: `${track}.mix.volume`, to, beats}, when: whenFor(bar),
                says: `${trackName(snapshot, track)} to ${db(to)}${beats > 0 ? ` over ${beats} beats` : ""}`}
        }
        if (name === "send") {
            const bus = String(input.bus) as Return
            if (!(bus in Returns)) {return `no return ${bus}`}
            const to = Math.min(0, Math.max(SendFloorDb, Number(input.to_db)))
            // Made (or found) on its bar, then its level glides there, over a beat at least (no jumps).
            const then = (added: Device): Step[] => {
                const gain = added.params?.find(param => param.ref === `${added.ref}.gain`)
                return gain === undefined ? [] : [{plan: {op: "ramp", ref: gain.ref, to, beats: Math.max(1, beats)}, when: {at: "next", unit: "beat"},
                    says: `${trackName(snapshot, track)}'s ${bus.toLowerCase()} send to ${db(to)}`}]
            }
            return {plan: {op: "send", track, bus, effect: {factory: Returns[bus].factory, settings: Returns[bus].settings.map(setting => ({...setting}))}},
                when: whenFor(bar), says: `${trackName(snapshot, track)} into the ${bus.toLowerCase()}`, then}
        }
        if (name === "pan") {
            const to = Math.min(1, Math.max(-1, Number(input.to)))
            return {plan: {op: "ramp", ref: `${track}.mix.pan`, to, beats}, when: whenFor(bar),
                says: `${trackName(snapshot, track)} panned to ${to === 0 ? "centre" : `${Math.round(Math.abs(to) * 100)}% ${to < 0 ? "left" : "right"}`}`}
        }
        return `unknown tool ${name}`
    }
}

// ---------- the arranger ----------

export class Arranger extends LlmMember {
    readonly agent: Actor = "agent:arranger"
    readonly role = "arranger"
    readonly name = "Arranger"
    readonly area = "song structure over time: sections, what plays when, length, builds and drops"
    readonly can = "mute and unmute tracks at chosen bars"

    may(plan: Plan): boolean {return plan.op === "set" && /^t\d+\.mix\.mute$/.test(plan.ref)}

    tools(snapshot: Snapshot): Anthropic.Tool[] {
        return [tool("mute", "Mute or unmute a track from a bar on. To drop a part for a while, mute it at one bar and unmute it at a later one.", {
            track: {type: "string", enum: snapshot.tracks.map(track => track.ref)}, muted: {type: "boolean"}, at_bar: AtBar})]
    }

    step(name: string, input: Record<string, unknown>, snapshot: Snapshot): Step | string {
        if (name !== "mute") {return `unknown tool ${name}`}
        const track = String(input.track), muted = input.muted === true
        return {plan: {op: "set", ref: `${track}.mix.mute`, to: muted ? 1 : 0}, when: whenFor(Number(input.at_bar)),
            says: `${trackName(snapshot, track)} ${muted ? "muted" : "back in"}`}
    }
}

// ---------- the effect designer ----------

// Audio effects the effect designer chooses from: allowed, describable, and a sound change on their own (no routing,
// containers, or effects that need a second signal or a voice).
const NotForEffectDesigner = new Set(["AudioSink", "AudioEffectComposite", "StereoComposite", "FrequencySplit", "Vocoder",
    "Autotune"])

export class EffectDesigner extends LlmMember {
    readonly agent: Actor = "agent:effect_designer"
    readonly role = "effect_designer"
    readonly name = "Effect designer"
    readonly area = "effects on a sound, and effect sounds such as risers, sweeps and impacts"
    readonly can = "add audio effects (reverb, delay, EQ, filter, distortion, bit crushing, compression, tremolo, stereo width) at the end of a track's or the master's chain with settings, remove them, and set or ramp parameters of effects already there"
    protected withParams = true
    readonly #catalog: Catalog

    constructor(catalog: Catalog) {
        super()
        this.#catalog = catalog
    }

    may(plan: Plan): boolean {
        return plan.op === "add_effect" || plan.op === "remove_effect"
            || ((plan.op === "ramp" || plan.op === "set" || plan.op === "modulate" || plan.op === "automate") && /\.(m?fx\d+|in)\./.test(plan.ref))
    }

    #choices() {
        return this.#catalog.devices().filter(device => device.kind === "audio effect" && device.allowed
            && !NotForEffectDesigner.has(device.key))
    }

    // What it can add and what each sounds like; parameters only for the effects it looks up (effect_params).
    context(_snapshot: Snapshot): object {
        return {effects_you_can_add: Object.fromEntries(this.#choices().map(device => {
            const notes = this.#catalog.summary(device.key)
            return [device.key, {name: device.name, brief: device.brief, sound: notes?.sound, words: notes?.words}]
        }))}
    }

    lookup(name: string, input: Record<string, unknown>): string | null {
        if (name !== "effect_params") {return null}
        const device = this.#catalog.device(String(input.effect))
        if (device === null) {return `No effect ${String(input.effect)}.`}
        return JSON.stringify(Object.fromEntries(device.parameters.map(param => [param.path,
            `${param.name}: ${param.range[0]} to ${param.range[1]} (shows ${param.min} to ${param.max}), default ${param.value}`])))
    }

    tools(snapshot: Snapshot): Anthropic.Tool[] {
        const tracks = ["master", ...snapshot.tracks.map(track => track.ref)]
        const effects = [...snapshot.tracks.flatMap(track => track.effects), ...snapshot.master.effects]
        const params = paramsOf(snapshot).map(({param}) => param.ref)
        const choices = this.#choices().map(device => device.key)
        const tools = [tool("effect_params", "Look up the parameters of an effect you're about to add: each one's path, range and default. Changes nothing. Look up only the effects you've chosen, before adding them with settings.", {
            effect: {type: "string", enum: choices}}),
            tool("add_effect", "Add an audio effect at the end of a track's chain, with its settings, from a bar on, then optionally ramp its parameters. Settings and ramps name parameter paths from effect_params, with values in their ranges; unset parameters keep their defaults.", {
            track: {type: "string", enum: tracks}, effect: {type: "string", enum: choices},
            settings: {type: "array", items: {type: "object", additionalProperties: false, required: ["param", "value"],
                properties: {param: {type: "string"}, value: {type: "number"}}}},
            at_bar: AtBar,
            then: {type: "array", description: "Changes to this effect's parameters once it's on (a filter closing over 16 bars); [] for none. A ramp whose at_bar is no later than the effect's starts as soon as the effect is on.",
                items: {type: "object", additionalProperties: false, required: ["param", "to", "over_beats", "at_bar"],
                    properties: {param: {type: "string"}, to: {type: "number"}, over_beats: OverBeats, at_bar: AtBar}}}})]
        if (params.length > 0) {
            tools.push(tool("set_param", "Set or ramp a parameter of an effect already on a track, a MIDI effect (t1.mfx1.groove/amount) or the instrument (t2.in.cutoff) (for an effect you're adding, use add_effect's then).", {
                param: {type: "string", enum: params}, to: {type: "number"}, over_beats: OverBeats, at_bar: AtBar}))
            tools.push(tool("modulate", "Make a parameter sweep between two values over and over, a cycle every few beats, for as long as the song or loop plays (a filter or crush that moves, a tremolo-like level, a parameter the producer was riding by hand): it's written into the parameter's automation, so it keeps going on its own, every pass of the loop. A ramp or set_param happens once; this repeats. It picks up from the value playing, so nothing jumps. Call it again to change the range or speed (it replaces the one there; the project shows a parameter's modulation), or with low equal to high to stop it, gliding to that value. Values in the parameter's units, like set_param.", {
                param: {type: "string", enum: params}, low: {type: "number"}, high: {type: "number"},
                cycle_beats: {type: "integer", enum: [1, 2, 4, 8, 16, 32], description: "Beats per cycle, low to high and back"},
                shape: {type: "string", enum: ["triangle", "sine"], description: "triangle: straight up and down; sine: easing at the ends"},
                at_bar: AtBar}))
        }
        tools.push(tool("automate", "Draw a parameter's automation (an effect's, the instrument's, or a track's or the master's volume, pan or mute: an intro without drums, a fade-out, a part dropping out for a few bars; refs like t1.mix.volume (dB), t1.mix.mute (1 muted), t2.fx1.crush, a send's level t3.send.Delay.gain (dB) for echo throws and swells) over bars of the song, point by point, written at once and kept: movement with a shape of your own (irregular, rhythmic, random-sounding, hand-like), where modulate is a regular wave and set_param one change. Bars are the song's timeline bars (bar 1 is the song's first), not bars of playing; with the loop on, draw over the loop's bars and it plays every pass. It replaces any automation on those bars, a modulation included. Each point: a value in the parameter's units at a beat counted from from_bar's downbeat (0; 4 is the next bar's in 4/4; fractions for off-beats), then held until the next point (glide false: a step) or gliding to it (glide true). Vary the spacing and the values for no obvious repeat.", {
                param: {type: "string", enum: automatableOf(snapshot).map(({param}) => param.ref)},
                from_bar: {type: "integer", description: "The song's bar the span starts on (1 is the first)"},
                to_bar: {type: "integer", description: "The bar after the span's last (from_bar 1, to_bar 33: bars 1 to 32)"},
                points: {type: "array", items: {type: "object", additionalProperties: false, required: ["beat", "value", "glide"],
                    properties: {beat: {type: "number"}, value: {type: "number"}, glide: {type: "boolean"}}}},
                at_bar: AtBar}))
        if (effects.length > 0) {
            tools.push(tool("remove_effect", "Remove an effect from a track, from a bar on.", {
                effect: {type: "string", enum: effects.map(effect => effect.ref ?? "")}, at_bar: AtBar}))
        }
        return tools
    }

    step(name: string, input: Record<string, unknown>, snapshot: Snapshot): Step | string {
        const bar = Number(input.at_bar)
        if (name === "add_effect") {
            const device = this.#catalog.device(String(input.effect))
            if (device === null) {return `no effect ${String(input.effect)}`}
            const settings = (input.settings as Array<{ param: string, value: number }>)
                .filter(setting => device.parameters.some(param => param.path === setting.param))
            const ramps = (input.then as Array<{ param: string, to: number, over_beats: number, at_bar: number }> | undefined ?? [])
                .filter(ramp => device.parameters.some(param => param.path === ramp.param))
            // Ramps keep their spacing from the effect's bar, counted from where it actually landed.
            const lands = bar > 0 ? bar : snapshot.playback.bar + 1
            const then = (added: Device, now: Snapshot, anchored: boolean): Step[] => ramps.flatMap(ramp => {
                const param = added.params?.find(param => param.ref === `${added.ref}.${ramp.param}`)
                if (param === undefined) {return []}
                const to = Math.min(param.max, Math.max(param.min, ramp.to)), after = ramp.at_bar - lands
                return [{plan: {op: "ramp", ref: param.ref, to, beats: ramp.over_beats},
                    when: after > 0 ? {at: "bar", bar: anchored ? ramp.at_bar : now.playback.bar + after} : {at: "next", unit: "beat"},
                    says: `${added.name} ${param.name} → ${to}${ramp.over_beats > 0 ? ` over ${ramp.over_beats} beats` : ""}`}]
            })
            return {plan: {op: "add_effect", track: String(input.track), device: device.key, factory: device.factory,
                    settings}, when: whenFor(bar),
                says: `${device.name} on ${trackName(snapshot, String(input.track))}`, ...(ramps.length > 0 ? {then} : {})}
        }
        if (name === "set_param") {
            const ref = String(input.param), beats = Number(input.over_beats)
            // A MIDI effect's (t1.mfx1.groove/amount, the swing dials') and the instrument's own (t2.in.cutoff) too: the
            // member-dials scenario's performer was refused the groove's Amount twice and reported its swing undone (2026-12-03).
            const param = paramsOf(snapshot).find(entry => entry.param.ref === ref)
            if (param === undefined) {return `no parameter ${ref}`}
            const to = Math.min(param.param.max, Math.max(param.param.min, Number(input.to)))
            return {plan: {op: "ramp", ref, to, beats}, when: whenFor(bar),
                says: `${param.effect.name} ${param.param.name} ${param.param.display} → ${to}${beats > 0 ? ` over ${beats} beats` : ""}`}
        }
        if (name === "modulate") {
            const ref = String(input.param), beats = Number(input.cycle_beats)
            const param = paramsOf(snapshot).find(entry => entry.param.ref === ref)
            if (param === undefined) {return `no parameter ${ref}`}
            if (param.param.stepped) {return `${ref} is a switch or a choice: it can't sweep`}
            if (!(beats > 0)) {return "cycle_beats must be above 0"}
            const clamp = (value: number) => Math.min(param.param.max, Math.max(param.param.min, value))
            const low = clamp(Number(input.low)), high = clamp(Number(input.high))
            const shape = input.shape === "sine" ? "sine" : "triangle"
            return {plan: {op: "modulate", ref, low: Math.min(low, high), high: Math.max(low, high), beats, shape}, when: whenFor(bar),
                says: low === high ? `${param.effect.name} ${param.param.name}: modulation off, to ${low}`
                    : `${param.effect.name} ${param.param.name} sweeping ${Math.min(low, high)}–${Math.max(low, high)} every ${beats} beats`}
        }
        if (name === "automate") {
            // A track's level as "t1.volume" or "t1.mute" (session 44528510: the conductor's every try at an intro, refused
            // as "no parameter t1.volume", the tools showing no refs): the mix's.
            const ref = String(input.param).replace(/^(t\d+|master)\.(volume|pan|mute)$/, "$1.mix.$2")
            const all = automatableOf(snapshot)
            const param = all.find(entry => entry.param.ref === ref)
            if (param === undefined) {
                const owner = ref.split(".")[0]
                const near = all.filter(entry => entry.param.ref.startsWith(`${owner}.`)).map(entry => entry.param.ref)
                return `no parameter ${ref}. ${near.length > 0 ? `${owner}'s: ${near.slice(0, 24).join(", ")}${near.length > 24 ? ", …" : ""}` : "Refs look like t1.mix.volume, t1.mix.mute, t2.fx1.crush"}`
            }
            const from = Number(input.from_bar), to = Number(input.to_bar)
            const points = (input.points as Array<{ beat: number, value: number, glide: boolean }> | undefined ?? [])
                .map(({beat, value, glide}) => ({beat: Number(beat), value: Math.min(param.param.max, Math.max(param.param.min, Number(value))), glide: glide === true}))
            if (points.length === 0) {return "no points"}
            return {plan: {op: "automate", ref, from, to, points}, when: whenFor(bar),
                says: `${param.effect.name} ${param.param.name}: automation over bars ${from}–${to - 1}, ${points.length} points`}
        }
        if (name === "remove_effect") {
            const ref = String(input.effect)
            const effect = [...snapshot.tracks.flatMap(track => track.effects), ...snapshot.master.effects]
                .find(effect => effect.ref === ref)
            return {plan: {op: "remove_effect", ref}, when: whenFor(bar), says: `${effect?.name ?? ref} removed`}
        }
        return `unknown tool ${name}`
    }
}

// Every parameter a member's fixed operations reach, with its device: audio effects, a MIDI effect's (the Zeitgeist's
// groove, the swing dials'), the instrument's own (t2.in.cutoff), the master's.
const paramsOf = (snapshot: Snapshot): Array<{ effect: Device, param: ParamState }> =>
    [...snapshot.tracks.flatMap(track => [...track.midiEffects, ...track.effects, ...(track.device === null ? [] : [track.device])]),
        ...snapshot.master.effects].flatMap(effect => (effect.params ?? []).map(param => ({effect, param})))

// What automate can draw: those, and each track's and the master's mix (2026-12-03, session 44528510: an intro and outro,
// the drums out and the bass fading, couldn't be drawn, automate offering no volume or mute, and in compose the volume
// tool's ramp is the setting for the whole song; nothing changed).
const automatableOf = (snapshot: Snapshot): Array<{ effect: Device, param: ParamState }> => [
    ...paramsOf(snapshot),
    ...[...snapshot.tracks.map(track => ({ref: track.ref, name: track.name, mix: track.mix})),
        {ref: "master", name: "Master", mix: {volume: snapshot.master.volume, pan: 0, mute: false}}].flatMap(({ref, name, mix}) => {
        const effect: Device = {key: "mix", name, enabled: true}
        const entry = (key: string, label: string, value: number, min: number, max: number, stepped: boolean) =>
            ({effect, param: {ref: `${ref}.mix.${key}`, name: label, value, display: String(value), min, max, stepped}})
        return [entry("volume", "Volume (dB)", mix.volume, MinDb, MaxDb, false),
            ...(ref === "master" ? [] : [entry("pan", "Pan", mix.pan, -1, 1, false), entry("mute", "Mute (1 muted, 0 not)", mix.mute ? 1 : 0, 0, 1, true)])]
    }),
    // A track's sends to the shared reverb and delay, by their bus's name (the page's t2.send.Reverb.gain): a dub mix's
    // echo throws and swells (2026-12-05, session d4535772: "the send levels stay flat", automate offering none of them).
    ...snapshot.tracks.flatMap(track => (track.sends ?? []).flatMap(send => {
        const effect: Device = {key: "send", name: `${track.name} › Send to ${send.bus}`, enabled: true}
        return [{effect, param: {ref: `${track.ref}.send.${send.bus}.gain`, name: "Send level (dB, -60 none)", value: send.gain,
                display: String(send.gain), min: MinDb, max: 0, stepped: false}},
            {effect, param: {ref: `${track.ref}.send.${send.bus}.pan`, name: "Send pan", value: send.pan, display: String(send.pan), min: -1, max: 1, stepped: false}}]
    }))
]

export const createTeam = (catalog: Catalog): LlmMember[] => [new MixEngineer(), new Arranger(), new EffectDesigner(catalog)]
