import {randomUUID} from "node:crypto"
import {
    type Actor, type Apply, type Decided, type BackendToPage, type ChangeEvent, type Control, type Detail, type Device, type MemberCard, type PageToBackend,
    type Plan, type SessionMode, type Snapshot, type Track, type Genre, type Status, target, type When
} from "../../shared/protocol.ts"
import type {Catalog} from "./catalog.ts"
import type {Gateway, ModelLog} from "./gateway.ts"
import {createTeam, notDone, performStep, type Step as MemberStep} from "./members.ts"
type Step = MemberStep
import {type Recall, RecallBars, recallOf, type Scope, scopeOf, Takes} from "./takes.ts"
import {blendOf} from "./blend.ts"
import {type Activity, Ledger, touchedBy} from "./ledger.ts"
import type {LogType, SessionLog} from "./sessionLog.ts"
import type {PartRole} from "./router.ts"
import {writeOverview} from "./teamLead.ts"
import {Notebook} from "./notebook.ts"
import {type Anchor, Board, type Direction, type Piece, pieceLine} from "./board.ts"
import {Captain} from "./captain.ts"
import type {LlmMember} from "./members.ts"
import {analyse, isBassLine, isDrums} from "./analysis.ts"
import type {Knowledge} from "./knowledge.ts"
import {Utility} from "./utility.ts"
import {type Line, type Triage, triage, triageState} from "./triage.ts"
import {Tweaks} from "./variants.ts"
import {fastEffect, fastMix, fastTone, SurePath, fastTweak} from "./fastpath.ts"
import {effectSteps, styleSteps} from "./mixProfiles.ts"
import {HeavyShuffle, StraightGroove, stripPlans} from "./strips.ts"
import {effectPanel, plainName} from "./panels.ts"
import {memberActor, type MemberName, MemberNames, Members, memberOf, TeamList} from "./team.ts"
import {SoundTab} from "./soundTab.ts"
import {ControlDeck, Edge, Offered, Starter, trackOfControl} from "./controls.ts"
import {StyleBook} from "./styleBook.ts"
import {soundsAgainst} from "./soundFit.ts"
import {type Move, partName, type PartSpec, restyleMoves, type Rule, type Template, templateText} from "./restyle.ts"

// The backend half of the bus (TAKEDO_API.md, "Overview"), one per connected page: claims, plans, chat, routing.
// Talks to the page's adapter for state (snapshot queries) and to apply plans.

const ClaimMs = 30000
// How long a snapshot or a look may take: the page answers in milliseconds, so this is a page that's stuck or gone.
const PageAnswerMs = 20000
const ReportWaitMs = 6000                  // how long a job's report waits for its staged edits to land or fail
const HistoryLines = 12
// How sure Jev must be of the member a message lands with, and of the control it merits (triage.ts).
const SureMember = 0.8, SureControl = 0.6
// Tweaks that are a matter of degree, each a dial's word (fastTweak, #tweakDial); the rest (an octave, half time, a fill) aren't.
const TweakDials: Partial<Record<string, string>> = {busier: "Busy", sparser: "Sparse", ghost_notes: "Ghost notes", swing_more: "Swing",
    straighten: "Straight", harder: "Punch", softer: "Soft", shorter: "Staccato", longer: "Legato"}
const Terminal: ReadonlyArray<Status["state"]> = ["applied", "dropped", "failed"]

// The knowledge base's folder (main.ts reads it the same way): style templates and the producer's rules live there.
const KnowledgeDir = process.env.KNOWLEDGE_DIR ?? "../knowledge"

export class Coordinator {
    readonly #send: (message: BackendToPage) => void
    readonly #gateway: Gateway
    readonly #catalog: Catalog
    readonly #log: SessionLog
    // count: the holder's claims on it not yet released (an agent's scripts share "project.script": the first to land
    // mustn't free it for the others still waiting).
    readonly #claims = new Map<string, { holder: Actor, until: number, count: number }>()
    readonly #queries = new Map<number, (snapshot: Snapshot | null) => void>()
    readonly #requests = new Map<string, (status: Status) => void>()
    readonly #looks = new Map<number, (result: { ok: boolean, value: string }) => void>()
    readonly #soundTab: SoundTab
    readonly #utility: Utility                                     // the workers' template: what they may do (may)
    readonly #workers = new Set<Utility>()                          // workers on a job now (assign), closed with the session
    readonly #team: ReadonlyArray<LlmMember>
    readonly #source: string
    readonly #captain: Captain
    // Style mix profiles waiting for their direction's parts to land: direction id → style (mixProfiles.ts).
    readonly #pendingMix = new Map<string, string>()
    // Job reports not yet told to the captain, and whether a turn to tell it is queued (several are told together).
    readonly #reports: Array<{ kind: "job_finished" | "job_failed" | "job_failed_later", text: string, direction?: Direction }> = []
    #reporting = false
    readonly #knowledge: Knowledge | null
    readonly #styles: StyleBook
    readonly #history: Array<{ from: string, text: string }> = []   // the chat so far, for messages that refer back
    #nextQuery = 0
    #project: string | null = null
    #opened = 0                                // counts projects opened: work waiting on one checks it's still open (#settled)
    #opening: string | undefined = undefined   // the page's id for this opening of the project (protocol.ts)
    readonly #notebooks: string
    #takes: Takes = new Takes(null)        // the open project's takes (takes.ts)
    #effectAsked: string | null = null                // the producer's latest message Jev judged one effect (#effectKnob)
    #landsWith: { message: string, judged: Triage } | null = null    // Jev's member and control for the latest message (landsWith)
    #addressed: { message: string, member: MemberName } | null = null  // the member the producer's latest message @named
    readonly #mixBefore = new Map<string, number>()    // each mix control's value before its latest change, latest last ("back")
    readonly #recentChanges: Array<{ t: number, pos: string, actor: string, label: string, from: unknown, to: unknown }> = []
    readonly #blending = new Map<string, Set<string>>()   // per dial: the requests its last move sent (#blend)
    #ledger: Ledger = new Ledger(null)      // the open project's activity ledger (ledger.ts)
    #notebook: Notebook | null = null       // the open project's
    #startKept = false                      // whether this session has kept the project's starting state
    #viewOpen = false
    // The session's mode (INTERACTION.md, "Modes"): picked by the producer before the chat opens; null until then.
    #mode: SessionMode | null = null
    readonly #changedBy = new Set<string>()      // jobs with an edit applied (board.ts, sameAs)
    #overview: "none" | "writing" | "done" = "none"   // for the open project; written once, refreshed on request
    #overviewLines: ReadonlyArray<{ label: string, text: string }> | null = null
    // The producer's own changes in openDAW (value changes, a gesture folded into one), in order, for the agents
    // (ARCHITECTURE.md, issue 1); cleared when another project opens.
    readonly #handChanges: Array<{ t: number, pos: string, ref: string, label: string, from: number, to: number }> = []
    // The team's shared state as data (board.ts); cleared when another project opens.
    readonly board: Board
    readonly #deck: ControlDeck
    #lastBeat: object | null = null                  // the page's last heartbeat (page/Meter.ts)

