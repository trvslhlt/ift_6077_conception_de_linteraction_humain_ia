import type {Actor, BackendToPage, ChangeEvent, Control, Plan} from "../../shared/protocol.ts"
import type {Coordinator} from "./coordinator.ts"
import type {Captain} from "./captain.ts"
import type {SessionLog} from "./sessionLog.ts"
import {performStep} from "./members.ts"
import {BeforeTake, recallOf, type Takes} from "./takes.ts"
import {MaxGroup, slots} from "./panels.ts"
import {MaxControls, MaxTotalControls, Members, memberOf} from "./team.ts"

// The controls on the members' cards (TAKEDO_API.md, "Controls"): offered, moved, confirmed or taken back, and kept in
// the open project's notebook. One per Coordinator, which hands the producer's moves here and keeps the bus.

// A dial move this close past one of its two ends still counts as between them (blend.ts).
export const Edge = 0.02
// How offerControl's answer starts when the control is on the card (what code that offers controls checks).
export const Offered = "On your card:"
export const Starter = "c:start_"   // a starter control's ref (#starterControls)
// The part a control works on: the one track all its bindings are on (not its own mute: that's how it comes back), or
// the track its ref names (an intent dial on a part, "c:start_t1_swing").
export const trackOfControl = (control: Control): string | null => {
    const bound = (control.bind ?? []).map(({ref}) => ref)
    if (bound.some(ref => /^t\d+\.mix\.mute$/.test(ref))) {return null}
    const tracks = new Set(bound.map(ref => /^(t\d+)\./.exec(ref)?.[1] ?? "other"))
    if (tracks.size === 1 && !tracks.has("other")) {return [...tracks][0]!}
    if (bound.length > 0) {return null}
    return /^c:(?:start_)?(t\d+)_/.exec(control.ref)?.[1] ?? null
}
const MaxOptions = 6
const Pressed = -1                                  // a button's "was" in #moved: never its value, so a press is always news
// A parameter a direct control may set: a track's or the master's mix control, or an effect's parameter.
const ParamRef = /^(t\d+|master)\.(mix\.(volume|pan|mute|solo)|pad\d+\.(volume|pan|mute)|m?fx\d+\.[A-Za-z0-9_./]+)$/      // mfx: a MIDI effect's (a Zeitgeist's groove)
// A control's value as its widget has it: a switch on one of its two states, a choice on an option, a button at 0.
const settled = (widget: Control["widget"], value: number, options?: ReadonlyArray<string>): number => {
    const clamped = Number.isFinite(value) ? value : 0
    switch (widget) {
        case "dial": return Math.min(1, Math.max(0, clamped))
        case "switch": return clamped >= 0.5 ? 1 : 0
        case "choice": return Math.min((options?.length ?? 1) - 1, Math.max(0, Math.round(clamped)))
        case "button": return 0
    }
}
// A control's position in words, for its owner: where it sits between its two ends.
export const placed = (control: Control): string => {
    const {value, low, high, widget, options = []} = control
    if (widget === "switch") {return value >= 0.5 ? `on "${high}" (off is "${low}")` : `on "${low}" (the other is "${high}")`}
    if (widget === "choice") {return `"${options[Math.round(value)] ?? "?"}" (of ${options.map(option => `"${option}"`).join(", ")})`}
    if (widget === "button") {return "a button"}
    const where = value <= 0.05 ? `all the way to "${low}"` : value < 0.35 ? `toward "${low}"` : value <= 0.65 ? `in the middle`
        : value < 0.95 ? `toward "${high}"` : `all the way to "${high}"`
    return `${value.toFixed(2)}, ${where} (0 is "${low}", 1 is "${high}")`
}

// What the deck needs of the Coordinator beyond its public surface.
export type DeckHost = {
    log: SessionLog
    send: (message: BackendToPage) => void
    takes: () => Takes
    captain: Captain
    // A dial's glide between its two takes, and keeping the take its move landed on (takes.ts).
    blend: (ref: string, value: number) => Promise<void>
    keepLanded: (ref: string, value: number) => Promise<void>
    // A choice of sounds picked (Control.sounds): the track switched to it in code; what's happening, or null when it
    // can't be (not a Soundfont track, the track gone), the move then going to the control's owner.
    switchSound: (control: Control, from: number) => Promise<string | null>
    // A target tempo dial moved (Control.tempo): the song taken there in code; what's happening, or null when it can't be.
    glideTempo: (control: Control) => Promise<string | null>
}

