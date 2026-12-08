import type {MemberName} from "./team.ts"
import {randomUUID} from "node:crypto"
import {readFileSync, writeFileSync} from "node:fs"
import {DirectionColors, type Actor, type DirectionCard, type DirectionState, type Snapshot, type Status} from "../../shared/protocol.ts"

// The board (ARCHITECTURE.md, "The team's structure"): the team's shared state as data, kept by code, read and
// written by agents through their tools. First piece (2026-11-22): directions, for now one per producer message or
// control move, and their staged steps.
//
// A timed edit is staged here, not sent. When the agent's turn ends, its direction's steps go out together, timed from
// one anchor (commitAnchor), so they land in their bars' order however long the plan took to write. Only the page
// times them (Adapter.#landing); the backend doesn't predict when an edit lands.
//
// Kept with the project (beside its notebook), each sent step linked to the request carrying it out: after a backend
// restart the page says which requests are still waiting (they keep waiting through it), so the board knows what's
// still coming, what landed meanwhile and what was lost, and the resumed agent is told rather than planning it again.

// parent: the producer's request a control's move or ✗ belongs to (the control's direction): the producer sees one card
// per request (2026-12-06, the producer: "a direction is a single request from a user"), its dial moves within it.
// title, color, state: its card's (DirectionCards): a request's own, never a control move's.
export type Direction = { id: string, text: string, t: number, control: boolean, parent?: string,
    title?: string, color?: string, state?: DirectionState }
// What a step does, as data, so it can be carried out later (and, later still, kept with the project): one of the
// members' fixed operations with its input, or a script.
export type Action = { op: string, input: Record<string, unknown> } | { script: string, description: string }
// sent: handed to the page, its request not heard of yet; waiting: for its bar or under way; lost: the page doesn't
// have it (it was reloaded) or it was staged when its turn was cut off.
// cancelled: taken back before it landed (Board.cancel).
export type StepState = "staged" | "sent" | "waiting" | "landed" | "failed" | "lost" | "cancelled"
export type Step = { id: string, direction: string, agent: Actor, bar: number, says: string, action: Action,
    state: StepState, t: number, request?: string, detail?: string, job?: string }   // job: the worker's piece that staged it
const Open: ReadonlyArray<StepState> = ["sent", "waiting"]
// What the captain hands a worker, framed (2026-11-23: free-text pieces mixed a pattern, a sound and an effect in one
// paragraph, and workers spent ~85% of their output reasoning). One kind of change; tracks by ref; the goal as the end
// state; bars counted from where the playhead was at the producer's message (0: now), in so many steps.
export const PieceKinds = {
    drums: "a drum part's pattern: which hits, where, how hard, the groove",
    notes: "a pitched part's notes: a bass line, chords, a melody",
    sound: "an instrument's sound: its device's settings or preset",
    effects: "effects on a track or the master: adding, removing, their settings",
    mix: "levels and panning",
    tempo: "the project's tempo",
    arrange: "the song's shape: new tracks, regions extended, moved, muted or removed"
} as const
export type PieceKind = keyof typeof PieceKinds
// member: who it lands with (team.ts), its worker running as that member.
export type Piece = { kind: PieceKind, tracks: string[], goal: string, from_bar: number, to_bar: number, steps: number, keep: string, member?: MemberName
    choice?: boolean }   // the producer left a choice: its member picks, and offers its best candidates (offer_choice)
// The piece in one line, for the board, the cards and the captain's jobs_running.
export const pieceLine = ({kind, tracks, goal, from_bar, to_bar, steps, member}: Piece): string =>
    `${member !== undefined ? `${member}, ` : ""}${kind}${tracks.length > 0 ? ` on ${tracks.join(", ")}` : ""}: ${goal} (${from_bar <= 0 && to_bar <= 0 ? "now"
        : `bars ${Math.max(from_bar, 1)}–${Math.max(to_bar, from_bar, 1)}`}${steps > 1 ? `, ${steps} steps` : ""})`

