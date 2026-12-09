import {randomUUID} from "node:crypto"
import {
    type Actor, type Apply, DefaultTuning, type Decided, type BackendToPage, type ChangeEvent, type Control, type Detail, type MemberCard, type PageToBackend,
    type Plan, type SessionMode, type Snapshot, type Genre, type Status, target, type When
} from "../../shared/protocol.ts"
import type {Catalog} from "./catalog.ts"
import type {Gateway, ModelLog} from "./gateway.ts"
import {createTeam, notDone, performStep, type Return, Returns} from "./members.ts"
import {BeforeTake, DirectionTake, everything, OriginalLabel, OriginalTake, type Recall, RecallBars, recallOf, type Scope, scopeOf, Takes} from "./takes.ts"
import {blendOf} from "./blend.ts"
import {type Activity, Ledger, touchedBy} from "./ledger.ts"
import type {LogType, SessionLog} from "./sessionLog.ts"
import type {PartRole} from "./router.ts"
import {writeOverview} from "./teamLead.ts"
import {Notebook} from "./notebook.ts"
import {type Anchor, Board, type Direction, type Piece} from "./board.ts"
import {Captain} from "./captain.ts"
import {analyse, isBassLine, isDrums} from "./analysis.ts"
import {type Knowledge, ownSound} from "./knowledge.ts"
import {newPartChoice, soundChoice} from "./soundFit.ts"
import {Utility} from "./utility.ts"
import {type Line, type Triage, triage, triageState} from "./triage.ts"
import {Tweaks} from "./variants.ts"
import {answersQuestion, fastEffect, fastMix, fastTone, Sure, SurePath, fastTweak} from "./fastpath.ts"
import {effectPanel, MaxGroup, naturalSpan, plainName} from "./panels.ts"
import {memberActor, type MemberName, MemberNames, Members, memberOf, TeamList} from "./team.ts"
import {SoundTab} from "./soundTab.ts"
import {Styling} from "./styling.ts"
import {Jobs} from "./jobs.ts"
import {genresIn} from "./soundStyles.ts"
import {gestureOf, likeGesture} from "./gesture.ts"
import {ControlDeck, Edge, Offered, Starter, trackOfControl} from "./controls.ts"
import {harmonyOf, held, intoRange, type PartSpec, type Rule, type Template} from "./restyle.ts"

// The backend half of the bus (TAKEDO_API.md, "Overview"), one per connected page: claims, plans, chat, routing.
// Talks to the page's adapter for state (snapshot queries) and to apply plans.

const ClaimMs = 30000
// How long a snapshot or a look may take: the page answers in milliseconds, so this is a page that's stuck or gone.
const PageAnswerMs = 20000
const HistoryLines = 12
const ParkBeats = 8               // a part a model mutes in Perform fades out over two bars of 4/4, then parks
// The effects a message names, by device (a key, or keys that are one effect, | between), for their panels (#effectKnob).
const EffectNamed: Array<[string, RegExp]> = [["Crusher", /crush|\bbit/i], ["Delay", /delay|echo/i], ["Reverb|DattorroReverb", /reverb|\bverb\b|\broom\b|\bhall\b/i],
    ["Waveshaper", /distort|overdrive|\bdrive\b|saturat|waveshap/i], ["Compressor", /compress/i], ["Tidal", /tremolo|tidal/i], ["Revamp", /\beq\b|equali[sz]|\b(low|high)[- ]?pass\b|\blpf\b|\bhpf\b/i]]
const EffectKinds: Record<string, string> = {Crusher: "crusher", Waveshaper: "distortion", Tidal: "tremolo", Delay: "delay", Reverb: "reverb", DattorroReverb: "reverb"}
const MaxEffectPanels = 3

// A message asking the team to keep something as it is ("make a note of the drum pattern I modified", session
// 75676e3b, which the quick path took for "more swing"): never a change, always the Team Lead's.
const KeepAsked = /\b(make a note|note (of|that|this)|save (this|that|it|the|my)|remember (this|that|the|my)|keep (this|that|the|my) (pattern|groove|beat|drums?))\b/i

// How sure Jev must be of the member a message lands with, and of the control it merits (triage.ts).
const SureMember = 0.8, SureControl = 0.6
// Tweaks that are a matter of degree, each a dial's word (fastTweak, #tweakDial); the rest (an octave, half time, a fill) aren't.
const TweakDials: Partial<Record<string, string>> = {busier: "Busy", sparser: "Sparse", ghost_notes: "Ghost notes", swing_more: "Swing",
    straighten: "Straight", harder: "Punch", softer: "Soft", shorter: "Staccato", longer: "Legato"}