    // notebooks: the folder of agents' notebooks, one per project; source: the root of openDAW's source tree, for the
    // utility to read; knowledge: the knowledge base shared across projects (knowledge.ts), if it loaded.
    constructor(send: (message: BackendToPage) => void, gateway: Gateway, catalog: Catalog, log: SessionLog,
                notebooks: string, source: string, knowledge: Knowledge | null = null) {
        this.#send = send
        this.#gateway = gateway
        this.#catalog = catalog
        this.#log = log
        this.#notebooks = notebooks
        this.board = new Board(data => this.#log.write("board", data))
        const team = createTeam(catalog)
        this.#knowledge = knowledge
        const utility = new Utility(team, catalog, source, knowledge)
        this.#utility = utility
        this.#styles = new StyleBook(KnowledgeDir, knowledge, log)
        this.#soundTab = new SoundTab(knowledge, send, log, () => this.snapshot(), () => this.#notebook)
        this.#team = team
        this.#source = source
        this.#captain = new Captain(source)
        this.#deck = new ControlDeck(this, {log, send, captain: this.#captain, takes: () => this.#takes,
            blend: (ref, value) => this.#blend(ref, value), keepLanded: (ref, value) => this.#keepLanded(ref, value)})
    }

    get gateway(): Gateway {return this.#gateway}

    // The team's sessions end: another project opened, or the page went away. Workers on a job stop with them.
    close(): void {
        this.#utility.close()
        this.#workers.forEach(worker => worker.close())
        this.#workers.clear()
        this.#captain.close()
    }

    // The page went away: what waits on it gets its answer now (no project, the look failed), not never.
    disconnected(): void {
        this.close()
        this.#queries.forEach(answer => answer(null))
        this.#queries.clear()
        this.#looks.forEach(answer => answer({ok: false, value: "the page went away"}))
        this.#looks.clear()
    }

    // The session's mode, once the producer picked it (INTERACTION.md, "Modes").
    get mode(): SessionMode | null {return this.#mode}

    // The open project's notebook (notebook.ts); null with no project open.
    get notebook(): Notebook | null {return this.#notebook}

    // Tells the page who's on the team (the Team Lead first), for mentions and autocomplete. The utility isn't shown:
    // the producer sees its work as the Team Lead's (an alias; it keeps its own claims, attribution and log lines).
    start(): void {
        // The Team Lead is the captain itself; the members (team.ts) are the workers a piece lands with.
        this.#send({type: "team", aliases: {}, members: TeamList})
    }

    receive(message: PageToBackend): void {
        switch (message.type) {
            case "project": {
                const name = message.open ? (message.name ?? "untitled") : null
                // The team's sessions belong to one opening of a project: another project, or the same one opened anew,
                // starts them fresh (notebook.ts); a reconnect or a backend restart carries on.
                if (name !== this.#project || (message.opening !== undefined && message.opening !== this.#opening)) {
                    this.close()
                    this.#mode = null
                    this.#opened++
                    // What belonged to the project before: its waiting mixes, dials' moves, the latest message's judgements.
                    this.#pendingMix.clear()
                    this.#blending.clear()
                    this.#changedBy.clear()
                    this.#deck.idleSaid.clear()
                    this.#mixBefore.clear()
                    this.#effectAsked = null
                    this.#landsWith = null
                    this.#addressed = null
                }
                this.#project = name
                this.#opening = message.opening
                this.#notebook = this.#project === null ? null : new Notebook(this.#notebooks, this.#project, message.opening)
                this.board.open(this.#notebook?.boardFile ?? null)
                this.#takes = new Takes(this.#notebook?.takesFile ?? null)
                this.#ledger = new Ledger(this.#notebook?.ledgerFile ?? null, data => this.#log.write("activity", data))
                this.#handChanges.length = 0
                this.#deck.muted.clear()
                this.#startKept = false
                this.#overview = "none"
                this.#overviewLines = null
                this.#log.write("project", {open: message.open, name: message.name})
                this.#deck.moved.clear()
                this.#deck.sendControls()
                if (this.#notebook !== null) {void this.#starterControls().catch(error => this.#log.write("error", {where: "starter_controls", error: String(error)}))}
                this.#maybeOverview()
                // A message the backend was restarted in the middle of, picked back up.
                if (this.#notebook !== null) {
                    this.#captain.recover(this).catch(error => this.say("agent:team_lead", `Something went wrong: ${String(error)}`))
                }
                return
            }
            case "view":
                this.#viewOpen = message.open
                this.#log.write("view", {open: message.open})
                this.#maybeOverview()
                return
            case "mode":
                if (message.mode !== this.#mode) {this.#log.write("mode", {mode: message.mode})}
                this.#mode = message.mode
                return
            case "overview":
                if (this.#overview !== "writing") {this.#writeOverview()}
                return
            case "chat":
                this.#chat(message.text).catch(error => {
                    this.say("agent:team_lead", `Something went wrong: ${String(error)}`)
                })
                return
            case "control":
                this.#deck.control(message.ref, message.value)
                return
            case "control_done":
                void this.#deck.controlDone(message.ref, message.keep).catch(error => this.#log.write("error", {where: "control_done", error: String(error)}))
                return
            case "library":
            case "audition":
            case "drum_audition":
            case "drum_set":
            case "library_set":
                this.#soundTab.receive(message)
                return
            case "waiting": {
                const {coming, lost} = this.board.reconcile(message.requests)
                // Workers' sessions don't outlive the backend: a job still running was cut off.
                this.#captain.reconciled(coming, lost, this.board.loseRunning())
                return
            }
            case "result":
                this.#queries.get(message.id)?.(message.snapshot)
                this.#queries.delete(message.id)
                return
            case "status":
                this.#log.write("status", message.status)
                this.board.status(message.status)
                this.#requests.get(message.status.request)?.(message.status)
                if (Terminal.includes(message.status.state)) {this.#requests.delete(message.status.request)}
                return
            case "change":
                this.#change(message.event)
                return
            case "looked":
                this.#looks.get(message.id)?.({ok: message.ok, value: message.value})
                this.#looks.delete(message.id)
                return
            case "heartbeat": {
                const {type: _, ...beat} = message
                this.#log.write("heartbeat", beat)
                this.#lastBeat = beat
                return
            }
            case "engine_health": {
                // With what came just before: the last changes, by hand or by agents (the session's riding of a tremolo).
                const recent = this.#recentChanges.slice(-12)
                this.#log.write("engine", {health: message.state, detail: message.detail, recent, beat: this.#lastBeat})
                if (message.state === "recovered" || message.state === "page_error" || message.state === "overload") {return}
                const text = message.state === "crashed" ? "The audio engine crashed (openDAW is asking to restart it)."
                    : "The audio engine has stalled: the playhead stopped while playing."
                this.say("agent:team_lead", `${text} The last changes before it: ${recent.slice(-4).map(change => `${change.label} ${change.from} → ${change.to} (${change.actor.replace("agent:", "")})`).join("; ") || "none"}.`)
                this.#captain.notice(`${text} ${message.detail}`)
                return
            }
            case "engine": {
                this.#log.write("engine", {undone: message.undone})
                const text = message.undone === null
                    ? "The audio engine crashed and is restarting. No recent change of ours was the latest, so nothing was undone."
                    : `The audio engine crashed and is restarting. I undid my last change ("${message.undone}"), the likely cause.`
                this.say("agent:team_lead", text)
                this.#captain.notice(text)
                return
            }
        }
    }

    // ---------- for members ----------

    snapshot(detail: Detail = "outline"): Promise<Snapshot | null> {
        const id = ++this.#nextQuery
        return new Promise(resolve => {
            // A page that doesn't answer (busy, gone) counts as no project, so no caller waits for ever.
            const timer = setTimeout(() => {
                this.#queries.delete(id)
                this.#log.write("query", {id, detail, timed_out: PageAnswerMs})
                resolve(null)
            }, PageAnswerMs)
            this.#queries.set(id, snapshot => {
                clearTimeout(timer)
                if (snapshot !== null) {this.#log.seen(snapshot.at.seq)}
                resolve(snapshot)
            })
            this.#send({type: "query", id, query: "snapshot", detail})
        })
    }

    // Runs read-only JavaScript in the page (the open path's look); resolves with its JSON result or its error.
    look(agent: Actor, code: string): Promise<{ ok: boolean, value: string }> {
        const id = ++this.#nextQuery
        this.#log.write("look", {agent, code})
        return new Promise(resolve => {
            const timer = setTimeout(() => this.#looks.get(id)?.({ok: false, value: `no answer from the page in ${PageAnswerMs / 1000} s`}), PageAnswerMs)
            this.#looks.set(id, result => {
                clearTimeout(timer)
                this.#looks.delete(id)
                this.#log.write("look", {agent, ok: result.ok, value: result.value.slice(0, 500)})
                resolve(result)
            })
            this.#send({type: "look", id, code})
        })
    }

    // Claims are locks (TAKEDO_API.md, "Team"): granted one at a time; the first wins, others get the holder.
    claim(agent: Actor, refs: ReadonlyArray<string>, reason: string): { ok: true } | { ok: false, holder: Actor } {
        const now = Date.now()
        for (const ref of refs) {
            const claim = this.#claims.get(ref)
            if (claim !== undefined && claim.until > now && claim.holder !== agent) {return {ok: false, holder: claim.holder}}
        }
        refs.forEach(ref => {
            const held = this.#claims.get(ref)
            const count = held !== undefined && held.holder === agent && held.until > now ? held.count + 1 : 1
            this.#claims.set(ref, {holder: agent, until: now + ClaimMs, count})
        })
        this.#log.write("claim", {agent, refs, reason, until: now + ClaimMs})
        return {ok: true}
    }

    release(agent: Actor, refs: ReadonlyArray<string>): void {
        refs.forEach(ref => {
            const held = this.#claims.get(ref)
            if (held?.holder !== agent) {return}
            if (held.count > 1) {this.#claims.set(ref, {...held, count: held.count - 1})} else {this.#claims.delete(ref)}
        })
        this.#log.write("claim", {agent, refs, released: true})
    }

    // Sends a plan to the adapter; resolves with its terminal status. Requires the plan to be in the agent's area
    // (TAKEDO_API.md, "Team") and the agent's claim on its target.
    // step: the board's step it carries out, if any (board.ts), linked to the request. activity: the direction (and
    // piece) it belongs to, for the ledger (a board step says its own); what it changes is recorded once it lands.
    request(agent: Actor, plan: Plan, when: When, seq: number, reason: string,
            onStatus: (status: Status) => void = () => {}, step?: string, activity?: Activity,
            decided: Decided = {by: "model"}): Promise<Status> {
        const id = randomUUID()
        if (step !== undefined) {this.board.link(step, id)}
        const staged = step === undefined ? null : this.board.step(step)
        const belongs: Activity | undefined = activity ?? (staged === null ? undefined
            : {direction: staged.direction, ...(staged.job !== undefined ? {job: staged.job} : {}), step: staged.id})
        // A worker runs as the member its piece landed with (team.ts): as free as the utility.
        const allowed = agent === this.#captain.agent ? this.#captain.may(plan) : memberOf(agent) !== null || (agent === this.#utility.agent && this.#utility.may(plan))
        if (!allowed) {
            const status: Status = {request: id, t: Date.now(), pos: "", state: "failed", reason: "not_allowed",
                detail: `${plan.op} on ${target(plan)} is outside ${agent}'s area`}
            this.#log.write("status", status)
            return Promise.resolve(status)
        }
        const claim = this.#claims.get(target(plan))
        if (claim === undefined || claim.holder !== agent || claim.until <= Date.now()) {
            const status: Status = {request: id, t: Date.now(), pos: "", state: "failed", reason: "conflict",
                detail: claim === undefined ? "not claimed" : `held by ${claim.holder}`}
            this.#log.write("status", status)
            return Promise.resolve(status)
        }
        const request: Apply = {id, from: agent, plan, when, seq, reason, decided}
        return this.#keepStart().then(() => new Promise<Status>(resolve => {
            this.#log.write("request", request)
            this.#requests.set(id, status => {
                onStatus(status)
                if (status.state === "applied") {
                    if (belongs?.job !== undefined) {this.#changedBy.add(belongs.job)}
                    this.#recordActivity(request, status, belongs)
                    void this.#effectKnob(request, status, belongs)
                    if (request.plan.op === "remove_effect") {this.#deck.dropKnobs(request.plan.ref)}
                }
                if (Terminal.includes(status.state)) {resolve(status)}
            })
            this.#send({type: "apply", request})
        }))
    }

    // The project's facts, in the notebook the first time a message needs them (notebook.ts): the
    // key and each part's register from the notes as they stand (analysis.ts), tempo and meter, and the overview once
    // written. Listed with every message, so no task guesses them. Recorded once, so the agents' own notes can't shift
    // the key; an entry an agent rewrote (it has no recorded_by) is left alone.
    async #keepFacts(): Promise<void> {
        const notebook = this.#notebook
        if (notebook === null || notebook.get("facts") !== null) {return}
        const snapshot = await this.snapshot("full")
        if (snapshot === null) {return}
        const {key, parts} = analyse(snapshot)
        const described = snapshot.tracks.map(track => {
            const part = parts[track.ref]
            if (part === undefined) {return `${track.name} (${track.ref}): no notes`}
            if (isDrums(track)) {return `${track.name} (${track.ref}): drums`}
            const pitches = track.regions.flatMap(region => region.notes ?? []).map(([, pitch]) => pitch)
            const low = isBassLine(pitches)   // nothing above openDAW's C3 (MIDI 60)
            // MIDI numbers beside the names: openDAW names C3 = MIDI 60, a model's habit is C4 = 60, and a worker asked
            // for "A1 to A2" wrote it an octave low (2026-11-23).
            return `${track.name} (${track.ref}): ${part.register?.low}–${part.register?.high} (MIDI ${Math.min(...pitches)}–${Math.max(...pitches)})${low ? ", the bass register" : ""}`
        })
        // Each part's role, for code that picks parts (the knowledge route): from the notes, as described above.
        const roles: Record<string, PartRole> = Object.fromEntries(snapshot.tracks.map(track => {
            const pitches = track.regions.flatMap(region => region.notes ?? []).map(([, pitch]) => pitch)
            return [track.ref, pitches.length === 0 ? "empty" : isDrums(track) ? "drums" : isBassLine(pitches) ? "bass" : "pitched"]
        }))
        const keyText = key === null ? "unknown (too few notes)" : `${key.tonic} ${key.mode}`
        const value = {recorded_by: "takedo", from: "the project as it was when the agents first worked on it",
            key: key === null ? null : {...key, said: keyText}, tempo: snapshot.timeline.bpm,
            meter: snapshot.timeline.signature.join("/"), parts: described, roles, overview: this.#overviewLines}
        notebook.set("facts", "state", `Key ${keyText}${key === null ? "" : " (from the notes)"}; ${snapshot.timeline.bpm} BPM, ` +
            `${value.meter}; ${described.join("; ")}. Use these; if the producer says otherwise, rewrite this entry.`, JSON.stringify(value))
    }

    // The overview's lines join the facts recorded by code (not an entry an agent rewrote).
    #factsOverview(lines: ReadonlyArray<{ label: string, text: string }>): void {
        this.#overviewLines = lines
        const entry = this.#notebook?.get("facts") ?? null
        if (entry === null) {return}
        const value = JSON.parse(entry.value)
        if (value.recorded_by !== "takedo") {return}
        this.#notebook!.set("facts", entry.kind, entry.summary, JSON.stringify({...value, overview: lines}))
    }

    // Before the agents' first edit in a session: the whole project, notes included, as it was, in the notebook.
    async #keepStart(): Promise<void> {
        const notebook = this.#notebook
        if (this.#startKept || notebook === null) {return}
        this.#startKept = true
        const snapshot = await this.snapshot("full")
        if (snapshot === null) {return}
        notebook.set("start", "state", `The whole project before the agents' first edit this session (${new Date().toISOString()}): ` +
            `${snapshot.tracks.length} tracks at ${snapshot.timeline.bpm} BPM. A snapshot, notes included.`, JSON.stringify(snapshot))
    }

    say(agent: Actor, text: string): void {
        const line = {id: randomUUID(), t: Date.now(), from: agent, to: "user" as Actor, text}
        this.#remember(agent, text)
        this.#log.write("chat", line)
        this.#send({type: "chat", line})
    }

    card(card: MemberCard): void {
        this.#log.write("card", card)
        this.#send({type: "card", card})
    }

    // A line in the session log, for members' own events.
    event(type: LogType, data: object): void {this.#log.write(type, data)}

    modelLog(): ModelLog {return entry => this.#log.write("model", entry)}

    // Whether the producer said these words in this session (a learned rule quotes them; parts joined by " / ").
    producerSaid(words: string): boolean {
        const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
        const said = this.#history.filter(line => line.from === "user").map(line => plain(line.text))
        const parts = words.split(/\s*(?:\/|→)\s*/).map(plain).filter(part => part !== "")
        return parts.length > 0 && parts.every(part => said.some(line => line.includes(part)))
    }

    // Agents' lines as the producer sees them (the utility as the Team Lead).
    #remember(from: Actor, text: string): void {
        this.#history.push({from: from === "agent:utility" ? "team_lead" : from.replace("agent:", ""), text})
        this.#history.splice(0, this.#history.length - HistoryLines)
    }

    // Takes back steps that haven't landed (board.ts, Board.cancel), on the page too.
    cancel(ids: ReadonlyArray<string> | "all"): string {
        const {cancelled, requests, missed, jobs} = this.board.cancel(ids)
        requests.forEach(request => this.#send({type: "cancel", request}))
        const stopped = jobs.length > 0 ? ` Stopped ${jobs.map(job => job.id).join(", ")}: nothing more of ${jobs.length > 1 ? "theirs" : "its"} will be staged.` : ""
        if (cancelled.length === 0) {return `${stopped === "" ? "Nothing cancelled" : stopped.trim()}${missed.length > 0 ? ` Not found, or landed already: ${missed.join(", ")}.` : stopped === "" ? ": nothing is waiting." : ""}`}
        return `Cancelled ${cancelled.length}: ${cancelled.map(step => `${step.says} (bar ${step.bar})`).join("; ")}.${stopped}` +
            `${missed.length > 0 ? ` Not found (or landed already): ${missed.join(", ")}.` : ""} What has landed stays.`
    }

    // ---------- controls ----------
    // ---------- controls (controls.ts) ----------

    controls(): Control[] {return this.#deck.controls()}
    offerControl(owner: Actor, offered: Omit<Control, "owner">): string {return this.#deck.offerControl(owner, offered)}
    removeControl(owner: Actor, ref: string): string {return this.#deck.removeControl(owner, ref)}
    setTransition(owner: Actor, ref: string, track: string, transition: "handover" | "crossfade"): string {
        return this.#deck.setTransition(owner, ref, track, transition)
    }


    // ---------- the activity ledger (ledger.ts) ----------

    get ledger(): Ledger {return this.#ledger}

    #recordActivity(request: Apply, status: Status, activity: Activity | undefined): void {
        const touched = touchedBy(request.plan, status)
        const entry = {request: request.id, t: status.t, agent: request.from, direction: activity?.direction ?? "unknown",
            ...(activity?.job !== undefined ? {job: activity.job} : {}), ...(activity?.step !== undefined ? {step: activity.step} : {}),
            says: request.plan.op === "script" ? request.plan.description : status.result?.label ?? request.plan.op, op: request.plan.op, touched}
        if (this.#ledger.record(entry)) {this.#log.write("activity", entry)}
        // A part just made gets its strip, once its maker's other edits (its level, its notes) have had a moment.
        const made = status.state === "applied" ? touched.tracks.filter(track => track.change === "added").map(track => track.ref) : []
        if (made.length > 0) {
            setTimeout(() => void this.snapshot("full").then(now => now === null ? 0
                : this.#addStrips(now.tracks.filter(track => made.includes(track.ref)))).catch(error => this.#log.write("strip", {error: String(error)})), 3000)
        }
    }

    // ---------- takes (takes.ts) ----------

    takeLines(): string[] {return this.#takes.lines()}

    // The project as it is now, kept under a dial's position. before: a snapshot taken earlier (a direction's start).
    async keepTake(control: string, value: number, label: string, before?: Promise<Snapshot | null>): Promise<string | null> {
        const snapshot = await (before ?? this.snapshot("full"))
        if (snapshot === null || snapshot.detail !== "full") {return null}
        const take = this.#takes.keep(control, value, label, snapshot)
        this.#log.write("take", {id: take.id, control, value, label})
        this.#deck.sendControls()        // its moves may now glide by code (⚡)
        return take.id
    }

    // A dial moved: if its direction's work has all landed (nothing coming, no job running), the project is that
    // direction at the dial's old position, kept as a take before the Team Lead acts on the move.

    async #keepLanded(ref: string, value: number): Promise<void> {
        // Only a position past the dial's two ends: one between them is a blend of the two, not a version of its own.
        const ends = this.#takes.ends(ref)
        if (ends !== null && value > ends.lo.value + Edge && value < ends.hi.value - Edge) {return}
        if (this.board.busy()) {return}
        await this.keepTake(ref, value, "its direction's work, landed")
    }

    // Writes a take back, gliding over RecallBars bars from the next bar line (takes.ts): what the take's dial's own
    // directions changed since it (the ledger's scope), not other dials' or messages' work. The agent's own edits, so
    // they're undoable. Answers once they're sent; a failure later is logged and said.
    async recallTake(agent: Actor, id: string, reason: string, direction?: string): Promise<string> {
        const activity: Activity | undefined = direction === undefined ? undefined : {direction}
        const take = this.#takes.get(id)
        if (take === null) {return `Not done: no take ${id} (takes: ${this.#takes.lines().join("; ") || "none"}).`}
        const now = await this.snapshot("full")
        if (now === null) {return "Not done: no project is open."}
        const recall = recallOf(take.snapshot, now, scopeOf(take, this.#ledger.entries(), this.#ledger.directionsOf(take.control)))
        const conflicts = recall.conflicts.length === 0 ? "" : ` Not brought back, because another direction changed them too since: ` +
            `${recall.conflicts.join(", ")}'s notes. To take this dial's part out of them, assign a piece for each (notes): its notes ` +
            `as they are now, without what this dial's direction did to them, at the dial's new position.`
        if (recall.scripts.length === 0 && recall.values.length === 0) {return `Nothing to bring back for this dial: what it changed since take ${id} is as the take has it, or someone else's now.${conflicts}`}
        const says = await this.#sendRecall(agent, recall, now, `recall take ${id}`, reason, activity)
        return `Recalling take ${id} over the next ${RecallBars} bars, only what this dial's directions changed: ${says.join(", ")}.` +
            (recall.missing.length > 0 ? ` Can't bring back: ${recall.missing.join(", ")}.` : "") + conflicts
    }

    // A dial moved between its two takes: the project f of the way from one to the other (blend.ts), glided to as a
    // recall, by code (no Team Lead turn). What a move before it sent and hasn't landed yet is taken back first.
    async #blend(ref: string, value: number): Promise<void> {
        const ends = this.#takes.ends(ref), captain = this.#captain
        const now = await this.snapshot("full")
        if (ends === null || now === null) {return}
        this.#blending.get(ref)?.forEach(request => this.#send({type: "cancel", request}))
        const sent = new Set<string>()
        this.#blending.set(ref, sent)
        const {lo, hi} = ends
        const f = Math.min(1, Math.max(0, (value - lo.value) / (hi.value - lo.value)))
        const blend = blendOf(lo.snapshot, hi.snapshot, f, now, this.controls().find(control => control.ref === ref)?.transitions ?? {})
        const scope = scopeOf(lo.t < hi.t ? lo : hi, this.#ledger.entries(), this.#ledger.directionsOf(ref))
        // Also what the blend governs (a leaving part's notes it morphs), and everything on a track the dial's work made.
        const made = (key: string) => {
            const track = /^(?:value|notes|regions|switch|effect) (t\d+)/.exec(key)?.[1]
            return track !== undefined && scope.owns(`track ${track}`)
        }
        const wide: Scope = {owns: key => scope.owns(key) || blend.governs.has(key) || made(key), value: scope.value, shared: scope.shared}
        const recall = recallOf(blend.target, now, wide)
        const direction = this.#ledger.directionsOf(ref).at(-1)
        const says = recall.scripts.length === 0 && recall.values.length === 0 ? []
            : await this.#sendRecall(this.controls().find(control => control.ref === ref)?.owner ?? captain.agent, recall, now, `dial ${ref} to ${value.toFixed(2)}`, `dial ${ref}`,
                direction === undefined ? undefined : {direction}, request => sent.add(request))
        this.#log.write("blend", {ref, value, f, from: lo.id, to: hi.id, says: [...blend.says, ...says], conflicts: recall.conflicts})
    }

    // Sends a recall's edits, each on its bar from the next bar line; answers with what they'll do once they're sent.
    async #sendRecall(agent: Actor, recall: Recall, now: Snapshot, label: string, reason: string, activity: Activity | undefined,
                      sent: (request: string) => void = () => {}): Promise<string[]> {
        const track = (status: Status) => {if (status.state === "scheduled" || status.state === "queued") {sent(status.request)}}
        const from = {position: now.playback.position, played: now.playback.played}
        const at = (bar: number): When => ({at: "bar", bar, from})
        await Promise.all(recall.first.map(({ref, to}) => performStep(this, agent, {plan: {op: "set", ref, to}, when: {at: "asap"}, says: "", activity, decided: {by: "code"}}, reason)))
        const scripts = recall.scripts.map(async ({bar, code, says}) => {
            const claimed = this.claim(agent, ["project.script"], reason)
            if (!claimed.ok) {return `${says || "a stage"}: not done, ${claimed.holder.replace("agent:", "")} is running a script`}
            try {
                const status = await this.request(agent, {op: "script", code, description: `${label}, bar ${bar} of ${RecallBars}`}, at(bar), now.at.seq, reason,
                    track, undefined, activity, {by: "code"})
                return status.state === "applied" ? says : `${says || `bar ${bar}`}: not done (${status.reason}: ${status.detail ?? ""})`
            } finally {
                this.release(agent, ["project.script"])
            }
        })
        const values = recall.values.map(({ref, to, beats, bar, says}) =>
            performStep(this, agent, {plan: beats > 0 ? {op: "ramp", ref, to, beats} : {op: "set", ref, to}, when: at(bar), says, activity, decided: {by: "code"}}, reason, track))
        const all = Promise.all([...scripts, ...values]).then(results => {
            const failed = results.filter(result => notDone(result))
            this.#log.write("take", {recalled: label, scripts: recall.scripts.length, values: recall.values.length, failed})
            const real = failed.filter(result => !/cancelled/.test(result))
            if (real.length > 0) {this.say(agent, `Part of bringing that version back didn't land: ${real.join("; ")}.`)}
        })
        void all
        return [...recall.scripts.map(script => script.says), ...recall.values.map(value => value.says)].filter(text => text !== "")
    }

    // ---------- chat and routing ----------

    // Every message goes to the captain (the Team Lead), with or without "@team_lead" in front.
    async #chat(text: string): Promise<void> {
        const line = {id: randomUUID(), t: Date.now(), from: "user" as Actor, text}
        const history = this.#history.slice(-HistoryLines)
        this.#remember("user", text)
        this.#log.write("chat", line)
        this.#send({type: "chat", line})
        const mention = /^@(\w+)\s*/.exec(text)
        const named = mention === null ? null : mention[1]
        const addressed = named === null ? null : MemberNames.find(member => member === named.toLowerCase()) ?? null
        if (named !== null && named !== "team_lead" && addressed === null) {
            return this.say("agent:team_lead", `There's no @${named} on the team: ${["team_lead", ...MemberNames].map(name => `@${name}`).join(", ")}.`)
        }
        const message = mention === null ? text : text.slice(mention[0].length)
        // "@performer looser": the producer named who it lands with (team.ts); the Team Lead hands it to them.
        this.#addressed = addressed === null ? null : {message, member: addressed}
        if (this.#project === null) {return this.say("agent:team_lead", "Open a project first.")}
        const snapshot = await this.snapshot()
        if (snapshot === null) {return this.say("agent:team_lead", "Open a project first.")}
        if (await this.#fastPath(message, snapshot, history)) {return}
        await this.#keepFacts()
        return this.#captain.handle(this, {kind: "producer_message", text: message, history}, snapshot)
    }

    // Jev in front of the Team Lead (triage.ts, fastpath.ts): one mixer move it's sure of is done by code at once, the
    // reply from the Team Lead's name; the exchange is noticed to the Team Lead, so its next turn sees it.
    // Anything else, or Jev unavailable, goes to the Team Lead as before.
    async #fastPath(message: string, snapshot: Snapshot, history: Line[]): Promise<boolean> {
        if (!this.#gateway.available("fast_path")) {return false}
        const full = await this.snapshot("full")
        const judged = await triage(this.#gateway, this.modelLog(), triageState(full ?? snapshot), message, history).catch(error => {
            this.#log.write("error", {where: "triage", error: String(error)})
            return null
        })
        if (judged === null) {return false}
        this.#landsWith = {message, judged}
        if (judged.path === "effect" && judged.pathP >= SurePath) {this.#effectAsked = message}
        const mixed = fastMix(judged, message, snapshot, Object.fromEntries(this.#mixBefore))
        const effected = mixed ?? fastEffect(judged, message, full ?? snapshot)
        // A tone on the part's strip EQ (strips.ts), the sound designer's.
        const toned = effected === null ? fastTone(judged, message, full ?? snapshot) : null
        const single = effected ?? toned
        const fast = single !== null ? {steps: [single.step, ...single.also ?? []], says: single.says}
            : full === null ? null : fastTweak(judged, message, full, (call, args) => this.#knowledge?.script(call, args) ?? null)
        this.#log.write("triage", {message, ...judged, fast: fast !== null})
        if (fast === null) {return false}
        // A mixer move (a level, pan or mute) is always the mix engineer's (the producer, 2026-12-04); a tone the sound
        // designer's; an effect its member's (#effectMember); a tweak the member Jev is sure it lands with (a swing: the performer).
        const member = this.landsWith(message)?.member
        const agent: Actor = toned !== null ? memberActor("sound_designer")
            : mixed !== null ? memberActor("mix_engineer")
            : single !== null ? memberActor(this.#effectMember(message, judged.effect))
            : member !== undefined && (MemberNames as readonly string[]).includes(member) ? memberActor(member as MemberName) : "agent:team_lead"
        this.say(agent, fast.says)
        // The Team Lead's session never saw this exchange (its conversation is only its own turns), so a follow-up
        // ("more", "again", "too much") would reach it without what it follows (2026-12-03, session 04ff53b7: "turn the
        // piano down" done here, then "more" read as more chords).
        this.#captain.notice(`The producer said "${message}" and code did it at once, in ${agent.replace("agent:", "")}'s name: "${fast.says}". A follow-up ("more", "again", "less", "too much") continues this.`)
        // Its own direction on the board, so the edit is owned (the ledger) and an effect it adds gets its knob (#effectKnob).
        const direction = this.board.direction(message)
        if (single === null && full !== null) {void this.#tweakDial(agent, judged, message, full, direction.id).catch(error => this.#log.write("tweak_dial", {error: String(error)}))}
        for (const step of fast.steps) {
            void performStep(this, agent, {...step, decided: {by: "jev", ms: judged.ms}, activity: {direction: direction.id}}, message).then(result => {
                if (notDone(result)) {this.say(agent, `That didn't land: ${result.replace(/^.*?: not done/, "not done")}.`)}
            }, error => this.say(agent, `That didn't land: ${String(error)}.`))
        }
        // A strip device moved (an EQ's tone, a compressor's squash) gets its panel on the mover's card, to ride from there.
        const panel = single?.panel
        if (panel !== undefined) {
            const tempo = snapshot.timeline.bpm
            setTimeout(() => void this.#offerPanel(agent, panel).catch(error => this.#log.write("tweak_dial", {error: String(error)})), 3 * 60000 / tempo)
        }
        return true
    }

    // ---------- jobs (the captain's workers) ----------

    // A dial for a tweak of a part's notes done by code (fastTweak), on the card of the member it landed with, when Jev
    // says the direction merits one (2026-11-26, the producer: members offer controls for tuning their directions; not
    // every direction gets one). Its 0 is the project before the tweak, kept as a take; it sits where the tweak lands, so
    // its first move keeps that as the other take and moves between them glide by code, no model turn (#control).
    async #tweakDial(agent: Actor, judged: Triage, message: string, before: Snapshot, direction: string): Promise<void> {
        const word = TweakDials[judged.tweak]
        const track = before.tracks.find(candidate => candidate.ref === judged.part)
        if (word === undefined || track === undefined || memberOf(agent) === null || ["none", undefined].includes(this.landsWith(message)?.control)) {return}
        const ref = `c:${judged.tweak}_${track.ref}`
        if (this.controls().some(control => control.ref === ref)) {return}
        // The part's starter swing dial gives way to this one (a twin otherwise, on the same card).
        if (judged.tweak === "swing_more" || judged.tweak === "straighten") {this.removeControl(this.#captain.agent, `${Starter}${track.ref}_swing`)}
        const value = Math.min(0.85, 0.4 + 0.15 * Math.round(judged.amount))
        const said = this.offerControl(agent, {ref, kind: "intent", widget: "dial", label: `${word}: ${track.name}`.slice(0, 30),
            low: "as it was", high: `more ${word.toLowerCase()}`.slice(0, 30), meaning: `How ${word.toLowerCase()} the ${track.name} plays: ${Tweaks[judged.tweak as keyof typeof Tweaks]}`, value})
        if (!said.startsWith(Offered)) {return this.#log.write("tweak_dial", {ref, said})}
        this.ledger.dial(ref, direction)
        await this.keepTake(ref, 0, "the project before this direction", Promise.resolve(before))
        this.say(agent, `There's a ${word.toLowerCase()} dial for the ${track.name} on my card.`)
    }

    // Jev's guess at who a message lands with and the control it merits (triage.ts), for the Team Lead's turn on it;
    // given only when Jev is sure enough of the member (members-bench: at p >= 0.8, 74% of messages with 1 wrong in 85).
    // The control is Jev's when it's sure; when it isn't, the member's own call ("unsure"), never a silent none
    // (2026-11-26, the producer's session: "vintage effects on master" and "sparse lead melody" were the mix engineer's
    // and the composer's, Jev unsure of the control, and no member offered one).
    landsWith(message: string): { member: string, control: string, its_controls?: string } | null {
        const landed = this.#landsWith
        const addressed = this.#addressed?.message === message ? this.#addressed.member : null
        const judged = landed?.message === message ? landed.judged : null
        const member = addressed ?? (judged !== null && judged.memberP >= SureMember ? judged.member : null)
        if (member === null) {return null}
        if (member === "none") {return {member, control: "none"}}
        const control = judged === null || judged.controlP < SureControl ? "unsure" : judged.control
        return {member, control, ...((MemberNames as readonly string[]).includes(member) ? {its_controls: Members[member as MemberName].controls} : {})}
    }

    // Hands a piece of a direction to a fresh worker (the utility in job mode), which runs at once, alongside any
    // others; its timed steps join the direction's plan from the same anchor. Its report goes to the captain.
    assign(direction: Direction, anchor: Anchor | null, task: Piece): string {
        const piece = pieceLine(task)
        const same = this.board.sameAs(direction.id, task)
        if (same !== undefined) {
            return `Not started: ${same.id} ${same.state === "running" ? "is making" : "made"} this change (${same.piece})` +
                `${same.summary !== undefined ? `; it reported: ${same.summary}` : ""}. Its edits are its own: a second job would add ` +
                "a second part on top. To change what it made, give a piece on the track it made (its ref from the project), saying what to change."
        }
        const job = this.board.job(direction.id, piece, task)
        const worker = new Utility(this.#team, this.#catalog, this.#source, this.#knowledge, task.member ?? null)
        this.#workers.add(worker)
        void (async () => {
            const snapshot = await this.snapshot()
            if (snapshot === null) {throw new Error("no project is open")}
            return worker.job(this, {id: job.id, piece, task, message: direction.text, direction, anchor}, snapshot)
                .finally(() => this.#workers.delete(worker))
        })().then(async report => {
            this.board.jobDone(job.id, "done", report, this.#changedBy.has(job.id) || this.board.staged(direction.id).some(step => step.job === job.id))
            // Its staged edits go out now; the report waits a little for them, so it carries what was refused (2026-12-03,
            // session bd682b90: 32 crush jumps refused at once, and the Team Lead, told only the worker's "staged 32 jumps",
            // said they were in). Ones landing bars later are reported if they fail (jobLate).
            const sent = await this.#sendJob(worker, direction, anchor, job.id)
            if (sent !== null) {await Promise.race([sent.settled, new Promise(resolve => setTimeout(resolve, ReportWaitMs))])}
            const failed = sent?.late.splice(0).map(line => line.replace(/\.+$/, "")) ?? []
            this.#report({kind: "job_finished", text: `${job.id} (${piece}): ${report}` +
                (failed.length > 0 ? `\nNOT DONE, after it reported (say so; don't call these done): ${failed.join("; ")}` : ""), direction})
        }, async error => {
            this.board.jobDone(job.id, "failed", String(error))
            await this.#sendJob(worker, direction, anchor, job.id)
            this.#report({kind: "job_failed", text: `${job.id} (${piece}): stopped with an error: ${String(error)}`, direction})
        }).catch(error => this.#log.write("board", {event: "job_report_failed", job: job.id, error: String(error)}))
        return `Started ${job.id}. Its report comes back as job_finished.`
    }

    // The parts playing whose sound isn't for a style (soundFit.ts), for the Team Lead's style turns.
    soundsAgainst(style: Genre, snapshot: Snapshot): string[] {
        return soundsAgainst(style, snapshot, this.#catalog, this.#knowledge?.library ?? null)
    }

    // The style templates and the producer's rules (styleBook.ts).
    templates(): Map<string, Template> {return this.#styles.templates()}
    rules(styles: ReadonlyArray<string>): Rule[] {return this.#styles.rules(styles)}
    learn(rule: Rule, part: Partial<PartSpec> | null): Promise<string> {
        return this.#styles.learn(rule, part, this.#project?.startsWith("scenario-") === true, () => this.snapshot("full"))
    }

    // A style direction by its template (restyle.ts): the parts by code, each new one handed over (drums) or crossfaded
    // over the bars given while the old fades out and is parked; the tempo as a worker's piece with an exact goal; the
    // style's space and effects (the master's included) by code once its parts are in. Answers what it does at once; the edits land in the background.
    async restyle(direction: Direction, anchor: Anchor | null, style: string, overBars: number, leaveOut: ReadonlyArray<string> = []): Promise<string> {
        const templates = this.templates(), template = templates.get(style), rules = this.rules([style])
        if (template === undefined) {return `Not done: no template for ${style}; there are ${[...templates.keys()].join(", ")}.`}
        if (this.#knowledge === null) {return "Not done: no knowledge base."}
        const snapshot = await this.snapshot("full")
        if (snapshot === null) {return "Not done: no project open."}
        const made = restyleMoves(template, snapshot, this.#knowledge, this.#catalog, overBars > 0, leaveOut)
        if (typeof made === "string") {return `Not done: ${made}`}
        const beats = Math.max(0, overBars) * snapshot.timeline.signature[0]
        void Promise.all(made.moves.map(move => this.#move(direction, move, beats)))
            .then(results => this.#log.write("board", {event: "restyle", style, direction: direction.id, results}))
            .then(() => this.#styleControls(direction, snapshot, made.moves))
            .catch(error => this.#log.write("error", {where: "style_controls", error: String(error)}))
        const [low, high] = template.tempo, bpm = snapshot.timeline.bpm
        const tempo = bpm < low ? low : bpm > high ? high : null
        if (made.moves.length === 0 && tempo === null) {
            return `Everything is the ${style} template already: ${made.left.join("; ")}. Nothing assigned.\nThe template:\n${templateText(template, rules)}`
        }
        const pieces: Piece[] = [
            ...(tempo === null ? [] : [{kind: "tempo" as const, member: "conductor" as const, tracks: [], goal: `The tempo glides from ${Math.round(bpm)} to ${tempo} BPM.`,
                from_bar: 0, to_bar: overBars, steps: overBars > 0 ? 4 : 1, keep: ""}])
        ]
        const assigned = pieces.map(piece => this.assign(direction, anchor, piece))
        const mix = this.styleMix(direction, style)
        return [`The ${style} template, by code: ${made.moves.map(move => `${move.old === null ? "new" : `${move.old.ref} ${move.old.name} →`} ${move.says}`).join("; ") || "no part to change"}.`,
            ...(made.left.length > 0 ? [`Left as they are: ${made.left.join("; ")}.`] : []),
            ...assigned, mix, `The template:\n${templateText(template, rules)}`].filter(line => line !== "").join("\n")
    }

    // Each part's strip (strips.ts), added by code as the mix engineer's, one track at a time: what was added.
    async #addStrips(tracks: ReadonlyArray<Track>): Promise<number> {
        let added = 0
        for (const track of tracks) {
            for (const plan of stripPlans(track)) {
                const says = plan.op === "script" ? plan.description : `${plan.op === "add_effect" ? plan.device === "Revamp" ? "EQ" : plan.device : ""} on ${track.name}, flat`
                const result = await performStep(this, "agent:mix_engineer", {plan, when: {at: "asap"}, says, decided: {by: "code"}}, "the part's strip")
                if (notDone(result)) {this.#log.write("strip", {track: track.ref, result})} else {added++}
            }
        }
        if (added > 0) {this.#log.write("board", {event: "strips", tracks: tracks.map(track => track.ref), added})}
        return added
    }

    // Controls the members have from the start (2026-11-26, the producer: maybe the members should already have
    // controls based on the project when it is loaded): offered by code from what the project has, each on the card of
    // the member who'd ride it: the conductor a switch for the drums, the performer a swing dial for them (a direction
    // when moved), the sound designer a panel for a part's character effect, the mix engineer one for the master's
    // effect. Starters give way when a direction's control needs the room (offerControl).
    async #starterControls(): Promise<void> {
        const project = this.#project
        let snapshot: Snapshot | null = null
        for (let tries = 0; snapshot === null && tries < 20 && this.#project === project; tries++) {
            snapshot = await this.snapshot("full")
            if (snapshot === null) {await new Promise(resolve => setTimeout(resolve, 1000))}
        }
        if (snapshot === null || this.#project !== project) {return}
        snapshot.tracks.filter(track => track.mix.mute).forEach(track => this.#deck.muted.set(track.ref, track.name))
        // The parts' strips first (strips.ts), so the controls below find them (the swing dial its Zeitgeist).
        if (await this.#addStrips(snapshot.tracks) > 0) {
            snapshot = await this.snapshot("full")
            if (snapshot === null || this.#project !== project) {return}
        }
        if (this.controls().length > 0) {return this.#deck.sendControls()}
        const starter = (control: Omit<Control, "owner">): Omit<Control, "owner"> => ({...control, ref: control.ref.replace(/^c:/, Starter)})
        const offer = (member: MemberName, controls: Array<Omit<Control, "owner">>) => controls.forEach(control => this.offerControl(memberActor(member), starter(control)))
        const sounding = snapshot.tracks.filter(track => !track.mix.mute)
        const drums = sounding.find(isDrums)
        if (drums !== undefined) {
            offer("conductor", [{ref: `c:${drums.ref}_in`, kind: "direct", widget: "switch", label: drums.name.slice(0, 30), low: "out", high: "in",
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
        const panelOf = (devices: ReadonlyArray<Device>, where: string, keys: ReadonlyArray<string>) => devices
            .filter(device => device.enabled && keys.includes(device.key)).map(device => effectPanel(device, where))
            .find(panel => panel.some(control => control.widget === "dial")) ?? []
        offer("sound_designer", sounding.map(track => panelOf(track.effects, track.name, ["Crusher", "Waveshaper", "Tidal", "Revamp"])).find(panel => panel.length > 0) ?? [])
        const master = panelOf(snapshot.master.effects, "the master", ["Revamp", "Reverb", "DattorroReverb", "Delay", "Compressor", "Crusher", "Waveshaper", "Tidal"])
        offer("mix_engineer", master.length > 0 ? master
            : sounding.map(track => panelOf(track.effects, track.name, ["Reverb", "DattorroReverb", "Delay"])).find(panel => panel.length > 0) ?? [])
        this.#log.write("board", {event: "starter_controls", controls: this.controls().map(control => control.ref)})
    }

    // A style's controls spread over the members who made it (2026-11-26, the producer: in a big direction like a new
    // style more members should show controls), offered by code once its pieces have landed, each where a producer
    // rides that side of it: the conductor a switch dropping the new drums out and back in, the mix engineer a panel for
    // the master's new effect, the sound designer one for a new part's character effect. Each as many as the card's
    // limits allow; the Team Lead's dial for the style stays its own.
    async #styleControls(direction: Direction, before: Snapshot, moves: ReadonlyArray<Move>): Promise<void> {
        if (!(await this.#settled(direction.id, 0, 120_000))) {return}
        const after = await this.snapshot("full")
        if (after === null) {return}
        const fresh = after.tracks.filter(track => !before.tracks.some(old => old.ref === track.ref) && !track.mix.mute)
        const said: Array<[MemberName, string]> = []
        const offer = (member: MemberName, controls: Array<Omit<Control, "owner">>, line: string) => {
            if (controls.length === 0) {return}
            const results = controls.map(control => this.offerControl(memberActor(member), control))
            if (results[0]?.startsWith(Offered)) {said.push([member, line])} else {this.#log.write("tweak_dial", {member, said: results[0]})}
        }
        const drums = fresh.find(track => moves.some(move => move.role === "drums" && move.name === track.name)) ?? fresh.find(isDrums)
        if (drums !== undefined) {
            offer("conductor", [{ref: `c:${drums.ref}_in`, kind: "direct", widget: "switch", label: drums.name.slice(0, 30), low: "out", high: "in",
                meaning: `The ${drums.name} dropped out or back in`, value: 1, bind: [{ref: `${drums.ref}.mix.mute`, from: 1, to: 0}]}],
                `A switch on my card drops the ${drums.name} out and brings it back.`)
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
        said.forEach(([member, line]) => this.say(memberActor(member), line))
    }

    // One template part: its new track made, then (crossfading) faded up while its old part fades down, the old parked.
    async #move(direction: Direction, move: Move, beats: number): Promise<string> {
        const agent = this.#captain.agent
        const step = (plan: Plan, says: string) => performStep(this, agent, {plan, when: {at: "next", unit: "bar"}, says,
            decided: {by: "code"}, activity: {direction: direction.id}}, `the style template: ${move.says}`)
        if (move.code === null) {return this.#keep(direction, move, beats)}
        const made = await step({op: "script", code: move.code, description: move.says}, move.says)
        if (notDone(made)) {return made}
        const now = await this.snapshot()
        const track = now?.tracks.filter(candidate => candidate.name === move.name).at(-1)
        const results = [made]
        if (move.old !== null && (move.handover || beats === 0)) {
            results.push(await step({op: "set", ref: `${move.old.ref}.mix.mute`, to: 1}, `${move.old.name} parked`))
            return results.join("; ")
        }
        if (track !== undefined) {
            const up = step({op: "ramp", ref: `${track.ref}.mix.volume`, to: move.level_db, beats}, `${move.name} fading in`)
            // The page parks the old part itself once its fade has landed (park), so a restart mid-fade can't lose it.
            const down = move.old === null ? Promise.resolve("") : step({op: "ramp", ref: `${move.old.ref}.mix.volume`, to: -60, beats, park: true},
                `${move.old.name} fading out, then parked`)
            results.push(...await Promise.all([up, down]))
            return results.filter(result => result !== "").join("; ")
        }
        if (move.old !== null) {results.push(await step({op: "set", ref: `${move.old.ref}.mix.mute`, to: 1}, `${move.old.name} parked`))}
        return results.filter(result => result !== "").join("; ")
    }

    // A part the template keeps (the song's own bass, 2026-11-26): a Revamp put on open, then its high- and low-pass and
    // the part's level glide to the template's over the bars given (at least a bar: nothing jumps).
    async #keep(direction: Direction, move: Move, beats: number): Promise<string> {
        const track = move.old!
        const over = Math.max(beats, 4)
        const step = (plan: Plan, says: string, then?: MemberStep["then"]) => performStep(this, this.#captain.agent, {plan, when: {at: "next", unit: "bar"}, says,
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
        const waiting = this.#pendingMix.has(direction.id)
        this.#pendingMix.set(direction.id, style)
        if (!waiting) {void this.#mixWhenLanded(direction)}
        return `The ${style} space (${template.space.summary}) and effects go on once this direction's parts have landed, each change gliding over 2 bars.`
    }

    // Waits (after a grace, for pieces assigned in the same turn) until a direction's work has landed, at most maxMs:
    // true then; false if another project opened meanwhile, so what was waiting is moot.
    async #settled(direction: string, graceMs: number, maxMs: number): Promise<boolean> {
        const opened = this.#opened
        const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
        if (graceMs > 0) {await pause(graceMs)}
        const deadline = Date.now() + maxMs
        while (this.board.busy(direction) && Date.now() < deadline && this.#opened === opened) {await pause(1000)}
        return this.#opened === opened
    }

    async #mixWhenLanded(direction: Direction): Promise<void> {
        // A grace for pieces assigned in the same turn, then until its work has landed (at most 5 minutes).
        if (!(await this.#settled(direction.id, 4000, 5 * 60_000))) {
            this.#pendingMix.delete(direction.id)
            return
        }
        const style = this.#pendingMix.get(direction.id)
        this.#pendingMix.delete(direction.id)
        const template = style === undefined ? undefined : this.templates().get(style)
        const snapshot = template === undefined ? null : await this.snapshot("full")
        if (style === undefined || template === undefined || snapshot === null) {return}
        // The parts whose template gives their own tone keep its cuts (mixProfiles.ts, effectSteps).
        const own = new Set([...Object.values(template.parts).flatMap(spec => spec?.tone === undefined ? [] : [partName(spec, style)]),
            ...(template.layers ?? []).flatMap(layer => layer.tone === undefined ? [] : [layer.name])].filter((name): name is string => name !== null))
        // The space and the master are the mix engineer's; a part's own chain (its character) the sound designer's.
        const placed = styleSteps(style, template.space, snapshot).steps.map(step => ({step, by: memberActor("mix_engineer")}))
        const effected = effectSteps(style, template.effects, snapshot, this.#catalog, own).map(step => ({step,
            by: memberActor(step.plan.op === "add_effect" ? step.plan.track === "master" ? "mix_engineer" : "sound_designer"
                : "ref" in step.plan && step.plan.ref.startsWith("master.") ? "mix_engineer" : "sound_designer")}))
        // One device at a time per chain (two added to one track at once would claim it twice), chains at once.
        const chains = new Map<string, Array<{ step: Step, by: Actor }>>()
        for (const item of [...placed, ...effected]) {
            const key = target(item.step.plan).replace(/\.(fx\d+\..*|effects)$/, ".effects")
            chains.set(key, [...chains.get(key) ?? [], item])
        }
        const results = (await Promise.all([...chains.values()].map(async chain => {
            const done: string[] = []
            for (const {step, by} of chain) {
                done.push(await performStep(this, by, {...step, decided: {by: "code"}, activity: {direction: direction.id}}, `the ${style} space and effects`))
            }
            return done
        }))).flat()
        this.#log.write("board", {event: "style_mix", style, direction: direction.id, results})
        const missed = results.filter(result => notDone(result))
        if (missed.length > 0) {this.jobLate(null, `the ${style} space and effects: ${missed.join("; ")}`, direction)}
    }

    // A job's part goes out as soon as it's planned, from the direction's anchor (moved past the playhead by whole loop
    // passes, so a part planned late keeps its own order and spacing). Parts aren't in lockstep: waiting for the
    // slowest held a whole plan back 2 minutes in one session (2026-11-23), and the producer chose speed.
    async #sendJob(worker: Utility, direction: Direction, anchor: Anchor | null, job: string): Promise<{ settled: Promise<unknown>, late: string[] } | null> {
        if (!this.board.staged(direction.id).some(step => step.job === job)) {return null}
        return worker.send(this, direction, anchor, job).catch(error => {
            this.#log.write("board", {event: "send_failed", error: String(error)})
            return null
        })
    }

    // A job's edits (or a direction's sent plan's: id null) that failed after the job reported.
    jobLate(id: string | null, text: string, direction?: Direction): void {
        const job = id === null ? undefined : this.board.jobOf(id)
        this.#report({kind: "job_failed_later", text: `${id ?? "the plan"}: failed after planning: ${text}`,
            direction: direction ?? (job === undefined ? undefined : this.board.directionOf(job.direction))})
    }

    // Job reports reach the captain together, in one turn built when its time comes.
    #report(report: { kind: "job_finished" | "job_failed" | "job_failed_later", text: string, direction?: Direction }): void {
        const captain = this.#captain
        this.#reports.push(report)
        if (this.#reporting) {return}
        this.#reporting = true
        captain.later(this, async () => {
            this.#reporting = false
            const reports = this.#reports.splice(0)
            const snapshot = reports.length === 0 ? null : await this.snapshot()
            if (snapshot === null) {return null}
            const kind = reports.some(report => report.kind !== "job_finished") ? reports.find(report => report.kind !== "job_finished")!.kind : "job_finished"
            return {turn: {kind, text: reports.map(report => report.text).join("\n"), direction: reports[0].direction}, snapshot}
        }).catch(error => this.say("agent:team_lead", `Something went wrong: ${String(error)}`))
    }

    // ---------- the overview ----------

    // Written when the view is open on a project that has none yet: on opening the view, or a project while it's open.
    #maybeOverview(): void {
        if (this.#viewOpen && this.#project !== null && this.#overview === "none") {this.#writeOverview()}
    }

    #writeOverview(): void {
        const project = this.#project
        if (project === null) {return}
        const missing = this.#gateway.missing("overview")
        if (missing !== null) {
            this.#send({type: "overview", state: "failed", detail: `The Team Lead can't read the project: ${missing}.`})
            return
        }
        this.#overview = "writing"
        this.#send({type: "overview", state: "writing"})
        const done = (state: "none" | "done"): boolean => {
            if (this.#project !== project) {return false}   // the project changed meanwhile; this one is moot
            this.#overview = state
            return true
        }
        this.snapshot("full")
            .then(snapshot => {
                if (snapshot === null) {throw new Error("no project open")}
                return writeOverview(this.#gateway, this.#catalog, this.modelLog(), snapshot)
            })
            .then(async ({overview, names}) => {
                if (!done("done")) {return}
                const renamed = await this.#rename(names)
                const shown = renamed.length === 0 ? overview
                    : {...overview, lines: [...overview.lines, {label: "Renamed", text: `${renamed.join(", ")}, for what they play.`}]}
                this.#log.write("overview", shown)
                this.#send({type: "overview", state: "done", overview: shown})
                this.#factsOverview(shown.lines)
            })
            .catch(error => {
                if (!done("none")) {return}
                this.#log.write("overview", {error: String(error)})
                this.#send({type: "overview", state: "failed", detail: `The Team Lead couldn't read the project: ${String(error)}`})
            })
    }

    // Tracks named after their instrument get the overview's names (teamLead.ts, deviceNamed): one edit, the Team
    // Lead's, undoable. Returns "Cubed → Acid Bass" for each track renamed.
    async #rename(names: Record<string, string>): Promise<string[]> {
        const snapshot = await this.snapshot()
        if (snapshot === null || Object.keys(names).length === 0) {return []}
        const pairs = Object.entries(names).flatMap(([ref, name]) => {
            const track = snapshot.tracks.find(track => track.ref === ref)
            return track === undefined || track.name === name ? [] : [{ref, from: track.name, to: name}]
        })
        if (pairs.length === 0) {return []}
        const code = `for (const [track, name] of ${JSON.stringify(pairs.map(({ref, to}) => [ref, to]))}) ` +
            `ref(track).inputAdapter.unwrap().labelField.setValue(name)`
        const reason = "naming tracks for what they play"
        if (!this.claim("agent:team_lead", ["project.script"], reason).ok) {return []}
        try {
            const status = await this.request("agent:team_lead", {op: "script", code,
                description: `Tracks named for what they play: ${pairs.map(({from, to}) => `${from} → ${to}`).join(", ")}`},
                {at: "asap"}, snapshot.at.seq, reason)
            return status.state === "applied" ? pairs.map(({from, to}) => `${from} → ${to}`) : []
        } finally {
            this.release("agent:team_lead", ["project.script"])
        }
    }

    // An effect the producer asked for gets a knob (2026-11-25: "put a reverb on master", then "more reverb", and no
    // control to ride): when an edit made for a message Jev judged one effect adds one, code offers a direct dial on
    // the Team Lead's card bound to its amount (wet or mix), and the Team Lead says so. Only for that message's first
    // effect: a style direction's effects get none, so the card doesn't fill up.
    async #effectKnob(request: Apply, status: Status, activity: Activity | undefined): Promise<void> {
        const asked = activity === undefined ? undefined : this.board.textOf(activity.direction)
        if (this.#effectAsked === null || asked !== this.#effectAsked) {return}
        const added = touchedBy(request.plan, status).effects.find(effect => effect.change === "added")
        if (added === undefined) {return}
        this.#effectAsked = null
        // After its fade-in (a beat, page/Adapter.ts EffectFadeBeats), so the knob starts where the effect settles.
        const tempo = (await this.snapshot())?.timeline.bpm ?? 120
        await new Promise(resolve => setTimeout(resolve, 1.5 * 60000 / tempo))
        // On the card of the member the request landed with (a reverb the mix engineer's, a crusher the sound designer's):
        // a panel of the settings it's ridden by and a bypass switch (panels.ts), one slot on the card.
        await this.#offerPanel(memberActor(this.#effectMember(asked ?? "", this.#landsWith?.judged.effect ?? "other")), added.ref)
    }

    // A device's panel on a member's card, and they say so (or, already there, the card has it).
    async #offerPanel(knobOwner: Actor, ref: string): Promise<void> {
        const snapshot = await this.snapshot()
        if (snapshot === null) {return}
        const devices = [...snapshot.tracks.map(track => ({where: track.name, effects: track.effects})), {where: "the master", effects: snapshot.master.effects}]
        const owner = devices.find(({effects}) => effects.some(effect => effect.ref === ref))
        const device = owner?.effects.find(effect => effect.ref === ref)
        if (owner === undefined || device === undefined) {return}
        const where = owner.where
        const panel = effectPanel(device, where)
        // Already on the card (a second "darker"): it's there to ride, nothing to say.
        if (panel.length === 0 || panel.every(control => this.controls().some(mine => mine.ref === control.ref && mine.owner === knobOwner))) {return}
        const said = panel.map(control => this.offerControl(knobOwner, control))
        if (said[0]?.startsWith(Offered)) {
            const dials = panel.filter(control => control.widget === "dial").map(control => control.label.toLowerCase())
            this.say(knobOwner, `The ${plainName(device)} has its own panel on my card: ${dials.length > 0 ? `${dials.join(", ")}, and ` : ""}an on/off switch.`)
        } else {this.#log.write("tweak_dial", {panel: panel[0]?.group, said: said[0]})}
    }

    // Whose an effect is (2026-11-26, the producer: the vintage effect's control expected on the sound designer's or the
    // mix engineer's card, not the Team Lead's): Jev's member when it's one of those two, sure or not; else by its kind,
    // space and dynamics the mix engineer's, character (distortion, crusher, tremolo) the sound designer's.
    #effectMember(message: string, effect: string): MemberName {
        const judged = this.#landsWith?.message === message ? this.#landsWith.judged : null
        const addressed = this.#addressed?.message === message ? this.#addressed.member : null
        if (addressed === "sound_designer" || addressed === "mix_engineer") {return addressed}
        if (judged !== null && (judged.member === "sound_designer" || judged.member === "mix_engineer")) {return judged.member}
        return ["distortion", "crusher", "tremolo"].includes(effect) ? "sound_designer" : "mix_engineer"
    }


    #change(event: ChangeEvent): void {
        this.#deck.followKnobs(event)
        let muting = false
        event.changes.forEach(({ref, label, to}) => {
            const track = /^(t\d+)\.mix\.mute$/.exec(ref)?.[1]
            if (track === undefined) {return}
            muting = true
            if (Number(to) >= 0.5) {this.#deck.muted.set(track, label.split(" › ")[0] ?? track)} else {this.#deck.muted.delete(track)}
        })
        if (muting) {
            this.#deck.idleSaid.clear()
            if (this.controls().some(control => trackOfControl(control) !== null)) {this.#deck.sendControls()}
        }
        this.#log.seen(event.seq)
        this.#log.write("change", event)
        event.changes.filter(({ref}) => /\.mix\.(volume|pan|mute)$/.test(ref) && typeof ref === "string").forEach(({ref, from}) => {
            this.#mixBefore.delete(ref)
            this.#mixBefore.set(ref, Number(from))
        })
        event.changes.forEach(({label, from, to}) => this.#recentChanges.push({t: event.t, pos: event.pos, actor: event.actor, label,
            from: typeof from === "number" ? Number(from.toFixed(3)) : from, to: typeof to === "number" ? Number(to.toFixed(3)) : to}))
        this.#recentChanges.splice(0, Math.max(0, this.#recentChanges.length - 40))
        if (event.actor !== "user") {return}
        event.changes.forEach(({ref, label, from, to}) => this.#handChanges.push({t: event.t, pos: event.pos, ref, label, from, to}))
    }

    // The producer's changes from index on, folded per parameter (first from, last to), in words; and the index to
    // ask from next time. A parameter moved and put back is left out.
    handChanges(from: number): { lines: string[], next: number } {
        const folded = new Map<string, { label: string, from: number, to: number, pos: string, t: number }>()
        // Asked from past the end: the list was cleared (another project), so from its start.
        this.#handChanges.slice(from > this.#handChanges.length ? 0 : from).forEach(change => {
            const was = folded.get(change.ref)
            folded.set(change.ref, {label: change.label, from: was?.from ?? change.from, to: change.to, pos: change.pos, t: change.t})
        })
        const value = (number: number): string => String(Math.round(number * 100) / 100)
        const lines = [...folded].filter(([, change]) => Math.abs(change.to - change.from) > 1e-6).map(([ref, change]) =>
            `${change.label} (${ref}): ${value(change.from)} → ${value(change.to)}, at ${change.pos}, ${Math.round((Date.now() - change.t) / 1000)} s ago`)
        return {lines, next: this.#handChanges.length}
    }
}