export class ControlDeck {
    readonly #c: Coordinator
    readonly #host: DeckHost
    readonly muted = new Map<string, string>()     // track ref → its name, for the parts muted now (Coordinator #change)
    readonly idleSaid = new Set<string>()          // tracks out (parked) whose controls' owner has said so
    // Controls moved since their owner last heard; whether a turn to tell it is already queued (only the latest
    // position counts, so moves made while it works are told together).
    readonly moved = new Map<string, number>()
    #steering = false

    constructor(coordinator: Coordinator, host: DeckHost) {
        this.#c = coordinator
        this.#host = host
    }


    // The open project's controls, kept in the notebook ("controls"), so they outlast a restart and their owner sees
    // each one's position with every message (the entry's summary).
    controls(): Control[] {
        const entry = this.#c.notebook?.get("controls") ?? null
        if (entry === null) {return []}
        try {return JSON.parse(entry.value) as Control[]} catch {return []}
    }

    setControls(controls: ReadonlyArray<Control>): void {
        const notebook = this.#c.notebook
        if (notebook === null) {return}
        if (controls.length === 0) {notebook.delete("controls")} else {
            notebook.set("controls", "state", `Controls on your card, as the producer has them now: ${controls.map(control =>
                `"${control.label}" (${control.ref}) at ${placed(control)}: ${control.meaning}`).join("; ")}.`, JSON.stringify(controls))
        }
        this.#host.log.write("controls", {controls})
        this.sendControls()
    }