const Terminal: ReadonlyArray<Status["state"]> = ["applied", "dropped", "failed"]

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
    readonly #captain: Captain
    readonly #knowledge: Knowledge | null
    readonly #styling: Styling
    readonly #jobs: Jobs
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
        this.board.listen(card => this.#send({type: "direction", card: {...card, working: this.#working.has(card.id)}}))
        setInterval(() => this.#watchWorking(), 500).unref()
        const team = createTeam(catalog)
        this.#knowledge = knowledge
        const utility = new Utility(team, catalog, source, knowledge)
        this.#utility = utility
        this.#soundTab = new SoundTab(knowledge, send, log, () => this.snapshot(), () => this.#notebook)
        this.#captain = new Captain(source)
        this.#deck = new ControlDeck(this, {log, send, captain: this.#captain, takes: () => this.#takes,
            blend: (ref, value) => this.#blend(ref, value), keepLanded: (ref, value) => this.#keepLanded(ref, value),
            switchSound: (control, from) => this.#switchSound(control, from),
            glideTempo: control => this.#glideTempo(control)})
        this.#styling = new Styling(this, {log, catalog, knowledge, captain: this.#captain, deck: this.#deck,
            project: () => this.#project, opened: () => this.#opened})
        this.#jobs = new Jobs(this, {team, catalog, source, knowledge, captain: this.#captain, log})
    }

    get gateway(): Gateway {return this.#gateway}

    // The team's sessions end: another project opened, or the page went away. Workers on a job stop with them.
    close(): void {
        this.#utility.close()
        this.#jobs.close()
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
    // How many changes the producer has made by hand this session (styling.ts: the team's version is kept before them).
    handCount = 0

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
                    this.#styling.pendingMix.clear()
                    this.#blending.clear()
                    this.#jobs.changedBy.clear()
                    this.#deck.idleSaid.clear()
                    this.#mixBefore.clear()
                    this.#effectAsked = null
                    this.#effectPanels.clear()
                    this.#likeAutomations.length = 0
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
                if (this.#notebook !== null) {void this.#styling.starterControls().catch(error => this.#log.write("error", {where: "starter_controls", error: String(error)}))}
                if (this.#notebook !== null && this.#takes.original() === null) {void this.keepTake(OriginalTake, 0, OriginalLabel)}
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
            case "direction_done":
                this.#directionDone(message.id, message.keep)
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
        const card = belongs === undefined ? undefined : this.board.root(belongs.direction)
        // In Perform a model's mute of a part is a fade out that parks it (no jumps: 2026-12-07, session 5fa272c1, the mix
        // engineer cut ten playing parts one by one for "return to the original"). The page mutes it once it's silent.
        if (this.#mode === "perform" && decided.by === "model" && plan.op === "set" && /^t\d+\.mix\.mute$/.test(plan.ref) && plan.to >= 0.5) {
            plan = {op: "ramp", ref: plan.ref.replace(/\.mix\.mute$/, ".mix.volume"), to: -60, beats: ParkBeats, park: true}
        }
        const request: Apply = {id, from: agent, plan, when, seq, reason, decided, ...(card !== undefined ? {direction: card} : {})}
        return this.#keepStart().then(() => new Promise<Status>(resolve => {
            this.#log.write("request", request)
            this.#requests.set(id, status => {
                onStatus(status)
                if (status.state === "applied") {
                    if (belongs?.job !== undefined) {this.#jobs.changedBy.add(belongs.job)}
                    this.#recordActivity(request, status, belongs)
                    // A fade out that parks: the page mutes the track as a request of its own once it lands ("<id>/park",
                    // Adapter #parkAfter). That mute is this direction's too, so a dial or a recall that brings the part
                    // back owns it (2026-12-04, scenario controls: a lofi dial back at 0.2 ramped the TR-808 to -6 dB but
                    // never unmuted it, its park credited to no one, and the song had no drums).
                    if (plan.op === "ramp" && plan.park === true) {
                        const park = `${id}/park`
                        this.#requests.set(park, parked => {
                            if (parked.state === "applied") {
                                this.#recordActivity({...request, id: park, plan: {op: "set", ref: plan.ref.replace(/\.mix\.volume$/, ".mix.mute"), to: 1}}, parked, belongs)
                            }
                        })
                        setTimeout(() => this.#requests.delete(park), 120_000)
                    }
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

    // direction: the direction it's about; the line goes in its request's card.
    say(agent: Actor, text: string, direction?: string): void {
        const card = direction === undefined ? undefined : this.board.root(direction)
        const line = {id: randomUUID(), t: Date.now(), from: agent, to: "user" as Actor, text, ...(card !== undefined ? {direction: card} : {})}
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

    // ---------- controls (controls.ts) ----------

    controls(): Control[] {return this.#deck.controls()}
    offerControl(owner: Actor, offered: Omit<Control, "owner">): string {return this.#deck.offerControl(owner, offered)}
    // A choice of sounds picked on a card (Control.sounds): the track's Soundfont switched to that preset at the next beat,
    // its notes, effects and mix kept, its level moved by the producer's tunings for the two sounds (how loud each sits).
    // A target tempo dial moved (Control.tempo): the song there by code. In Perform it glides over 2 bars, never jumps:
    // into the tempo lane playing with the loop off; with the loop on (a lane would fold with it), a step a beat by code.
    // In Compose, or stopped, set at once. A later move takes over from a glide still stepping.
    #tempoGlide = 0
    async #glideTempo(control: Control): Promise<string | null> {
        const range = control.tempo, knowledge = this.#knowledge
        const snapshot = await this.snapshot()
        if (range === undefined || knowledge === null || snapshot === null) {return null}
        const bpm = Math.round(range.from + (range.to - range.from) * control.value), now = snapshot.timeline.bpm
        const glide = ++this.#tempoGlide
        const activity = control.direction === undefined ? undefined : {direction: control.direction}
        const run = (target: number, bars: number) => {
            const code = knowledge.script("tempo", {bpm: Math.round(target * 10) / 10, bars})
            return code === null ? Promise.resolve("") : performStep(this, control.owner, {plan: {op: "script", code, description: bars > 0
                ? `tempo gliding to ${bpm} BPM over ${bars} bars` : `tempo → ${Math.round(target)} BPM`}, when: {at: "asap"}, says: `Tempo → ${Math.round(target)} BPM`,
                decided: {by: "code"}, activity}, `the producer set the target tempo to ${bpm} BPM`)
        }
        if (Math.abs(bpm - now) < 0.5) {return `tempo at ${bpm} BPM`}
        const perform = this.#mode === "perform" && snapshot.playing
        if (!perform || !snapshot.playback.loop.on) {
            void run(bpm, perform ? 2 : 0)
            return perform ? `tempo gliding from ${Math.round(now)} to ${bpm} BPM over 2 bars` : `tempo → ${bpm} BPM`
        }
        const steps = 2 * snapshot.timeline.signature[0]
        void (async () => {
            for (let step = 1; step <= steps && glide === this.#tempoGlide; step++) {
                const at = now + (bpm - now) * step / steps
                await run(at, 0)
                await new Promise(resolve => setTimeout(resolve, 60000 / at))
            }
        })().catch(error => this.#log.write("error", {where: "glideTempo", error: String(error)}))
        return `tempo stepping from ${Math.round(now)} to ${bpm} BPM over 2 bars`
    }

    async #switchSound(control: Control, from: number): Promise<string | null> {
        const {sounds} = control
        const knowledge = this.#knowledge
        if (sounds === undefined || knowledge === null) {return null}
        const id = sounds.ids[Math.round(control.value)], was = sounds.ids[Math.round(from)]
        const option = control.options?.[Math.round(control.value)] ?? id
        if (id === undefined) {return null}
        const snapshot = await this.snapshot()
        const named = (snapshot?.tracks ?? []).filter(track => track.name === sounds.track || track.ref === sounds.track)
        const track = named.filter(track => !track.mix.mute).at(-1) ?? named.at(-1)
        const sound = knowledge.samples?.sound(id) ?? (ownSound(id) !== null ? {source: "soundfont" as const} : null)
        if (snapshot === null || track === undefined || sound === null) {return null}
        const reason = `the producer picked ${option} on "${control.label}"`
        const activity = control.direction === undefined ? undefined : {direction: control.direction}
        const tuning = (sound: string | undefined) => {
            const entry = sound === undefined ? undefined : knowledge.library?.entry(sound)
            return entry?.verdict === "kept" ? entry.tuning : DefaultTuning
        }
        // Not a soundfont preset on a soundfont track: a new track on the sound takes the part over at the next bar line
        // (swap_instrument's swap, in code), the old one muted on that bar and its sends carried over once the new one is in.
        if (track.device?.key !== "Soundfont" || sound.source !== "soundfont") {
            const base = track.name.replace(/ \([^)]*\)$/, "")
            const name = `${base} (${option})`.slice(0, 40)
            // The notes were moved by the old sound's tuning octave; the new sound's goes on instead, not on top.
            const made = knowledge.swap({from: track.ref, sound: id, name, octave: -tuning(was).octave}, snapshot)
            if (typeof made === "string") {
                this.#log.write("error", {where: "switchSound", control: control.ref, sound: id, error: made})
                return null
            }
            const bar = {at: "next" as const, unit: "bar" as const}
            void (async () => {
                await Promise.all([
                    performStep(this, control.owner, {plan: {op: "script", code: made.code, description: made.says}, when: bar, says: made.says, activity, decided: {by: "code"}}, reason),
                    performStep(this, control.owner, {plan: {op: "set", ref: `${track.ref}.mix.mute`, to: 1}, when: bar, says: `${track.name} out: ${name} takes over`, activity, decided: {by: "code"}}, reason)])
                const now = await this.snapshot()
                const added = now?.tracks.filter(candidate => candidate.name === name && !candidate.mix.mute).at(-1)
                if (now === null || added === undefined) {return}
                this.#deck.retarget(control.ref, name)
                await Promise.all((track.sends ?? []).filter(send => send.gain > -60 && send.bus in Returns).map(send => {
                    const bus = send.bus as Return
                    return performStep(this, control.owner, {plan: {op: "send", track: added.ref, bus, effect: {factory: Returns[bus].factory, settings: Returns[bus].settings.map(setting => ({...setting}))}},
                        when: {at: "asap"}, says: `${name} into the ${bus.toLowerCase()}`, activity, decided: {by: "code"},
                        then: device => {
                            const gain = device.params?.find(param => param.ref === `${device.ref}.gain`)
                            return gain === undefined ? [] : [{plan: {op: "ramp", ref: gain.ref, to: send.gain, beats: 1}, when: {at: "next", unit: "beat"}, says: `${name}'s ${bus.toLowerCase()} send`}]
                        }}, reason)
                }))
            })().catch(error => this.#log.write("error", {where: "switchSound", control: control.ref, error: String(error)}))
            return `${track.name} → ${option} at the next bar`
        }
        const plan = knowledge.switchSound({track: track.name, sound: id})
        if (typeof plan === "string") {return null}
        const shift = tuning(id).level_db - tuning(was).level_db
        const when = {at: "next" as const, unit: "beat" as const}
        void performStep(this, control.owner, {plan: {op: "script", code: plan.code, description: `${track.name} on ${option}`}, when,
            says: plan.says, activity, decided: {by: "code"}}, reason)
        if (Math.abs(shift) >= 0.5) {
            void performStep(this, control.owner, {plan: {op: "ramp", ref: `${track.ref}.mix.volume`, to: Math.max(-60, Math.min(6, track.mix.volume + shift)), beats: 1},
                when, says: `${track.name} level for ${option}`, activity, decided: {by: "code"}}, reason)
        }
        return `${track.name} → ${option} at the next beat`
    }

    removeControl(owner: Actor, ref: string): string {return this.#deck.removeControl(owner, ref)}
    setTransition(owner: Actor, ref: string, track: string, transition: "handover" | "crossfade"): string {
        return this.#deck.setTransition(owner, ref, track, transition)
    }


    // ---------- the activity ledger (ledger.ts) ----------

    get ledger(): Ledger {return this.#ledger}

    // The producer's ✓ or ✗ on a request's card (2026-12-06). ✓: done, its controls off the cards, the project as it is.
    // ✗: what's still coming of it cancelled, and what landed taken back by recalling its take (the project as the request
    // found it), only what it and its controls' moves changed: a later request's work stays (a level another request
    // moved too comes back as the take's plus their change), and notes another request rewrote too are left as they are.
    // ✗ on a style's own dial is ✗ on its card: the style taken back by code, what's still coming of it cancelled.
    takeBack(id: string): void {this.#directionDone(id, false)}

    #directionDone(id: string, keep: boolean): void {
        const card = this.board.card(id)
        this.#log.write("board", {event: "direction_done", id, keep, known: card !== undefined})
        if (card === undefined || card.state !== "open") {return}
        if (keep) {
            this.#deck.dropDirection(id)
            this.board.mark(id, "accepted")
            return
        }
        void this.#rejectDirection(id, card.title).catch(error => {
            this.#log.write("error", {where: "reject_direction", error: String(error)})
            this.say(this.#captain.agent, `Something went wrong taking "${card.title}" back: ${String(error)}`, id)
        })
    }

    // Changes of a taken-back direction that were already on their way when the ✗ came (a style's space and effects,
    // styling.ts) land after its recall: taken back again, as the first time.
    takeBackAgain(id: string): void {
        const card = this.board.card(this.board.root(id) ?? id)
        if (card === undefined || card.state !== "rejected") {return}
        this.#log.write("board", {event: "reject_again", id: card.id})
        void this.#rejectDirection(card.id, card.title).catch(error => this.#log.write("error", {where: "reject_again", error: String(error)}))
    }

    async #rejectDirection(id: string, title: string): Promise<void> {
        const agent = this.#captain.agent
        const take = this.#takes.ofDirection(id)
        if (take === null) {return this.say(agent, `I can't take "${title}" back: there's no copy of the project from before it.`, id)}
        const family = this.board.family(id)
        this.board.mark(id, "rejected")     // first: nothing more of it is staged
        this.#deck.dropDirection(id)
        const unlanded = this.board.unlanded(family)
        if (unlanded.length > 0) {this.#log.write("board", {event: "reject_cancel", id, said: this.cancel(unlanded)})}
        // A gesture's likeness repeats past anything a recall sets: ended first (automateLike).
        if (this.#likeAutomations.some(like => family.includes(like.direction))) {
            this.#log.write("board", {event: "reject_stop_like", id, said: await this.stopLike(this.board.card(id) === undefined ? null : {id} as Direction)})
        }
        // Requests on their way to the page when cancelled land or drop within a moment.
        await new Promise(resolve => setTimeout(resolve, 1500))
        const now = await this.snapshot("full")
        if (now === null) {return}
        const scope = scopeOf(take, this.#ledger.entries(), family)
        // Everything on a part it made goes with the part.
        const made = (key: string) => {
            const track = /^(?:value|notes|regions|switch|effect) (t\d+)/.exec(key)?.[1]
            return track !== undefined && scope.owns(`track ${track}`)
        }
        // A part another request made, already taken back, went with it: nothing on it is this one's to bring back
        // (2026-12-06, session 1ac5909c: ✗ on "Slow Strings down 4 dB" after ✗ on the "Trap beat" that made the strings
        // set the parked strings to -56 dB, the take's -16 less the take-back's fade out).
        const gone = new Map<string, string>()
        this.#ledger.entries().forEach(entry => {
            const card = this.board.card(this.board.root(entry.direction) ?? "")
            if (card === undefined || card.state !== "rejected" || family.includes(entry.direction)) {return}
            entry.touched.tracks.filter(track => track.change === "added").forEach(track => gone.set(track.ref, card.title))
        })
        const onGone = (key: string) => gone.has(/^(?:value|notes|regions|switch|effect|track) (t\d+)/.exec(key)?.[1] ?? "")
        const recall = recallOf(take.snapshot, now, {owns: key => !onGone(key) && (scope.owns(key) || made(key)), value: scope.value, shared: scope.shared})
        this.#log.write("board", {event: "reject_recall", id, take: take.id, scripts: recall.scripts.length, values: recall.values.length,
            tempo: recall.tempo?.bpm ?? null, conflicts: recall.conflicts, missing: recall.missing, gone: [...gone.keys()]})
        const kept = recall.conflicts.length === 0 ? "" : ` ${recall.conflicts.join(", ")}'s notes stay as they are: a later request changed them too.`
        if (recall.scripts.length === 0 && recall.values.length === 0 && recall.tempo === null && recall.regions.length === 0) {
            // The gone parts this request touched, by name.
            const touched = this.#ledger.entries().filter(entry => family.includes(entry.direction)).map(entry => JSON.stringify(entry.touched))
            const went = [...new Set([...gone].filter(([ref]) => touched.some(text => text.includes(`"${ref}.`) || text.includes(`"${ref}"`)))
                .map(([ref, by]) => `${now.tracks.find(track => track.ref === ref)?.name ?? ref} went with "${by}"`))]
            return this.say(agent, went.length > 0 ? `Nothing of "${title}" is left to take back: ${went.join(", ")}.${kept}`
                : `Nothing of "${title}" had landed, so there's nothing to take back.${kept}`, id)
        }
        const says = await this.#sendRecall(agent, recall, now, `taking back "${title}"`, `the producer's ✗ on "${title}"`, {direction: id})
        // By part ("Acid Bass's Revamp High-Shelf Gain back" and the rest: "Acid Bass as it was").
        const parts = [...new Set(says.map(said => {
            const part = /^(.+?)'s .* back$/.exec(said)?.[1]
            return part === undefined ? said : `${part} as it was`
        }))]
        this.say(agent, `Taking "${title}" back over the next ${RecallBars} bars: ${parts.join(", ")}.${kept}` +
            (recall.missing.length > 0 ? ` Can't bring back: ${recall.missing.join(", ")}.` : ""), id)
    }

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
                : this.#styling.addStrips(now.tracks.filter(track => made.includes(track.ref)))).catch(error => this.#log.write("strip", {error: String(error)})), 3000)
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
        // The original: everything since, whoever changed it (parts made since fade out and park, the song's own come back).
        const whole = take.control === OriginalTake
        const recall = recallOf(take.snapshot, now, whole ? everything : scopeOf(take, this.#ledger.entries(), this.#ledger.directionsOf(take.control)))
        const conflicts = recall.conflicts.length === 0 ? "" : ` Not brought back, because another direction changed them too since: ` +
            `${recall.conflicts.join(", ")}'s notes. To take this dial's part out of them, assign a piece for each (notes): its notes ` +
            `as they are now, without what this dial's direction did to them, at the dial's new position.`
        if (recall.scripts.length === 0 && recall.values.length === 0 && recall.tempo === null && recall.regions.length === 0) {
            return whole ? "Nothing to bring back: the song is as the session opened it." : `Nothing to bring back for this dial: what it changed since take ${id} is as the take has it, or someone else's now.${conflicts}`
        }
        const says = await this.#sendRecall(agent, recall, now, whole ? "back to the original" : `recall take ${id}`, reason, activity)
        return `${whole ? "Bringing the original back" : `Recalling take ${id}`} over the next ${RecallBars} bars, ${whole ? "everything changed since" : "only what this dial's directions changed"}: ${says.join(", ")}.` +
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
        const says = recall.scripts.length === 0 && recall.values.length === 0 && recall.tempo === null && recall.regions.length === 0 ? []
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
        // The tempo's glide into the lane, sent at once: kb.tempo starts it on the next bar line.
        const glide = recall.tempo === null ? [] : [(async () => {
            const code = this.#knowledge?.script("tempo", {bpm: recall.tempo!.bpm, bars: RecallBars}) ?? null
            if (code === null) {return `${recall.tempo!.says}: not done, no knowledge base`}
            const claimed = this.claim(agent, ["project.script"], reason)
            if (!claimed.ok) {return `${recall.tempo!.says}: not done, ${claimed.holder.replace("agent:", "")} is running a script`}
            try {
                const status = await this.request(agent, {op: "script", code, description: `${label}, the tempo gliding to ${recall.tempo!.bpm} BPM over ${RecallBars} bars`},
                    {at: "asap"}, now.at.seq, reason, track, undefined, activity, {by: "code"})
                return status.state === "applied" ? recall.tempo!.says : `${recall.tempo!.says}: not done (${status.reason}: ${status.detail ?? ""})`
            } finally {
                this.release(agent, ["project.script"])
            }
        })()]
        // Notes regions deleted since, written back over their bars on the next bar line (takes.ts, Recall.regions).
        const restored = recall.regions.map(async ({says, ...notes}) => {
            const code = this.#knowledge?.script("pattern", {track: notes.track, notes: {from_bar: notes.from_bar, bars: notes.bars,
                loop_bars: notes.loop_bars, name: notes.name, notes: notes.notes}}) ?? null
            if (code === null) {return `${says}: not done, no knowledge base`}
            const claimed = this.claim(agent, ["project.script"], reason)
            if (!claimed.ok) {return `${says}: not done, ${claimed.holder.replace("agent:", "")} is running a script`}
            try {
                const status = await this.request(agent, {op: "script", code, description: `${label}: ${says}`}, at(1), now.at.seq, reason,
                    track, undefined, activity, {by: "code"})
                return status.state === "applied" ? says : `${says}: not done (${status.reason}: ${status.detail ?? ""})`
            } finally {
                this.release(agent, ["project.script"])
            }
        })
        const values = recall.values.map(({ref, to, beats, bar, says}) =>
            performStep(this, agent, {plan: beats > 0 ? {op: "ramp", ref, to, beats} : {op: "set", ref, to}, when: at(bar), says, activity, decided: {by: "code"}}, reason, track))
        const all = Promise.all([...glide, ...scripts, ...restored, ...values]).then(results => {
            const failed = results.filter(result => notDone(result))
            this.#log.write("take", {recalled: label, scripts: recall.scripts.length, values: recall.values.length, failed})
            const real = failed.filter(result => !/cancelled/.test(result))
            if (real.length > 0) {this.say(agent, `Part of bringing that version back didn't land: ${real.join("; ")}.`)}
        })
        void all
        return [...(recall.tempo === null ? [] : [recall.tempo.says]), ...recall.scripts.map(script => script.says), ...recall.values.map(value => value.says)].filter(text => text !== "")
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
        if (!this.#gateway.available("fast_path") || answersQuestion(history) || KeepAsked.test(message)) {return false}
        const full = await this.snapshot("full")
        const judged = await triage(this.#gateway, this.modelLog(), triageState(full ?? snapshot), message, history).catch(error => {
            this.#log.write("error", {where: "triage", error: String(error)})
            return null
        })
        if (judged === null) {return false}
        this.#landsWith = {message, judged}
        // An effect asked for, whoever does it (2026-12-08, session ceddee08: "add bit crusher and delay" went to the
        // Team Lead, path 0.8, and its effects came with no panels): its panels by code all the same.
        // Never a style's message: its effects come with the style, no panels (2026-12-08, "make it jazz" got the vibes' delay's).
        if (genresIn(message).length === 0 && ((judged.path === "effect" && judged.pathP >= SurePath) || (judged.action === "add" && judged.actionP >= Sure && judged.effect !== "other" && judged.effectP >= Sure)
            || EffectNamed.some(([, words]) => words.test(message)) && /\b(add|put|give|throw|stick|try)\b/i.test(message))) {this.#effectAsked = message}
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
            : mixed !== null ? memberActor([mixed.step, ...mixed.also ?? []].some(step => step.plan.op === "set" && step.plan.ref.endsWith(".mix.mute")) ? "arranger" : "mix_engineer")
            : single !== null ? memberActor(this.#effectMember(message, judged.effect))
            : member !== undefined && (MemberNames as readonly string[]).includes(member) ? memberActor(member as MemberName) : "agent:team_lead"
        // Its own direction on the board, so the edit is owned (the ledger) and an effect it adds gets its knob (#effectKnob);
        // its card named by what was done.
        const direction = this.board.direction(message)
        this.board.title(direction.id, fast.says.replace(/[.!]+$/, ""))
        if (full !== null) {void this.keepTake(`${DirectionTake}${direction.id}`, 0, BeforeTake, Promise.resolve(full))}
        const dialed = mixed !== null && this.#mixDial(agent, [mixed.step, ...mixed.also ?? []].map(step => step.plan), snapshot, direction.id, mixed.drums)
        this.say(agent, dialed ? `${fast.says} A dial for it is in the Mix panel on my card.` : fast.says, direction.id)
        // The Team Lead's session never saw this exchange (its conversation is only its own turns), so a follow-up
        // ("more", "again", "too much") would reach it without what it follows (2026-12-03, session 04ff53b7: "turn the
        // piano down" done here, then "more" read as more chords).
        this.#captain.notice(`The producer said "${message}" and code did it at once, in ${agent.replace("agent:", "")}'s name: "${fast.says}". A follow-up ("more", "again", "less", "too much") continues this.`)
        if (single === null && full !== null) {void this.#tweakDial(agent, judged, message, full, direction.id).catch(error => this.#log.write("tweak_dial", {error: String(error)}))}
        for (const step of fast.steps) {
            void performStep(this, agent, {...step, decided: {by: "jev", ms: judged.ms}, activity: {direction: direction.id}}, message).then(result => {
                if (notDone(result)) {this.say(agent, `That didn't land: ${result.replace(/^.*?: not done/, "not done")}.`, direction.id)}
            }, error => this.say(agent, `That didn't land: ${String(error)}.`, direction.id))
        }
        // A strip device moved (an EQ's tone, a compressor's squash) gets its panel on the mover's card, to ride from there.
        const panel = single?.panel
        if (panel !== undefined) {
            const tempo = snapshot.timeline.bpm
            setTimeout(() => void this.#offerPanel(agent, panel, direction.id).catch(error => this.#log.write("tweak_dial", {error: String(error)})), 3 * 60000 / tempo)
        }
        return true
    }

    // ---------- what a message merits: a tweak's dial, its member and control (triage.ts) ----------

    // A level or pan moved for a message gets a direct dial for it in the mix engineer's Mix panel, around where it
    // went, to set it exactly (2026-12-06, the producer: "when i ask the hihats to be turned down, the mix engineer
    // should do that but also give me a control so i can be more precise"). One per part and parameter, re-centred on
    // each move; the panel's oldest gives way when it's full.
    // The mix engineer's panel of level and pan dials.
    static readonly MixPanel = "Mix"

    // The same dial for a level or pan the Team Lead set with its adjust tool (2026-12-09, session 60e53fe9: "lower the
    // pad" went to -22 dB with no dial; the model didn't offer one).
    mixDial(plan: Plan, snapshot: Snapshot, direction: string): boolean {return this.#mixDial(memberActor("mix_engineer"), [plan], snapshot, direction)}

    #mixDial(agent: Actor, plans: ReadonlyArray<Plan>, snapshot: Snapshot, direction: string, drums?: string): boolean {
        // Each a ramp of one part's level or pan, or of its kit's named drums' pads (drums: "hats"), bound together.
        const moves = plans.flatMap(plan => {
            const found = plan.op === "ramp" ? /^(t\d+|master)\.(?:mix|pad\d+)\.(volume|pan)$/.exec(plan.ref) : null
            return found === null || plan.op !== "ramp" ? [] : [{ref: plan.ref, to: plan.to, part: found[1], what: found[2]}]
        })
        if (moves.length === 0 || moves.length !== plans.length || moves.some(move => move.part !== moves[0].part || move.what !== moves[0].what)) {return false}
        const {part, what} = moves[0]
        const track = part === "master" ? "Master" : snapshot.tracks.find(candidate => candidate.ref === part)?.name ?? part
        const name = drums === undefined ? track : `${track} ${drums}`
        const volume = what === "volume"
        // A level from far under to the top (2026-12-07, the producer: wanted a level past the dial's ends; it was 12 dB each way).
        const span = (at: number) => volume ? {from: Math.max(-60, Math.min(-48, at - 12)), to: 6} : {from: -1, to: 1}
        const first = span(moves[0].to)
        const ref = `c:mix_${part}_${drums === undefined ? "" : `${drums.replace(/\W+/g, "_")}_`}${what}`
        const panel = this.controls().filter(control => control.owner === agent && control.group === Coordinator.MixPanel)
        if (panel.some(control => control.ref === ref)) {this.removeControl(agent, ref)}
        else if (panel.length >= MaxGroup) {this.removeControl(agent, panel[0].ref)}
        const dB = (value: number) => `${value > 0 ? "+" : ""}${Math.round(value)} dB`
        const said = this.offerControl(agent, {ref, kind: "direct", widget: "dial", group: Coordinator.MixPanel, direction,
            label: (volume ? name : `${name} pan`).slice(0, 30), low: volume ? dB(first.from) : "left", high: volume ? dB(first.to) : "right",
            meaning: `The ${name}'s ${volume ? "level" : "pan"}, set by hand`, value: (moves[0].to - first.from) / (first.to - first.from),
            bind: moves.map(move => ({ref: move.ref, ...span(move.to)}))})
        if (!said.startsWith(Offered)) {this.#log.write("tweak_dial", {ref, said})}
        return said.startsWith(Offered)
    }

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
            low: "as it was", high: `more ${word.toLowerCase()}`.slice(0, 30), meaning: `How ${word.toLowerCase()} the ${track.name} plays: ${Tweaks[judged.tweak as keyof typeof Tweaks]}`, value, direction})
        if (!said.startsWith(Offered)) {return this.#log.write("tweak_dial", {ref, said})}
        this.ledger.dial(ref, direction)
        await this.keepTake(ref, 0, BeforeTake, Promise.resolve(before))
        this.say(agent, `There's a ${word.toLowerCase()} dial for the ${track.name} on my card.`, direction)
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

    // ---------- jobs (jobs.ts) ----------

    assign(direction: Direction, anchor: Anchor | null, task: Piece): string {return this.#jobs.assign(direction, anchor, task)}
    jobLate(id: string | null, text: string, direction?: Direction): void {this.#jobs.jobLate(id, text, direction)}

    // ---------- styles (styling.ts) ----------

    soundsAgainst(style: Genre, snapshot: Snapshot): string[] {return this.#styling.soundsAgainst(style, snapshot)}
    templates(): Map<string, Template> {return this.#styling.templates()}
    rules(styles: ReadonlyArray<string>): Rule[] {return this.#styling.rules(styles)}
    learn(rule: Rule, part: Partial<PartSpec> | null): Promise<string> {return this.#styling.learn(rule, part)}
    keepGroove(part: string, said: string): Promise<string> {return this.#styling.keepGroove(part, said)}
    get lastStyle(): string {return this.#styling.lastStyle}
    // A part on another sound, the producer naming none ("switch the main melody to a new instrument"), by code (2026-12-07,
    // the producer: way too slow for a 5 minute demo; session 5dc69962, the sound designer's piece took 14 s of model
    // turns, 29 s from the message to the kalimba): a choice of its sound on the sound designer's card (its own first,
    // then the library's best for its role), moved to the next one, switched at once as a pick is (#switchSound).
    // The producer mixing by hand: a level dial for each playing part in the mix engineer's Mix panels, by code
    // (2026-12-07, session 7497f5e1: "let me mix the active tracks", then "via controls"; the Team Lead only said go ahead
    // and pointed at the lofi dial and the bass's EQ). The loudest parts first, MaxGroup a panel, two panels at most;
    // each dial from far under its level to +6 dB, where it is now, as a hand's own edit.
    async mixControls(direction: Direction): Promise<string> {
        const snapshot = await this.snapshot()
        if (snapshot === null) {return "Not done: no snapshot of the project."}
        const agent = memberActor("mix_engineer")
        const playing = snapshot.tracks.filter(track => track.kind === "notes" && !track.mix.mute && track.mix.volume > -59.5)
            .sort((a, b) => b.mix.volume - a.mix.volume).slice(0, 2 * MaxGroup)
        if (playing.length === 0) {return "Not done: no part is playing."}
        this.controls().filter(control => control.owner === agent && control.group?.startsWith(Coordinator.MixPanel))
            .forEach(control => this.removeControl(agent, control.ref))
        const dB = (value: number) => `${value > 0 ? "+" : ""}${Math.round(value)} dB`
        const offered: string[] = []
        playing.forEach((track, index) => {
            const at = track.mix.volume, span = {from: Math.max(-60, Math.min(-48, at - 12)), to: 6}
            const group = index < MaxGroup ? Coordinator.MixPanel : `${Coordinator.MixPanel} 2`
            const said = this.offerControl(agent, {ref: `c:mix_${track.ref}_volume`, kind: "direct", widget: "dial", group, direction: direction.id,
                label: track.name.slice(0, 30), low: dB(span.from), high: dB(span.to), meaning: `The ${track.name}'s level, set by hand`,
                value: (at - span.from) / (span.to - span.from), bind: [{ref: `${track.ref}.mix.volume`, ...span}]})
            if (said.startsWith(Offered)) {offered.push(track.name)} else {this.#log.write("tweak_dial", {ref: `c:mix_${track.ref}_volume`, said})}
        })
        if (offered.length === 0) {return "Not done: the mix engineer's card had no room."}
        this.say(agent, `A level dial for each part playing is in the Mix panel${offered.length > MaxGroup ? "s" : ""} on my card: ${offered.join(", ")}.`, direction.id)
        return `Done: level dials on the mix engineer's card for ${offered.join(", ")}; the mix engineer told the producer. Don't offer them again.`
    }

    // A pad asked for, written by code (2026-12-07, session 0fa3f6ef: "add pads" was a model's piece, 59 s, on a copy of
    // the song's Six Sines plugin pad, and couldn't be heard even brought up to -4 dB): the song's harmony held, on the
    // library's best pad for the style (the producer's kept first; like: words for its character, "breathy", "choir",
    // matched against sound names and tags; not the style's pad layer: jazz's is its horn backgrounds), entering on the next bar
    // and fading up over 2 bars; the other pads as a choice on the composer's card.
    static readonly PadDb = -14
    async addPad(direction: Direction, like: string): Promise<string> {
        const knowledge = this.#knowledge
        const snapshot = await this.snapshot("full")
        if (snapshot === null || knowledge === null || knowledge.samples === null || knowledge.library === null) {return "Not done: no project or sound library; assign it."}
        const harmony = harmonyOf(snapshot)
        if (harmony === null) {return "Not done: no chords or melody playing to write a pad over; assign it."}
        const style = this.#styling.currentStyle === "" ? null : this.#styling.currentStyle as Genre
        const library = knowledge.library, samples = knowledge.samples
        // Its character words, each with the words pads are named or tagged for it, matched against whole words of the
        // sound's preset name and its tags in the library ("breathy": a choir's Aahs, not a Fretless Bass tagged warm).
        const Like: Record<string, string[]> = {breathy: ["breathy", "breath", "air", "choir", "voice", "aahs", "oohs", "halo"], airy: ["air", "choir", "halo", "voice"],
            choir: ["choir", "voice", "aahs", "oohs"], vocal: ["choir", "voice", "aahs", "oohs"], voice: ["choir", "voice", "aahs", "oohs"],
            warm: ["warm"], dark: ["dark", "warm"], bright: ["bright", "shimmer", "crystal"], strings: ["strings", "string"], synth: ["synth", "poly"]}
        const said = like.toLowerCase().split(/[^a-z]+/).filter(word => word.length > 2 && word !== "pad" && word !== "pads")
        // And one named a pad (Warm Pad, Sweep Pad) before an organ or a string, the producer's words first.
        const words = [...said.flatMap(word => Like[word] ?? [word]), "pad"]
        // How well it fits them: a word the producer said counts twice, one it stands for once.
        const named = (sound: { id: string, preset: string }): number => {
            const own = [...sound.preset.toLowerCase().split(/[^a-z]+/), ...(library.entry(sound.id)?.tags ?? []).flatMap(tag => tag.toLowerCase().split(/[^a-z]+/))]
            return words.filter(word => own.includes(word)).length + said.filter(word => own.includes(word)).length
        }
        // Not a sound that's a bass too, by its roles or its name (the Fretless and Double Bass are kept as pads; one read as a bass).
        const ranked = samples.sounds.filter(sound => sound.source === "soundfont" && !(library.entry(sound.id)?.roles ?? []).includes("bass") && !/\bbass\b/i.test(sound.preset))
            .map(sound => ({sound, rank: library.rank(sound, "pad", style)}))
            .filter((entry): entry is { sound: typeof entry.sound, rank: number } => entry.rank !== null && entry.rank <= 3)
            .sort((a, b) => named(b.sound) - named(a.sound) || a.rank - b.rank)
        const sound = ranked[0]?.sound ?? null
        this.#log.write("add_pad", {like, style, top: ranked.slice(0, 4).map(entry => ({id: entry.sound.id, rank: entry.rank, fit: named(entry.sound)}))})
        if (sound === null) {return "Not done: no pad sound in the library; assign it."}
        const base = "Pad", taken = snapshot.tracks.filter(track => track.name === base || track.name.startsWith(`${base} `)).length
        const name = taken === 0 ? base : `${base} ${taken + 1}`
        const bpb = snapshot.timeline.signature[0]
        const hits = held(intoRange(harmony.hits, [55, 79]), harmony.beats).map(([beat, pitch, beats]): [number, number, number, number] => [beat, pitch, beats, 0.45])
        const plan = knowledge.soundfont({sound: sound.id, name, start_db: -60, placed: true, notes: {notes: hits, loop_bars: Math.max(1, Math.ceil(harmony.beats / bpb))}}, snapshot)
        if (typeof plan === "string") {return `Not done: ${plan}`}
        const agent = memberActor("composer"), level = Coordinator.PadDb
        const step = (plan: Plan, says: string, when: When) => performStep(this, agent, {plan, when, says, decided: {by: "code"}, activity: {direction: direction.id}}, `a pad: ${says}`)
        const made = await step({op: "script", code: plan.code, description: plan.says}, plan.says, {at: "next", unit: "bar"})
        if (notDone(made)) {return `Not done: ${made}`}
        const track = (await this.snapshot())?.tracks.filter(candidate => candidate.name === name).at(-1)
        if (track === undefined) {return "Not done: the pad's track didn't appear."}
        void step({op: "ramp", ref: `${track.ref}.mix.volume`, to: level, beats: 2 * bpb}, `${name} fading in`, {at: "next", unit: "beat"})
        // The other pads as ranked for it (session 4e29ebc1: the choice, ranked apart, offered a Fretless Bass as a pad).
        const choice = newPartChoice(name, sound, library, `c:${track.ref}_sound`, style, ranked.slice(1, 4).map(entry => entry.sound))
        if (choice !== null) {this.offerControl(agent, {...choice, direction: direction.id})}
        return `Done by code: ${name} on ${sound.preset}, the song's chords held, fading in to ${level} dB over 2 bars from the next bar${choice === null ? "" : `; the composer's card has its sound choice (${choice.options!.join(", ")})`}. Reply with that in one sentence; don't assign it.`
    }

    async newSound(direction: Direction, part: string): Promise<string> {
        const snapshot = await this.snapshot("full")
        const track = snapshot?.tracks.find(candidate => candidate.ref === part) ?? snapshot?.tracks.find(candidate => candidate.name === part)
        if (snapshot === null || track === undefined) {return `Not done: no track ${part}.`}
        const existing = this.controls().find(control => control.sounds !== undefined && (control.sounds.track === track.name || control.sounds.track === track.ref))
        if (existing !== undefined) {
            const options = existing.options ?? [], next = (Math.round(existing.value) + 1) % Math.max(1, options.length)
            if (options.length < 2) {return `Not done: ${track.name} has no other sound to go to.`}
            this.#deck.control(existing.ref, next)
            return `${track.name} → ${options[next]} at the next beat, by code, its notes kept; the choice on ${existing.owner.replace("agent:", "")}'s card has ${options.join(", ")}: a pick switches it at once. Reply with that; don't assign it.`
        }
        const knowledge = this.#knowledge
        const own = track.device?.key === "Soundfont" && knowledge?.samples?.sound(track.device.sound ?? "") === null ? await this.#styling.ownSound(track) : null
        const choice = soundChoice(track, knowledge?.samples ?? null, knowledge?.library ?? null, `c:${track.ref}_sound`, null, own)
        if (choice === null || (choice.options ?? []).length < 2) {return `Not done: ${track.name} isn't on a soundfont preset the library can match; assign the sound designer a piece.`}
        const said = this.offerControl(memberActor("sound_designer"), {...choice, direction: direction.id})
        if (!said.startsWith(Offered)) {return `Not done: ${said}`}
        this.#deck.control(choice.ref, 1)
        return `${track.name} → ${choice.options![1]} at the next beat, by code, its notes kept; the sound designer's card has the choice (${choice.options!.join(", ")}): a pick switches it at once. Reply with that; don't assign it.`
    }

    restyle(direction: Direction, anchor: Anchor | null, style: string, overBars: number, leaveOut: ReadonlyArray<string> = []): Promise<string> {
        return this.#styling.restyle(direction, anchor, style, overBars, leaveOut)
    }
    styleMix(direction: Direction, style: string): string {return this.#styling.styleMix(direction, style)}
    // The producer's version of the song, kept for a template review (templateReview.ts; main.ts, POST /review).
    async keepForReview(): Promise<string> {
        const snapshot = this.#project === null ? null : await this.snapshot("full")
        if (snapshot === null) {return "no project open"}
        this.#log.write("review_snapshot", {by: "producer", style: this.#styling.lastStyle, snapshot})
        return `kept ${this.#project}${this.#styling.lastStyle !== "" ? ` (${this.#styling.lastStyle})` : ""}`
    }

    // ---------- a request's card while the team is on it ----------

    // A request is being worked out while the Team Lead's turn on it runs (the newest request) or its edits are still to
    // land; then it has landed, and its card is drawn settled (2026-12-07, the producer: a different card style while a
    // message is being interpreted, so the resolution of a direction is clearer).
    #working = new Set<string>()
    #watchWorking(): void {
        const open = this.board.cards().filter(card => card.state === "open").sort((a, b) => a.t - b.t)
        const newest = open.at(-1)?.id
        for (const card of open) {
            const working = this.board.busy(card.id) || (card.id === newest && this.#captain.turning)
            if (working === this.#working.has(card.id)) {continue}
            if (working) {this.#working.add(card.id)} else {this.#working.delete(card.id)}
            this.#send({type: "direction", card: {...card, working}})
        }
        for (const id of [...this.#working]) {if (!open.some(card => card.id === id)) {this.#working.delete(id)}}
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
            if (status.state !== "applied") {return []}
            this.#deck.renamed(pairs)
            return pairs.map(({from, to}) => `${from} → ${to}`)
        } finally {
            this.release("agent:team_lead", ["project.script"])
        }
    }

    // An effect the producer asked for gets a knob (2026-11-25: "put a reverb on master", then "more reverb", and no
    // control to ride): when an edit made for a message Jev judged one effect adds one, code offers a direct dial on
    // the Team Lead's card bound to its amount (wet or mix), and the Team Lead says so. Only for that message's first
    // effect: a style direction's effects get none, so the card doesn't fill up.
    // A message naming effects (2026-12-08, session ceddee08: "add bit crusher and delay" on five parts): a panel for
    // each effect it names (at most MaxEffectPanels), the first one added, riding the same effect on every part the
    // direction adds it to; naming none, its first effect's, as before.
    #effectPanels = new Map<string, { owner: Actor, refs: string[], ready: Promise<void> }>()
    async #effectKnob(request: Apply, status: Status, activity: Activity | undefined): Promise<void> {
        const asked = activity === undefined ? undefined : this.board.textOf(activity.direction)
        if (this.#effectAsked === null || asked !== this.#effectAsked || activity === undefined || request.plan.op !== "add_effect") {return}
        const added = touchedBy(request.plan, status).effects.find(effect => effect.change === "added")
        if (added === undefined) {return}
        const device = request.plan.device
        const named = EffectNamed.filter(([, words]) => words.test(asked)).map(([key]) => key)
        if (named.length > 0 ? !named.some(key => key.split("|").includes(device)) : [...this.#effectPanels.keys()].some(other => other.startsWith(`${activity.direction}/`))) {return}
        const key = `${activity.direction}/${named.find(keys => keys.split("|").includes(device)) ?? device}`
        const kept = this.#effectPanels.get(key)
        if (kept === undefined) {
            if ([...this.#effectPanels.keys()].filter(other => other.startsWith(`${activity.direction}/`)).length >= MaxEffectPanels) {return}
            // On the card of the member the request landed with (a reverb the mix engineer's, a crusher the sound designer's):
            // a panel of the settings it's ridden by and a bypass switch (panels.ts), one slot on the card.
            const owner = memberActor(this.#effectMember(asked, EffectKinds[device] ?? this.#landsWith?.judged.effect ?? "other"))
            const ready = (async () => {
                // After its fade-in (a beat, page/Adapter.ts EffectFadeBeats), so the knob starts where the effect settles.
                const tempo = (await this.snapshot())?.timeline.bpm ?? 120
                await new Promise(resolve => setTimeout(resolve, 1.5 * 60000 / tempo))
                await this.#offerPanel(owner, added.ref, activity.direction)
            })()
            this.#effectPanels.set(key, {owner, refs: [added.ref], ready})
            return ready
        }
        // The same effect on another part: its panel rides them all, under one title.
        kept.refs.push(added.ref)
        await kept.ready
        const first = kept.refs[0]
        const panel = this.controls().filter(control => control.owner === kept.owner && control.bind?.some(bind => bind.ref.startsWith(`${first}.`)))
        for (const {owner: _owner, ...control} of panel) {
            const bind = control.bind ?? []
            const more = kept.refs.slice(1).flatMap(ref => bind.filter(one => one.ref.startsWith(`${first}.`)).map(one => ({...one, ref: `${ref}${one.ref.slice(first.length)}`})))
            const group = control.group === undefined ? undefined : `${control.group.replace(/ on .*$/, "")} on ${kept.refs.length} parts`.slice(0, 40)
            this.offerControl(kept.owner, {...control, ...(group !== undefined ? {group} : {}),
                bind: [...bind.filter(one => one.ref.startsWith(`${first}.`)), ...more].slice(0, 16)})
        }
    }

    // A direct dial a model offers on one effect parameter, over that parameter's natural range (panels.ts naturalSpan),
    // not the span it guessed (2026-12-08, session 16c7d3bc: the Team Lead's delay dials), its value where the parameter
    // is now. Anything else as given.
    async naturalDial<C extends Omit<Control, "owner">>(control: C): Promise<C> {
        const bind = control.bind ?? []
        const found = bind.length === 1 && control.kind === "direct" && control.widget === "dial" ? /^((?:t\d+|master)\.fx\d+)\.(.+)$/.exec(bind[0].ref) : null
        if (found === null) {return control}
        const snapshot = await this.snapshot()
        const device = [...snapshot?.tracks.flatMap(track => track.effects) ?? [], ...snapshot?.master.effects ?? []].find(effect => effect.ref === found[1])
        const span = device === undefined ? null : naturalSpan(device.key, found[2], this.#catalog)
        if (span === null) {return control}
        const now = device!.params?.find(param => param.ref === bind[0].ref)?.value
        const value = now === undefined ? control.value : Math.max(0, Math.min(1, (now - span.from) / (span.to - span.from)))
        return {...control, low: span.low, high: span.high, value, bind: [{ref: bind[0].ref, from: span.from, to: span.to}]}
    }

    // Automation like the producer's latest gesture on a parameter, by code (gesture.ts; 2026-12-08, session ca60f932:
    // "erratic, rhythmic crunch similar to mine" went to a worker, 17 s, and came back unlike it and too late to play).
    // Loop on: over the loop's bars, every pass. Loop off: from the next bar for `bars` bars.
    async automateLike(direction: Direction, ref: string, bars: number, rhythmic: boolean): Promise<string> {
        const snapshot = await this.snapshot("playback")
        if (snapshot === null) {return "Not done: no project open."}
        const bpb = snapshot.timeline.signature[0]
        const gesture = gestureOf(this.#handChanges, ref, bpb)
        if (gesture === null) {return `Not done: no gesture of the producer's on ${ref} to go by; assign it.`}
        const loop = snapshot.playback.loop
        // Loop off: an 8-bar pass, repeating until the producer stops it (to the song's end, 64 bars at least), or for
        // the bars they named (2026-12-08: 8 bars and done, "it worked well for a bit and then stopped").
        const next = snapshot.playback.bar + 1
        const songEnd = Number(snapshot.timeline.length.split(".")[0])
        const [from, to] = loop.on ? [Number(loop.from.split(".")[0]), Number(loop.to.split(".")[0])] : [next, next + (bars > 0 ? Math.min(8, bars) : 8)]
        const until = loop.on ? undefined : bars > 0 ? next + Math.min(128, bars) : Math.max(songEnd, next + 64)
        if (to <= from) {return "Not done: no bars to write it over; assign it."}
        const points = likeGesture(gesture, (to - from) * bpb, rhythmic, direction.id)
        const agent: Actor = /\.fx\d+\./.test(ref) ? "agent:sound_designer" : "agent:mix_engineer"
        const value = (number: number) => String(Math.round(number * 100) / 100)
        const says = `${ref} like the producer's gesture, bars ${from}–${(until ?? to) - 1}`
        const done = await performStep(this, agent, {plan: {op: "automate", ref, from, to, points, ...(until !== undefined && until > to ? {until} : {})},
            when: {at: "asap"}, says, decided: {by: "code"}, activity: {direction: direction.id}}, `the producer's gesture on ${ref}, as automation`)
        this.#likeAutomations.push({direction: direction.id, ref, value: gesture.moves[gesture.moves.length - 1].value})
        this.#log.write("board", {event: "automate_like", ref, from, to, until: until ?? null, points: points.length, low: gesture.low, high: gesture.high, interval: gesture.interval, rhythmic})
        return `${done} (${points.length} moves between ${value(gesture.low)} and ${value(gesture.high)}, about every ${value(gesture.interval)} beats as the producer's were${rhythmic ? ", stepped on the sixteenths" : ", gliding"}${loop.on ? ", every pass of the loop" : bars > 0 ? `, for ${bars} bars` : ", an 8-bar pass repeating until the producer stops it (\"stop\" or ✗ on its card; stop_like ends it)"}). Reply in one sentence.`
    }

    // A gesture's likeness ended from the next beat, gliding to where the hand left it: the producer's "stop", or ✗ on its card.
    readonly #likeAutomations: Array<{ direction: string, ref: string, value: number }> = []
    async stopLike(direction: Direction | null, ref?: string): Promise<string> {
        const family = direction === null ? null : this.board.family(direction.id)
        const ending = this.#likeAutomations.filter(like => (ref === undefined || like.ref === ref) && (family === null || ref !== undefined || family.includes(like.direction)))
        if (ending.length === 0) {return "Nothing to stop: no automation like the producer's gesture is playing."}
        const said: string[] = []
        for (const like of ending) {
            this.#likeAutomations.splice(this.#likeAutomations.indexOf(like), 1)
            const agent: Actor = /\.fx\d+\./.test(like.ref) ? "agent:sound_designer" : "agent:mix_engineer"
            said.push(await performStep(this, agent, {plan: {op: "modulate", ref: like.ref, low: like.value, high: like.value, beats: 4, shape: "sine"},
                when: {at: "asap"}, says: `${like.ref}: its automation stopped`, decided: {by: "code"}, ...(direction !== null ? {activity: {direction: direction.id}} : {})}, "the gesture's automation stopped"))
        }
        return said.join(" ")
    }

    // A device's panel on a member's card, and they say so (or, already there, the card has it).
    async #offerPanel(knobOwner: Actor, ref: string, direction?: string): Promise<void> {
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
        const said = panel.map(control => this.offerControl(knobOwner, {...control, ...(direction !== undefined ? {direction} : {})}))
        if (said[0]?.startsWith(Offered)) {
            const dials = panel.filter(control => control.widget === "dial").map(control => control.label.toLowerCase())
            this.say(knobOwner, `The ${plainName(device)} has its own panel on my card: ${dials.length > 0 ? `${dials.join(", ")}, and ` : ""}an on/off switch.`, direction)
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
        this.handCount += 1
        event.changes.forEach(({ref, label, from, to}) => this.#handChanges.push({t: event.t, pos: event.pos, ref, label, from, to}))
    }

    // The producer's changes from index on, folded per parameter (first from, last to), in words; and the index to
    // ask from next time. A parameter moved and put back is left out.
    handChanges(from: number): { lines: string[], next: number } {
        const folded = new Map<string, { label: string, from: number, to: number, pos: string, t: number, low: number, high: number, moves: number, first: number }>()
        // Asked from past the end: the list was cleared (another project), so from its start.
        this.#handChanges.slice(from > this.#handChanges.length ? 0 : from).forEach(change => {
            const was = folded.get(change.ref)
            folded.set(change.ref, {label: change.label, from: was?.from ?? change.from, to: change.to, pos: change.pos, t: change.t,
                low: Math.min(was?.low ?? change.from, change.from, change.to), high: Math.max(was?.high ?? change.from, change.from, change.to),
                moves: (was?.moves ?? 0) + 1, first: was?.first ?? change.t})
        })
        const value = (number: number): string => String(Math.round(number * 100) / 100)
        // A gesture's shape too, not only where it ended (2026-12-08, session ca60f932: the crunch ridden 0.20 up to
        // 0.40 and back read "0.20 → 0.24", and its imitation stayed near 0.24).
        const lines = [...folded].filter(([, change]) => change.high - change.low > 1e-6).map(([ref, change]) =>
            `${change.label} (${ref}): ${value(change.from)} → ${value(change.to)}${change.moves > 2 ? ` (a gesture: ${change.moves} moves over ${Math.max(1, Math.round((change.t - change.first) / 1000))} s, between ${value(change.low)} and ${value(change.high)}; automate_like writes one like it)` : ""}, at ${change.pos}, ${Math.round((Date.now() - change.t) / 1000)} s ago`)
        return {lines, next: this.#handChanges.length}
    }
}