// A piece of a direction the captain handed to a worker (a fresh agent session); lost: cut off by a restart.
// cancelled: taken back while its worker was still planning (its steps with it; anything it stages after is refused).
export type Job = { id: string, direction: string, piece: string, state: "running" | "done" | "failed" | "lost" | "cancelled", t: number,
    summary?: string, kind?: PieceKind, tracks?: string[], changed?: boolean }   // changed false: it reported, having changed nothing

export class Board {
    readonly #log: (data: object) => void
    readonly #directions = new Map<string, Direction>()
    readonly #bound = new Map<string, number>()      // a direction's bar 1, as how far its first part sent moved the anchor
    #steps: Step[] = []
    #jobs: Job[] = []
    #file: string | null = null
    #listener: (card: DirectionCard) => void = () => {}

    constructor(log: (data: object) => void) {this.#log = log}

    // Told of each card's change (the coordinator sends it to the page).
    listen(listener: (card: DirectionCard) => void): void {this.#listener = listener}

    // The open project's board, from its file (none: an empty board, kept in memory).
    open(file: string | null): void {
        this.clear()
        this.#file = file
        if (file === null) {return}
        try {
            const stored = JSON.parse(readFileSync(file, "utf8")) as { directions: Direction[], steps: Step[], jobs?: Job[] }
            stored.directions.forEach(direction => this.#directions.set(direction.id, direction))
            this.#steps = stored.steps
            this.#jobs = stored.jobs ?? []
        } catch {/* a new project, or an unreadable file: start empty */}
    }

    #save(): void {
        if (this.#file === null) {return}
        writeFileSync(this.#file, JSON.stringify({directions: [...this.#directions.values()], steps: this.#steps, jobs: this.#jobs}))
    }

    // The anchor a direction's part is sent with (commitAnchor): the first part sent fixes the direction's bar 1 for the rest.
    anchor(direction: string, anchor: Anchor, now: Snapshot, first: number): Anchor {
        const bound = this.#bound.get(direction) ?? null
        const committed = commitAnchor(anchor, now, bound, first)
        if (bound === null) {this.#bound.set(direction, committed.played - anchor.played)}
        return committed
    }

    // A producer's request has a card: a title (its words, until the Team Lead names it), a colour, a state. A control's
    // move or ✗ (parent: the control's direction) has none: it's within its request's.
    direction(text: string, control = false, parent?: string): Direction {
        const root = parent === undefined ? undefined : this.root(parent)
        const card = !control && root === undefined
        const colors = [...this.#directions.values()].filter(candidate => candidate.color !== undefined).length
        const direction: Direction = {id: randomUUID(), text, t: Date.now(), control, ...(root !== undefined ? {parent: root} : {}),
            ...(card ? {title: provisionalTitle(text), color: DirectionColors[colors % DirectionColors.length], state: "open" as const} : {})}
        this.#directions.set(direction.id, direction)
        this.#log({event: "direction", ...direction})
        this.#save()
        this.#told(direction)
        return direction
    }

    // The request a direction belongs to: its own id for a request, its parent's for a control's move; undefined for
    // one with no card (a control move whose control came from no request: a session's starters).
    // A request and its controls' moves.
    family(id: string): string[] {return [...this.#directions.values()].filter(direction => direction.id === id || direction.parent === id).map(direction => direction.id)}

    // What of these directions hasn't landed: running jobs' ids and open steps' ids (for cancel).
    unlanded(directions: ReadonlyArray<string>): string[] {
        return [...this.#jobs.filter(job => job.state === "running" && directions.includes(job.direction)).map(job => job.id),
            ...this.#steps.filter(step => (step.state === "staged" || Open.includes(step.state)) && directions.includes(step.direction)).map(step => step.id)]
    }

    root(id: string): string | undefined {
        const direction = this.#directions.get(id)
        if (direction === undefined) {return undefined}
        if (direction.parent !== undefined) {return direction.parent}
        return direction.color !== undefined ? direction.id : undefined
    }

    // The producer took this direction's request back (✗ on its card, or its parent's).
    rejected(id: string): boolean {
        const root = this.root(id) ?? id
        return this.#directions.get(root)?.state === "rejected"
    }

    card(id: string): DirectionCard | undefined {
        const direction = this.#directions.get(id)
        return direction === undefined ? undefined : cardOf(direction)
    }

    cards(): DirectionCard[] {return [...this.#directions.values()].flatMap(direction => {
        const card = cardOf(direction)
        return card === undefined ? [] : [card]
    })}

    // The Team Lead's short name for a request (its reply's title), shown on the card.
    title(id: string, title: string): void {
        const direction = this.#directions.get(id)
        // Too long, cut at a word ("Grand Piano down 4 dB over 8 bea" was a fast move's whole reply, 2026-12-07).
        const whole = title.trim().replace(/\.$/, "")
        const named = whole.length <= MaxTitle ? whole : `${whole.slice(0, MaxTitle).replace(/\s+\S*$/, "")}…`
        if (direction === undefined || direction.color === undefined || named === "" || direction.title === named) {return}
        direction.title = named
        this.#log({event: "direction_title", id, title: named})
        this.#save()
        this.#told(direction)
    }

    mark(id: string, state: DirectionState): void {
        const direction = this.#directions.get(id)
        if (direction === undefined || direction.color === undefined || direction.state === state) {return}
        direction.state = state
        this.#log({event: "direction_state", id, state})
        this.#save()
        this.#told(direction)
    }

    #told(direction: Direction): void {
        const card = cardOf(direction)
        if (card !== undefined) {this.#listener(card)}
    }

    textOf(id: string): string | undefined {return this.#directions.get(id)?.text}

    // Steps of a direction on a bar, staged or sent.
    count(direction: string, bar: number): number {
        return this.#steps.filter(step => step.direction === direction && step.bar === bar).length
    }

    // A step for later, or the reason it's refused (its piece was cancelled, or the producer took its request back).
    stage(direction: string, agent: Actor, bar: number, says: string, action: Action, job?: string): { ok: true, step: Step } | { ok: false, reason: string } {
        if (this.rejected(direction)) {
            return {ok: false, reason: "the producer took this request back (✗ on its card). Stop here: call reply saying so"}
        }
        if (job !== undefined && this.jobOf(job)?.state === "cancelled") {
            return {ok: false, reason: "the Team Lead cancelled this piece. Stop here: call reply saying so"}
        }
        const step: Step = {id: randomUUID(), direction, agent, bar, says, action, state: "staged", t: Date.now(), ...(job !== undefined ? {job} : {})}
        this.#steps.push(step)
        this.#log({event: "staged", id: step.id, direction, agent, bar, says, ...(job !== undefined ? {job} : {})})
        this.#save()
        return {ok: true, step}
    }

    staged(direction: string): Step[] {return this.#steps.filter(step => step.direction === direction && step.state === "staged")}

    // The direction's staged steps (only one job's, given its id), in bar order, marked sent: the caller carries them out.
    take(direction: string, job?: string): Step[] {
        const steps = this.staged(direction).filter(step => job === undefined || step.job === job).sort((a, b) => a.bar - b.bar)
        steps.forEach(step => {step.state = "sent"})
        if (steps.length > 0) {this.#log({event: "sent", direction, steps: steps.map(step => step.id)})}
        this.#save()
        return steps
    }

    // A direction's staged steps dropped (its turn failed).
    drop(direction: string): number {
        const dropped = this.staged(direction)
        this.#steps = this.#steps.filter(step => !dropped.includes(step))
        if (dropped.length > 0) {this.#log({event: "dropped", direction, steps: dropped.map(step => step.id)})}
        this.#save()
        return dropped.length
    }

    // The request carrying a step out (Coordinator.request).
    link(stepId: string, request: string): void {
        const step = this.#steps.find(candidate => candidate.id === stepId)
        if (step === undefined) {return}
        step.request = request
        this.#log({event: "linked", step: stepId, request})
        this.#save()
    }

    // A request's status, if it carries a step: live, or delivered after a restart.
    status(status: Status): void {
        const step = this.#steps.find(candidate => candidate.request === status.request)
        if (step === undefined) {return}
        const state: StepState = status.state === "applied" ? "landed" : status.reason === "cancelled" ? "cancelled"
            : status.state === "failed" || status.state === "dropped" ? "failed" : "waiting"
        if (state === step.state) {return}
        step.state = state
        if (state === "failed") {step.detail = status.detail ?? status.reason ?? status.state}
        this.#save()
    }

    // After a restart: the page's requests still waiting. A step sent but not among them, and not heard of since, is
    // lost; a step staged when its turn was cut off is too (it was never sent). Returns what's still coming and lost.
    reconcile(waiting: ReadonlyArray<string>): { coming: Step[], lost: Step[] } {
        const coming: Step[] = [], lost: Step[] = []
        this.#steps.forEach(step => {
            if (step.state === "staged" || (Open.includes(step.state) && (step.request === undefined || !waiting.includes(step.request)))) {
                step.detail = step.state === "staged" ? "never sent: its turn was cut off" : "the page no longer has it"
                step.state = "lost"
                lost.push(step)
            } else if (Open.includes(step.state)) {
                step.state = "waiting"
                coming.push(step)
            }
        })
        // gone: sent, but the page no longer has them (the bad kind; never sent is expected when a turn is cut off).
        this.#log({event: "reconciled", coming: coming.map(step => step.id), lost: lost.map(step => step.id),
            gone: lost.filter(step => step.request !== undefined).map(step => step.id)})
        this.#save()
        return {coming, lost}
    }

    // ---------- jobs ----------

    job(direction: string, piece: string, task?: Piece): Job {
        const job: Job = {id: `j${this.#jobs.length + 1}`, direction, piece, state: "running", t: Date.now(),
            ...(task !== undefined ? {kind: task.kind, tracks: task.tracks} : {})}
        this.#jobs.push(job)
        this.#log({event: "job", ...job})
        this.#save()
        return job
    }

    jobDone(id: string, state: "done" | "failed", summary: string, changed = true): void {
        const job = this.#jobs.find(candidate => candidate.id === id)
        if (job === undefined || job.state !== "running") {return}
        job.state = state
        job.summary = summary
        if (!changed) {job.changed = false}
        this.#log({event: "job_done", id, state, summary, ...(changed ? {} : {changed})})
        this.#save()
    }

    // A job of the direction already doing (or done with) this kind of change to these tracks: a piece given twice built a
    // second kit over the first (2026-11-25, the trap scenario: an unsure report, the same drums piece again, both kits
    // playing; the producer's session: a fix-up job made "Trap Kit 2"). A failed or cancelled one can be given again.
    sameAs(direction: string, task: Piece): Job | undefined {
        const tracks = task.tracks.filter(track => track !== "new")
        // One that changed nothing doesn't count (2026-12-03, session 44528510: a conductor's intro and outro changed nothing,
        // and the Team Lead's three tries to give it again were each refused as "j1 made this change").
        return this.#jobs.find(job => job.direction === direction && (job.state === "running" || (job.state === "done" && job.changed !== false))
            && job.kind === task.kind && tracks.some(track => job.tracks?.includes(track)))
    }

    running(): Job[] {return this.#jobs.filter(job => job.state === "running")}

    jobOf(id: string): Job | undefined {return this.#jobs.find(job => job.id === id)}

    directionOf(id: string): Direction | undefined {return this.#directions.get(id)}

    // After a restart: jobs that were running were cut off with their sessions.
    loseRunning(): Job[] {
        const lost = this.running()
        lost.forEach(job => {job.state = "lost"})
        if (lost.length > 0) {
            this.#log({event: "jobs_lost", jobs: lost.map(job => job.id)})
            this.#save()
        }
        return lost
    }

    // Steps still to land, across directions.
    // Work still to land: a job running, or a step staged or on its way, for one direction or any.
    busy(direction?: string): boolean {
        const ours = (id: string) => direction === undefined || id === direction
        return this.#jobs.some(job => job.state === "running" && ours(job.direction))
            || this.#steps.some(step => (step.state === "staged" || Open.includes(step.state)) && ours(step.direction))
    }

    coming(): Step[] {return this.#steps.filter(step => Open.includes(step.state))}

    step(id: string): Step | null {return this.#steps.find(step => step.id === id) ?? null}

    // Steps not landed yet, staged or sent, in bar order within each direction, for agents to see and cancel.
    outstanding(): Array<{ direction: Direction | undefined, steps: Step[] }> {
        const open = this.#steps.filter(step => step.state === "staged" || Open.includes(step.state))
        return [...new Set(open.map(step => step.direction))].map(direction => ({direction: this.#directions.get(direction),
            steps: open.filter(step => step.direction === direction).sort((a, b) => a.bar - b.bar)}))
    }

    // Takes back steps that haven't landed (ids, or a unique start of one; "all": every one): a staged step, or one sent
    // but not yet carried out, is cancelled at once; for one the page has, returns its request to cancel there (the
    // page's status then marks it). Unknown or already landed ids come back in missed.
    // A job's id ("j3") cancels the job, if it's still running, and every step it has staged or sent.
    cancel(ids: ReadonlyArray<string> | "all"): { cancelled: Step[], requests: string[], missed: string[], jobs: Job[] } {
        const open = this.#steps.filter(step => step.state === "staged" || Open.includes(step.state))
        const missed: string[] = []
        const jobs = ids === "all" ? this.running() : ids.flatMap(id => this.#jobs.filter(job => job.id === id && job.state === "running"))
        jobs.forEach(job => {job.state = "cancelled"})
        const byJob = open.filter(step => step.job !== undefined && jobs.some(job => job.id === step.job))
        const chosen = ids === "all" ? open : [...byJob, ...ids.filter(id => !/^j\d+$/.test(id)).flatMap(id => {
            const found = open.filter(step => step.id.startsWith(id))
            if (found.length !== 1) {missed.push(id)}
            return found.length === 1 ? found : []
        })]
        missed.push(...(ids === "all" ? [] : ids.filter(id => /^j\d+$/.test(id) && !jobs.some(job => job.id === id))))
        const requests: string[] = []
        chosen.forEach(step => {
            if (step.request !== undefined) {requests.push(step.request)} else {step.state = "cancelled"}
        })
        this.#log({event: "cancel", steps: chosen.map(step => step.id), requests, missed, jobs: jobs.map(job => job.id)})
        this.#save()
        return {cancelled: chosen, requests, missed, jobs}
    }

    clear(): void {
        this.#directions.clear()
        this.#bound.clear()
        this.#steps = []
        this.#jobs = []
        this.#file = null
    }
}

// Where the playhead was when the message arrived (the bars in the project summary count from there).
export type Anchor = { position: number, played: number, bar: number }

// The anchor a plan is sent with: the message's, moved later past the playhead now by whole bars of playing (steps count
// bars of playing from it, 2026-11-24), so every step's time is still ahead and they keep their spacing.
// bound: how far an earlier part of the same direction moved it (Board.anchor). A later part keeps that, so parts planned
// for one bar land on one bar; if its first step (first: its bar) would have passed, it moves on by whole phrases, so it
// stays in step with the parts already playing (2026-11-25: jobs moved on their own, by whole bars, and two parts planned
// for the same bar landed 1 to 3 bars apart).
export const Phrase = 4
export const commitAnchor = (anchor: Anchor, now: Snapshot, bound: number | null = null, first = 1): Anchor => {
    const [beats, unit] = now.timeline.signature
    const step = 960 * 4 * beats / unit
    if (bound === null) {
        return {...anchor, played: anchor.played + Math.max(0, Math.ceil((now.playback.played - anchor.played) / step)) * step}
    }
    const least = Math.max(0, Math.ceil((now.playback.played - anchor.played - Math.max(0, first - 1) * step) / step)) * step
    const phrase = Phrase * step
    return {...anchor, played: anchor.played + (bound >= least ? bound : bound + Math.ceil((least - bound) / phrase) * phrase)}
}

const MaxTitle = 32
// Until the Team Lead names it: the producer's first few words.
export const provisionalTitle = (text: string): string => {
    const words = text.trim().replace(/\s+/g, " ").split(" ")
    const short = words.slice(0, 5).join(" ")
    return (short.length > MaxTitle ? short.slice(0, MaxTitle - 1) : short) + (words.length > 5 || short.length > MaxTitle ? "…" : "")
}

const cardOf = (direction: Direction): DirectionCard | undefined =>
    direction.color === undefined ? undefined : {id: direction.id, title: direction.title ?? provisionalTitle(direction.text),
        text: direction.text, color: direction.color, state: direction.state ?? "open", t: direction.t}