    // A control on a part that's out (muted) moves nothing you can hear (2026-11-26, the producer's session: the starter
    // crusher and swing on a TR-808 the lofi change had parked; the controls "stopped responding, silently"): the page
    // shows it dimmed with why, and its owner says so when it's moved. A part's own in/out switch is never idle.
    sendControls(): void {
        this.#host.send({type: "controls", controls: this.controls().map(control => {
            const track = trackOfControl(control)
            const out = track === null ? undefined : this.muted.get(track)
            const moves = control.kind === "direct" || control.sounds !== undefined || control.tempo !== undefined
                || ((control.widget === "dial" || control.widget === "switch") && this.#host.takes().ends(control.ref) !== null) ? "code" : "model"
            return {...control, moves, ...(out === undefined ? {} : {idle: `${out} is out`})}
        })})
    }

    // A member puts a control on its card, or changes one it has (same ref: the producer's position is kept).
    offerControl(owner: Actor, offered: Omit<Control, "owner">): string {
        if (this.#c.notebook === null) {return "Not offered: no project is open."}
        const controls = this.controls()
        const existing = controls.find(control => control.ref === offered.ref)
        if (existing !== undefined && existing.owner !== owner) {return `Not offered: ${offered.ref} is ${existing.owner}'s.`}
        // A panel (controls sharing a group) counts once; a control joining one of its owner's panels takes no new slot.
        const group = offered.group?.trim() || undefined
        const joining = group !== undefined && controls.some(control => control.owner === owner && control.group === group)
        // The same setting already in that panel (a style's panel for the master EQ its starter has): that one, not a twin.
        const key = (control: { bind?: Control["bind"] }) => (control.bind ?? []).map(({ref}) => ref).sort().join(",")
        const twin = existing === undefined && group !== undefined && offered.bind !== undefined
            ? controls.find(control => control.owner === owner && control.group === group && key(control) === key(offered)) : undefined
        if (twin !== undefined) {return `${Offered} "${twin.label}" is in the "${group}" panel already.`}
        // No room: a starter control (#starterControls) gives way, its owner's first, else the oldest.
        const cardFull = slots(controls.filter(control => control.owner === owner)) >= MaxControls
        const full = existing === undefined && !joining && (cardFull || slots(controls) >= MaxTotalControls)
        // A starter on a part that's out goes first.
        const idleFirst = (candidates: Control[]) => candidates.find(control => {
            const track = trackOfControl(control)
            return track !== null && this.muted.has(track)
        }) ?? candidates[0]
        const starter = !full || offered.ref.startsWith(Starter) ? undefined
            : idleFirst(controls.filter(control => control.ref.startsWith(Starter) && (!cardFull || control.owner === owner)))
        if (starter !== undefined) {
            this.removeControl(this.#host.captain.agent, starter.group ?? starter.ref)
            return this.offerControl(owner, offered)
        }
        // Still no room: an earlier request's control (or one no request made) gives way to the latest, the oldest first,
        // never a refusal (2026-12-08, session
        // ceddee08: the jazz and dnb controls filled the team's six, so the crusher's and delay's panels were refused
        // and controls came only once the producer had cleared old ones with ✓).
        const root = offered.direction === undefined ? undefined : this.#c.board.root(offered.direction)
        const room = (control: Control) => (!cardFull || control.owner === owner) && (group === undefined || control.group !== group)
        const older = !full ? undefined
            : controls.find(control => (root === undefined || control.direction !== root) && room(control)) ?? controls.find(room)
        if (older !== undefined) {
            this.#host.log.write("board", {event: "control_gave_way", ref: older.group ?? older.ref, to: offered.group ?? offered.ref})
            this.removeControl(this.#host.captain.agent, older.group ?? older.ref)
            return this.offerControl(owner, offered)
        }
        if (joining && controls.filter(control => control.owner === owner && control.group === group).length >= MaxGroup && existing === undefined) {
            return `Not offered: the "${group}" panel has ${MaxGroup} controls already.`
        }
        if (existing === undefined && !joining && slots(controls.filter(control => control.owner === owner)) >= MaxControls) {
            return `Not offered: ${owner.replace("agent:", "")}'s card has ${MaxControls} controls already; remove one that no longer applies first.`
        }
        if (existing === undefined && !joining && slots(controls) >= MaxTotalControls) {
            return `Not offered: the team has ${MaxTotalControls} controls already (${controls.map(control => `${control.ref} on ${control.owner.replace("agent:", "")}'s card`).join(", ")}); remove one that no longer applies first.`
        }
        const {widget, kind} = offered
        const options = widget === "choice" ? (offered.options ?? []).filter(option => option.trim() !== "") : undefined
        if (options !== undefined && (options.length < 2 || options.length > MaxOptions)) {
            return `Not offered: a choice needs 2 to ${MaxOptions} options.`
        }
        const sounds = widget === "choice" && offered.sounds !== undefined && offered.sounds.ids.length === options?.length ? offered.sounds : undefined
        const bind = kind === "direct" ? (offered.bind ?? []).filter(({ref, from, to}) =>
            ParamRef.test(ref) && Number.isFinite(from) && Number.isFinite(to)) : undefined
        if (bind !== undefined && (bind.length === 0 || (widget !== "dial" && widget !== "switch"))) {
            return "Not offered: a direct control is a dial or a switch, bound to at least one parameter (t2.mix.volume, t3.fx1.wet, t1.mfx1.groove/amount) with its from and to."
        }
        // The request it came from: the first offer's, kept when it's offered again.
        const direction = existing?.direction ?? (offered.direction === undefined ? undefined : this.#c.board.root(offered.direction))
        const control: Control = {ref: offered.ref, owner, kind, widget, label: offered.label, low: offered.low, high: offered.high,
            meaning: offered.meaning, value: settled(widget, existing?.widget === widget ? existing.value : offered.value, options),
            ...(group !== undefined ? {group} : {}), ...(options !== undefined ? {options} : {}), ...(sounds !== undefined ? {sounds} : {}),
            ...(widget === "dial" && offered.tempo !== undefined && offered.tempo.to > offered.tempo.from ? {tempo: offered.tempo} : {}),
            origin: existing?.origin ?? offered.value, ...(bind !== undefined ? {bind} : {}), ...(direction !== undefined ? {direction} : {}),
            ...(existing?.transitions !== undefined ? {transitions: existing.transitions} : {})}
        this.setControls(existing === undefined ? [...controls, control]
            : controls.map(candidate => candidate.ref === control.ref ? control : candidate))
        return `${Offered} "${control.label}" at ${placed(control)}. ${kind === "direct"
            ? "The producer's moves set its parameters at once, as their own hand; you'll see them as producer_changed."
            : sounds !== undefined ? `A pick switches ${sounds.track} to that sound at once, in code; nothing for you to do.`
            : widget === "button" ? "A press will reach you as control_moved." : "Moving it will reach you as control_moved."}`
    }

    // The producer's ✓ or ✗ on a control or a panel (2026-11-26, the producer: a check confirms the setting and removes
    // the control; an x removes the control's effect). ✓: the controls go, the project stays as it is. ✗, by what the
    // control is: an effect's panel takes the effect out (parked, faded); a dial or switch between two takes goes back
    // to the project before its direction (glided, by code); a direct control's parameters glide back to where they
    // were when it was offered; anything else (a choice, a button, a dial still landing) is a direction to the Team
    // Lead, to undo what it did. On ✗ its owner says what happened.
    async controlDone(ref: string, keep: boolean): Promise<void> {
        const controls = this.controls()
        const control = controls.find(candidate => candidate.ref === ref)
        if (control === undefined) {return}
        const panel = control.group === undefined ? [control] : controls.filter(candidate => candidate.owner === control.owner && candidate.group === control.group)
        const name = control.group ?? control.label
        const drop = () => this.setControls(this.controls().filter(candidate => !panel.some(gone => gone.ref === candidate.ref)))
        this.#host.log.write("board", {event: "control_done", ref, keep, panel: panel.map(gone => gone.ref)})
        // ✓ only clears it: nothing said in the chat (2026-12-06, the producer: no message when a control or a request is accepted).
        if (keep) {return drop()}
        // A style's dial (captain.ts #styleDial) stands for the whole style: its ✗ is the ✗ on the style's card (2026-12-08,
        // session ccec68a4: ✗ on the Jazz dial went to the Team Lead, a turn later the song went back to DnB, and the jazz
        // mix, never cancelled, went on landing on the DnB parts for 5 s).
        const root = control.direction === undefined ? undefined : this.#c.board.root(control.direction) ?? control.direction
        if (root !== undefined && control.kind === "intent" && /^c:[a-z0-9_]+_amount$/.test(control.ref)
            && control.meaning.startsWith("How far the song is toward") && this.#c.board.card(root)?.state === "open") {
            drop()
            this.#c.takeBack(root)
            return
        }
        const bypass = panel.flatMap(candidate => candidate.bind ?? []).find(({ref}) => /\.fx\d+\.enabled$/.test(ref))
        const direction = this.#c.board.direction(`✗ ${name}`, true, control.direction)
        const step = (plan: Plan, says: string) => performStep(this.#c, control.owner, {plan, when: {at: "asap"}, says, decided: {by: "code"},
            activity: {direction: direction.id}}, `the producer's ✗ on ${name}`)
        if (bypass !== undefined) {
            drop()
            const effect = bypass.ref.replace(/\.enabled$/, "")
            this.#c.say(control.owner, `Taking the ${name} out.`, direction.id)
            await step({op: "remove_effect", ref: effect}, `${name} out`)
            return
        }
        // Only when its low end is the project before its direction: a dial with no take of that has only its directions'
        // landed work, and its lowest isn't "before" (2026-12-06, b31ee64f: ✗ on a Percussion dial, sparse to busy, glided
        // to its sparse take, changed nothing, and said it had put things back; the busy pattern stayed).
        const ends = this.#host.takes().ends(control.ref)
        if (panel.length === 1 && (control.widget === "dial" || control.widget === "switch") && control.kind === "intent" && ends !== null
            && ends.lo.label === BeforeTake) {
            this.#c.say(control.owner, `Taking ${name} back to how it was before.`, direction.id)
            await this.#host.blend(control.ref, ends.lo.value)
            drop()
            return
        }
        const direct = panel.filter(candidate => candidate.kind === "direct" && candidate.bind !== undefined)
        if (direct.length === panel.length) {
            drop()
            this.#c.say(control.owner, `Putting ${name} back where it was.`, direction.id)
            await Promise.all(direct.flatMap(candidate => (candidate.bind ?? []).map(({ref, from, to}) => {
                const at = from + (to - from) * (candidate.origin ?? candidate.value)
                return /\.mix\.mute$/.test(ref) || candidate.widget === "switch"
                    ? step({op: "set", ref, to: Math.round(at)}, `${candidate.label} back`)
                    : step({op: "ramp", ref, to: at, beats: 2}, `${candidate.label} back`)
            })))
            return
        }
        // The Team Lead's to undo: a choice, a button, a dial whose work is still landing, one with no take of before.
        const before = this.#host.takes().lines().some(line => line.includes(`${control.ref} at`) && line.includes(BeforeTake))
        drop()
        const captain = this.#host.captain
        this.#c.card({agent: control.owner, name: memberOf(control.owner) === null ? captain.name : Members[memberOf(control.owner)!].name, doing: `heard: ✗ on ${name}`})
        captain.later(this.#c, async () => {
            const snapshot = await this.#c.snapshot()
            return snapshot === null ? null : {turn: {kind: "control_moved", controls: [control.ref], voice: control.owner,
                text: `The producer pressed ✗ on your control "${control.label}" (${control.ref}, on ${control.owner.replace("agent:", "")}'s card): undo what it did, back to how the project was before its direction, and the control is gone. ${before
                    ? "" : "There's no take of the project before its direction to recall: assign the piece that undoes it (a part it added taken out, a part it changed written as it was). "}It meant: ${control.meaning}`}, snapshot}
        }).catch(error => this.#c.say("agent:team_lead", `Something went wrong: ${String(error)}`))
    }

    // A request's controls off the cards (the producer's ✓ on its card).
    dropDirection(direction: string): void {
        const controls = this.controls()
        const gone = controls.filter(control => control.direction === direction)
        if (gone.length === 0) {return}
        this.#host.log.write("board", {event: "direction_controls_gone", direction, controls: gone.map(control => control.ref)})
        this.setControls(controls.filter(control => control.direction !== direction))
    }

    // A choice of sounds now on another track (a pick swapped the part onto a new one): later picks switch that one.
    retarget(ref: string, track: string): void {
        this.setControls(this.controls().map(control => control.ref === ref && control.sounds !== undefined
            ? {...control, sounds: {...control.sounds, track}} : control))
    }

    // Tracks renamed (the overview names them for what they play): a choice of sounds follows its track, and its label.
    renamed(pairs: ReadonlyArray<{ from: string, to: string }>): void {
        const to = (name: string) => pairs.find(pair => pair.from === name)?.to
        if (!this.controls().some(control => control.sounds !== undefined && to(control.sounds.track) !== undefined)) {return}
        this.setControls(this.controls().map(control => {
            const name = control.sounds === undefined ? undefined : to(control.sounds.track)
            return name === undefined ? control : {...control, sounds: {...control.sounds!, track: name},
                label: control.label.replace(control.sounds!.track, name).slice(0, 30), meaning: control.meaning.replaceAll(control.sounds!.track, name)}
        }))
    }

    removeControl(owner: Actor, ref: string): string {
        const controls = this.controls()
        // A ref, or a panel's title (all its controls).
        const named = ref.startsWith("c:") ? ref : `c:${ref}`
        const gone = (control: Control) => (control.ref === named || control.group === ref) && (control.owner === owner || owner === this.#host.captain.agent)
        if (!controls.some(gone)) {return `There's no control ${ref}.`}
        this.setControls(controls.filter(control => !gone(control)))
        return `Removed ${ref}.`
    }

    // How a part in one of a dial's two versions only comes and goes as the dial moves (blend.ts): a default per part
    // (drums and bass hand over at the middle, the rest crossfade) that the Team Lead can change.
    setTransition(owner: Actor, ref: string, track: string, transition: "handover" | "crossfade"): string {
        const controls = this.controls()
        const control = controls.find(candidate => candidate.ref === ref && candidate.owner === owner)
        if (control === undefined) {return `You have no control ${ref}.`}
        this.setControls(controls.map(candidate => candidate === control
            ? {...control, transitions: {...control.transitions ?? {}, [track]: transition}} : candidate))
        return `${control.label}: ${track} will ${transition === "handover" ? "hand over at the middle" : "crossfade across the dial"}.`
    }

    // The producer let go of a control: a direction to its owner (TAKEDO_API.md, "Controls"), queued behind whatever
    // it's doing. Its card shows the move was heard at once.
    control(ref: string, value: number): void {
        const controls = this.controls()
        const moved = controls.find(control => control.ref === ref)
        if (moved === undefined || !Number.isFinite(value)) {return}
        const was = this.moved.has(ref) ? null : moved.value
        const control = {...moved, value: settled(moved.widget, value, moved.options)}
        const track = trackOfControl(moved)
        const out = track === null ? undefined : this.muted.get(track)
        if (out !== undefined && track !== null && !this.idleSaid.has(track)) {
            this.idleSaid.add(track)
            this.#c.say(moved.owner, `The ${out} is out right now, so ${moved.group !== undefined ? `its ${moved.group.split(" on ")[0]}` : `"${moved.label}"`} won't be heard until it's back in.`)
        }
        this.setControls(controls.map(candidate => candidate.ref === ref ? control : candidate))
        this.#host.log.write("control", {ref, value: control.value, owner: control.owner, widget: control.widget, kind: control.kind})
        // A direct control's move is the producer's own hand on its parameters (the page set them): nothing for its owner
        // to do now; it sees them as producer_changed with its next turn.
        if (control.kind === "direct") {return}
        // A choice of sounds (2026-12-07, session 8c4b23b9: picking the Brush Kit and the Wah Guitar on a card took 33 and
        // 40 s, the sound designer redoing its piece through the model): the track switched in code, at the next beat.
        // A target tempo (2026-12-07, the producer: the composer shows a target tempo control): there by code, its label the BPM.
        if (control.tempo !== undefined) {
            if (control.value === moved.value) {return}
            const bpm = Math.round(control.tempo.from + (control.tempo.to - control.tempo.from) * control.value)
            this.setControls(this.controls().map(candidate => candidate.ref === ref ? {...candidate, label: `Tempo: ${bpm} BPM`} : candidate))
            void this.#host.glideTempo(control).then(said => {
                if (said !== null) {this.#c.card({agent: control.owner, name: memberOf(control.owner) === null ? this.#host.captain.name : Members[memberOf(control.owner)!].name, doing: said})}
            }).catch(error => this.#host.log.write("error", {where: "glideTempo", ref, error: String(error)}))
            return
        }
        if (control.sounds !== undefined && !this.moved.has(ref)) {
            if (control.value === moved.value) {return}
            void this.#host.switchSound(control, moved.value).then(said => {
                if (said !== null) {
                    this.#c.card({agent: control.owner, name: memberOf(control.owner) === null ? this.#host.captain.name : Members[memberOf(control.owner)!].name, doing: said})
                    return
                }
                this.#steer(ref, control, moved, was)
            }).catch(error => this.#host.log.write("error", {where: "switchSound", ref, error: String(error)}))
            return
        }
        this.#steer(ref, control, moved, was)
    }

    // A move for its owner, or one a dial glides between its takes.
    #steer(ref: string, control: Control, moved: Control, was: number | null): void {
        // A button keeps no position: each press is news (Pressed, below).
        if (!this.moved.has(ref)) {this.moved.set(ref, control.widget === "button" ? Pressed : was ?? moved.value)}
        const describe = (): string => {
            const now = this.controls()
            const text = [...this.moved].flatMap(([ref, was]) => {
                const control = now.find(candidate => candidate.ref === ref)
                if (control === undefined) {return []}
                if (control.widget === "button") {return [`The producer pressed your button "${control.label}". It means: ${control.meaning}`]}
                if (control.value === was) {return []}
                const from = control.widget === "dial" ? was.toFixed(2) : placed({...control, value: was}).replace(/ \(.*$/, "")
                return [`The producer moved your control "${control.label}" from ${from} to ${placed(control)}. It means: ${control.meaning}`]
            }).join("\n")
            this.moved.clear()
            return text
        }
        const captain = this.#host.captain
        // A member's control (team.ts) is steered as the Team Lead's own: the Team Lead hands a move on to that member.
        const owner = memberOf(control.owner)
        if (control.owner !== captain.agent && owner === null) {return}
        const card = {agent: control.owner, name: owner === null ? captain.name : Members[owner].name}
        // Only a dial or a switch lies between two versions of the project (its takes); a choice's or a button's move is
        // always its owner's to act on.
        const versioned = control.widget === "dial" || control.widget === "switch"
        // Between two takes that differ: two kept with nothing done between them (2026-11-27: a swing dial's takes at 0
        // and 0.78 were the same project, its work landing only after) glide nowhere, so the move goes to its owner.
        const within = () => {
            const ends = this.#host.takes().ends(ref)
            if (ends === null || control.value < ends.lo.value - Edge || control.value > ends.hi.value + Edge) {return false}
            const apart = recallOf(ends.hi.snapshot, ends.lo.snapshot)
            return apart.scripts.length > 0 || apart.values.length > 0 || apart.tempo !== null
        }
        const glide = () => {
            this.moved.delete(ref)
            this.#c.card({...card, doing: `${control.label} ${placed(control).replace(/ \(0 is.*$/, "")}: gliding there`})
            void this.#host.blend(ref, control.value).catch(error => this.#host.log.write("blend_failed", {ref, error: String(error)}))
        }
        const lead = () => {
            this.#c.card({...card, doing: control.widget === "button" ? `heard: ${control.label}, pressed`
                : `heard: ${control.label} ${placed(control).replace(/ \((0 is|of|off is|the other is) .*$/, "")}`})
            if (this.#steering) {return}
            this.#steering = true
            captain.later(this.#c, async () => {
                this.#steering = false
                const was = this.moved.get(ref)
                const controls = [...this.moved.keys()]
                const text = describe()
                if (text !== "" && was !== undefined && versioned) {await this.#host.keepLanded(ref, was)}
                const snapshot = text === "" ? null : await this.#c.snapshot()
                // Said by the member whose controls these are, when they're all one member's.
                const owners = new Set(this.controls().filter(candidate => controls.includes(candidate.ref)).map(candidate => candidate.owner))
                const voice = owners.size === 1 ? [...owners][0] : undefined
                return snapshot === null ? null : {turn: {kind: "control_moved", text, controls, ...(voice !== undefined ? {voice} : {})}, snapshot}
            }).catch(error => this.#c.say("agent:team_lead", `Something went wrong: ${String(error)}`))
        }
        if (this.#steering || !versioned) {return lead()}
        if (within()) {return glide()}
        // The first move after its direction landed: that work is the dial's other end, kept now, then glided between.
        const previous = this.moved.get(ref)
        if (previous === undefined || this.#c.board.busy()) {return lead()}
        void this.#host.keepLanded(ref, previous).then(() => within() ? glide() : lead())
            .catch(error => this.#host.log.write("error", {where: "control", ref, error: String(error)}))
    }

    // A parked effect's knobs leave the card with it.
    dropKnobs(effect: string): void {
        const controls = this.controls()
        const kept = controls.filter(control => !(control.bind ?? []).some(({ref}) => ref.startsWith(`${effect}.`)))
        if (kept.length !== controls.length) {this.setControls(kept)}
    }

    // A direct knob follows its parameter when an agent moves it ("more reverb" after the reverb's knob was offered);
    // the producer's own moves aren't echoed back, so the knob doesn't fight their hand.
    followKnobs(event: ChangeEvent): void {
        if (event.actor === "user") {return}
        const controls = this.controls()
        let moved = false
        const next = controls.map(control => {
            const bound = control.kind === "direct" && (control.widget === "dial" || control.widget === "switch") ? control.bind?.[0] : undefined
            const change = bound === undefined ? undefined : event.changes.find(change => change.ref === bound.ref)
            if (bound === undefined || change === undefined || bound.to === bound.from) {return control}
            moved = true
            const at = Math.max(0, Math.min(1, (Number(change.to) - bound.from) / (bound.to - bound.from)))
            // A switch follows its parameter too (an effect a dial's blend switched off, a part it muted).
            return {...control, value: control.widget === "switch" ? (at >= 0.5 ? 1 : 0) : at}
        })
        if (moved) {this.setControls(next)}
    }
}
