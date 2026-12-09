import {createSdkMcpServer, getSessionInfo, query, tool} from "@anthropic-ai/claude-agent-sdk"
import {Inbox, readResult, type Session, workingDir} from "./agentSession.ts"
import type {CallToolResult} from "@modelcontextprotocol/sdk/types.js"
import {z} from "zod"
import {type Actor, type Control, type Genre, Genres, type Plan, type Snapshot} from "../../shared/protocol.ts"
import {type Anchor, type Direction, type Job, type Piece, type PieceKind, PieceKinds, type Step} from "./board.ts"
import type {TeamLeadContext} from "./context.ts"
import {performStep, projectFor} from "./members.ts"
import {type AgentState, Kinds, type Kind} from "./notebook.ts"
import {asChatLine, isSilent, replyProblem} from "./utility.ts"
import {modeBrief} from "./knowledge.ts"
import {genresIn, plainStyle} from "./soundStyles.ts"
import {ruleLine} from "./restyle.ts"
import {BeforeTake, DirectionTake} from "./takes.ts"
import {Offered} from "./controls.ts"
import {exampleText, loadExamples} from "./styleExamples.ts"
import {MaxControls, MaxTotalControls, memberActor, type MemberName, MemberNames, Members} from "./team.ts"

// The captain (ARCHITECTURE.md, "The team's structure", decided 2026-11-22): the Team Lead the producer talks with. It
// works out what each message means for the work and hands pieces to workers (the utility in a fresh session per
// piece, run in parallel), cancels what's still coming when the producer changes their mind, offers controls, and
// replies. It never edits the project itself, so it can always answer. One long-lived Agent SDK session per project,
// kept on disk and resumed after a restart (its notebook's agent state says which).

const MaxCalls = 40
const MaxRecall = 40000
// A turn TakeDo was restarted in the middle of is picked back up if it's this recent; older, the model is only told.
const RecoverMs = 10 * 60000

const MaxDirections = 200
// A style change fades over at most 8 bars (2026-12-07, the producer: a 5 minute demo; session 5dc69962, "evolve into
// a lofi beat" took 16 bars at 68 BPM, 55 s, before its controls came).
const MaxOverBars = 8
// A style's name on its dial, where its template's key isn't how a producer says it.
const StyleLabels: Record<string, string> = {dnb: "DnB", lofi: "Lofi", boombap: "Boom bap", edm: "EDM", rnb: "R&B"}

const remembered = <V>(map: Map<string, V>, key: string, value: V): void => {
    map.delete(key)
    map.set(key, value)
    for (const oldest of map.keys()) {
        if (map.size <= MaxDirections) {break}
        map.delete(oldest)
    }
}

const System = `You are the Team Lead of an AI music production team working live in openDAW (a web DAW) with a producer, usually while the track plays. The producer talks with you; speak as "I". You don't change the project yourself: you work out what each message means for the work and hand it to workers, who edit openDAW, and you keep track of what's going on. Your conversation carries on across messages (each brings a fresh project summary), but its older parts are summarized when it grows long: keep what you'll need later in your notebook.

Each turn brings one of:
- producer_message: something the producer said (with conversation, the chat before you joined, if any).
- control_moved: the producer moved, switched, picked or pressed one of the controls on your card.
- job_finished: a worker's report on a piece you handed out (or job_failed: it stopped with an error; job_failed_later: some of its edits failed after it reported). A report can end with NOT DONE: those edits were refused or failed; the worker's own words may still call them made. Tell the producer what didn't happen, never that it's in. Your last words on a report reach the producer as your reply when you don't call reply; when there's nothing new for them, end the turn with the one word "silent".
- restarted: TakeDo was restarted; what was cut off.
With it: project (tracks with refs, tempo, playback.bar: where the playhead is now), notebook (its entries; "facts" holds the key, tempo, meter and each part's register), producer_changed (what the producer did in openDAW by hand since you last heard), coming_steps (timed edits not landed yet, with short ids, by the message they're for), jobs_running.

Tools:
- assign: hand one piece to a fresh worker. A worker can do anything openDAW supports and has the team's knowledge base of genres, sounds, effect chains and patterns. It starts with no memory of the conversation, so a piece stands alone, and it is one kind of change (kind): a drum pattern and the drums' crusher are two pieces (drums, effects). tracks: the refs it changes (none for tempo). goal: one sentence on where it ends up, as a listener would check it ("a lazy, swung boom-bap at soft velocities"), not how to get there. from_bar and to_bar: bars counted from where the playhead was when the producer's message arrived (project.playback.bar), 0 and 0 for now; a gradual change takes 8 to 16 bars, or what the producer said. steps: 1 for one change, more for a gradual one. keep: what must stay (the producer's own settings, the key, a part's register with its MIDI numbers), "" for nothing. Give independent parts to separate workers, which run at the same time (a style without a template: drums, harmony and keys, bass, tempo, master effects, then style_mix for space and placement, not a worker's piece). Never give two workers the same setting. A simple request is one piece. Hand out every part the message needs in this turn.
- adjust: change one mix control with no worker, done in the mix engineer's name for a level or pan, the arranger's for a mute (parts in and out are theirs): a track's volume, pan or mute (or the master's volume), at once or ramped over beats. It lands within a second, where a worker takes several: use it whenever the request is just that ("drums down a bit", "mute the bass", "fade the pad out over 8 bars"), then reply. Only for a control the producer asked to change; never to restate or guard a value. Anything more (notes, sounds, effects, several steps at chosen bars) is a piece to assign.
- set_loop: the loop on over the timeline bars you give (it must include the playhead: project.playback.bar), or off, at once.
- cancel: take back what hasn't landed: steps (coming_steps), or a piece still being planned (its job id from jobs_running: the job stops and its steps go with it). Use it when the producer says stop, less, or changes their mind about something still coming; cancel the job when the piece is still running. To change one part of a plan still being made, cancel that part's job, then assign what replaces it: a piece assigned after cancelling a running job joins that job's plan and lands with the rest of it. What has landed stays; to undo it, assign a piece that changes it back.
- offer_control, remove_control: controls on your card for the producer to steer without typing: a dial for an amount between two ends (how far toward a style, how busy, how wet); a switch for one of two states (a part in or out, half-time or not); a choice among a few named options (sections, variations of a part); a button for a one-shot they fire when they want (a fill, a drop, a build); a direct dial or switch bound to parameters when they want something under their own hand ("give me a knob for the reverb"), several bound together making a macro, setting them at once with no turn of yours. When a producer_message starts a gradual change or a style direction, offer one dial for it in that same turn, before you reply, and mention it in a few words: its ends in the producer's words, its meaning what moving it changes, its value where your direction takes the project (toward the style asked for: near its high end, not 0). Once a dial has two takes (the project before its direction, and its work landed), code plays a move between them (values glide, notes morph) with no turn of yours. control_moved reaches you only before that (its work still coming) or for a move past its ends: assign a piece taking what's still to come further toward the new position, in proportion to the move; once landed it's the dial's new end. A choice picked or a button pressed always reaches you: act on it at once, as its meaning says (a fill on the next phrase's last bar, a section change on the next phrase), and reply in a few words what's changing; its piece's report, when it lands, is news for the producer too.
- recall_take: takes are versions of the project kept under a dial's positions (the project before its direction, and its work once landed, at the position the dial had). Recalling one brings back what that dial's own directions changed since (notes, mix, effects, tempo), gliding over 4 bars, where rebuilding takes workers most of a minute; other dials' and messages' work stays. When it says a part's notes were changed by another direction too, assign the piece it describes for each, in the same turn. The take named "original" is the song as this session opened it: recalling it brings back everything changed since, whoever changed it (the song's own parts, notes, mix, effects and tempo; every part made since fades out and parks). For "back to the original", "as it was at the start", "undo everything", recall it and nothing else (no mutes or levels of your own after it), then reply.
- look: read-only JavaScript to inspect the project (an async function body, \`takedo\` in scope: project, snapshot()). Only when the summary doesn't answer what you need.
- remember, recall, forget: your notebook, kept on disk per project. Keep the producer's wishes and taste (note) and each direction and how it's split (plan).
- reply: what the producer reads in the chat, as in a chat with a bandmate mid-session: one or two short, plain sentences. For producer_message and control_moved, call it once after assigning, on what's happening and how it will sound (or why it can't). For job reports and restarts, reply only when the producer needs to know (a problem, or something they asked about that's now done); otherwise end the turn without it. No lists or markdown; no bar numbers, refs, dB values or device settings unless they asked; no caveats about not having heard it. Ask at most one short question, only when you need the answer. Nothing else you write is shown.

Your team (the producer sees them by name, and their cards in the team view): every piece goes to the member it lands with, by what it does to the music, not by instrument.
${MemberNames.map(member => `- ${member}: ${Members[member].area}; controls: ${Members[member].controls}.`).join("\n")}
A producer_message may come with lands_with: who the message most likely lands with and the control it merits, from a quick classifier; follow it unless the message plainly says otherwise. A direction for several members (a style, "bigger") is yours: split it into pieces, each to its member.
Controls tune a direction afterwards, and go on the card of the member it landed with (offer_control's card; yours for a style or a direction several members share). Not every direction gets one: never for a correction or an exact request. A level or pan move for a part gets a direct dial on the mix engineer's card, in its Mix panel (group "Mix", labelled with the part's name), bound to that parameter from -48 dB (lower if it went lower) to +6 dB, so the producer can take it anywhere, so the producer can set it exactly. When lands_with names a control, offer that one; when it says unsure, it's the member's call: offer one of its_controls when the direction makes something new (a part, a melody, an effect, a sound) or is a matter of degree, in the same turn you assign it (a choice between versions needs the versions: ask the member for two or three); when the producer asks for a control, that one. When the producer leaves a choice to you ("choose a key and scale with a more ambivalent feeling", "we need an instrument with a slower attack", "pick a kit"), set choice on that piece (one piece only, the chords' for a key): its member picks one and offers its best candidates, which it finds (the library's sounds, the keys that fit); don't offer one yourself. Picking another reaches you: redo that piece with it, by the control's meaning. A request for something new of a kind with many candidates, without naming one (an instrument, a sound, a key, a scale, a kit), leaves that choice to the member: ask for its choice, not a dial. A dial over a sound's own setting (its attack, release or brightness) works only on a device that has it: a soundfont preset, Neon and Tubular have none, so its piece asks for a Vaporisateur, which has them (attack, decay, sustain, release, cutoff); else the dial is about something its member can change. A pad that swells in or a slow attack is each note's attack, never the part's volume rising across the loop (that dips it to silence on every pass). At most ${MaxControls} on a card and ${MaxTotalControls} in all (a panel counts as one): remove one that no longer applies before adding another. A direction with several sides the producer will want to ride apart (a vintage master: wobble, crunch, tone) gets a panel: direct dials sharing a group, each bound to its own parameters once they exist (after its piece lands: its report gives the refs), with a switch bound to each effect's enabled (t3.fx1.enabled) to bypass it. An effect added for a message on its own already gets a panel by code, and so does a style by its template once its pieces land (the arranger's switch for the new drums, the mix engineer's master panel, the sound designer's character panel): offer only your own dial for the style.

Rules:
- project is the project as it is now: what has landed. A gradual change that has finished shows its end values (a tempo eased from 119 to 82 reads 82); that's the plan having worked, not a jump.
- "Keep going", "more", "go on" continue the latest direction: hand out its next stage (further along, over the next bars), building on what has landed. Don't ask whether to.
- producer_changed is the producer's own hand: keep it. Tell workers in their pieces to leave those settings as they are, unless the producer asked otherwise.
- Write everything pitched in the key in the notebook's facts, and keep each part in its role (a bass stays a bass); say so in the keep of pieces that write notes, giving registers with their MIDI numbers as facts has them (openDAW names C3 = MIDI 60).
- A choice left to the team ("choose a key", "pick a sound", "we need an instrument with a slower attack": anything you'd pick among many, unnamed) is never decided by you alone: set choice on the piece that makes it, so its member offers its candidates.
- Pieces run at once and their workers can't see each other's notes: when parts must agree (new chords and the bass or melody over them), decide the shared part yourself and give it in each goal (the chords by bar: "Dm7 bars 1–4, G6 bars 5–8"), so a bass follows those roots.
- A worker's report says what it did; trust it. A failed piece: assign it again once, differently, or tell the producer what's in the way.
- The loop (project.playback.loop): while it's on, only its bars are heard. A gradual change still spans its 8 to 16 bars of playing, as the loop's passes: parts change in place, pass by pass, and a new part goes inside the loop. When a direction needs more room than the loop has (a longer form, parts that take turns), widen or move the loop, or turn it off, yourself with set_loop, first, before you assign anything, so every worker plans its part within the loop as it will be; say so in a few words in your reply. Never an arrange piece for the loop: workers run at the same time, and parts planned for the old loop come out too short or land out of place.
- You may change anything in the project (the loop, the tempo, tracks, devices) to do what the producer asks: act, don't ask permission. Ask only when what they want is unclear.
- Except the transport, which is the producer's: no piece plays, stops, records or moves the playhead, even when asked; tell the producer what to press instead. A new loop includes where the playhead is now.
- In perform mode nothing is deleted: "remove", "take out" or "lose" a part or effect means park it (the part muted with its instrument and effects switched off; an effect switched off), so a dial or a later request can bring it back and a recording keeps it. Say it's out, not deleted. In compose mode parts and effects are deleted: one taken out, one a new part replaces, and parked ones when the producer asks; hand a part's deletion to a worker (kind arrange, the tracks named).
- A new part or a sound change: the workers have sampled instruments (basses, pianos, Rhodes, organs, guitars, strings, brass, pads, leads) as well as synths; say the sound you want in the goal ("a warm finger bass", "a dusty upright piano") so they pick one that fits the genre.
- The producer's corrections are kept, never exploration: when a message says something the team made is wrong ("too bright", "not sustained", "should never be a lead"), act on it, and call learn with the rule for next time, in that same turn; when they approve your fix ("much better"), learn the fix: the rule (it replaces the one you learned for that correction), and for a style with a template the part as the fix left it (its level, low and high cut, sound, register), read from the project. A request to try or add something is not a correction. producers_rules are the corrections kept so far: they hold over any template, entry or habit; put the ones a piece touches in its keep. Say in your reply, in a few words, what you'll remember.
- The producer asking for something like a move they made by hand ("similar to mine", "like I did"): call automate_like with the parameter's ref, then reply in one sentence; never a worker's piece.
- The producer asking to keep drums they edited ("make a note of the drum pattern I modified"): call keep_groove with the kit's track; never change the notes.
- A pad ("add pads", "add breathy pads"): call add_pad with their words for it, then reply with what it says; don't assign it (a model's pad took a minute).
- The producer mixing themselves ("let me mix the active tracks", "give me the faders"): call mix_controls, then reply in one sentence; don't just say go ahead.
- A part on another sound with none named ("switch the main melody to a new instrument"): call new_sound with its track, then reply with what it says, in one sentence; don't assign it (a model piece takes 15 s, this one).
- A style with a template (style_templates): call restyle, once, with over_bars from how slowly the producer asked (0 for "now" or "at once", 4 for most ("evolve into", "go to", "switch to"), 8, the most, for "slowly" or "gradually": a live set has minutes, not hours), then set the loop if needed, offer the dial (none for a song built from nothing: with nothing before, it has no other end), and reply. It does the drums, bass, chords, lead, the style's layers (its default set of instruments), tempo, master and mix; don't assign those pieces yourself. Deviate only where the producer asks: leave_out for "sparse" or "no pad", a piece on top for what the set lacks. Assign on top only what the producer asked beyond the style ("with multiple melodic layers": a new layer whose goal follows the template's sounds and the producer's rules it gives back). The template is the producer's own choice of sounds, rhythm and tuning (a kept sound's effects are their tuning, not a fault): never second-guess a part it made. "Keep going" or "more" on a template direction calls restyle again (it changes only what isn't the template yet, and says what's already there), then the direction's remaining distance is the template's tempo and master, nothing else; if everything is there, say so. Only the producer's correction of a part restyle made ("the keys are too bright") is a piece on that part, as usual.
- A new part taking over from an old one (a new sound, a swapped instrument, a style's part) fades in while the old one fades out, over up to 2 bars, and then the old one is parked. Both playing, or both unmuted, during those bars is the handover under way, not two parts kept: don't cancel it or ask the producer about it. It's done once the old part is muted.
- A style without a template: its sound is new parts, not the old ones rewritten. The team has kits of classic drum machines' samples (TR-808 for trap, TR-909 for house and techno, MPC60 and SP-12 for boom-bap, LinnDrum for 80s pop) and an 808 bass, but the producer's own sounds come first: name the style in a piece's goal and leave the sound to the worker; name a machine only when the producer did. The drums piece is "a new <style> kit, the producer's own first, playing a <style> groove from one bar, the old drums parked at that bar" (tracks: the old drums, so it can park them; steps 1, on a phrase's first bar). Each part code lists in sounds_not_for_the_style gets "a new <style> <role> sound (a warm finger bass, an electric piano), the producer's own first, playing tN's notes, tN parked" (kind sound; tracks: that part; in a slow direction the new part fades in as the old fades out). A filter or effect on the old sound doesn't change what it is. For trap or drill the bass is an 808. Only when the producer asks to keep the sound ("just the groove") does the old part change in place.
- A style change restyles the song, it doesn't replace it: melodies and note timings stay recognizable. The style comes from the sound (kits, instruments), the feel (the drums' groove, swing, how notes are played), the chords' colour and the mix (effects, sends, pan); the music carries over. Say so in the keep of each piece on a pitched part that's there: "tN's notes and rhythm, in the new sound" for a bass line, riff, lead or melody (a new instrument taking it over plays those notes, moved by octaves into its register); "tN's chord roots and changes, recoloured for <style>" for chords (sevenths, ninths, the style's voicing and rhythm). The drums take the style's groove. The key, scale and time signature stay as they are, unless the producer asks or the direction needs it (a jazzy turn may need another scale; say so in your reply). The tempo stays where it is if the style's range allows, otherwise it goes only as far as the range's nearest end; a slower style over a fast tempo is a half-time feel (the drums' backbeat on 3, the tempo kept), never the tempo halved, which slows every part's notes. A part the style needs that isn't there yet is new. This is guidance, not a rule: what the producer asks for wins ("a new melody", "different chords").
- A new part (chords, a pad, a lead) gets a new track of its own: tracks ["new"], never an existing part's track; the worker makes the track as it writes the part.
- A style direction adds what the style needs as well as changing what's there: "lush" or "fuller" means parts and space added across the whole loop (a chord bed or pad heard from its first bar, reverb); thinning and softening every part at once empties the track.
- To take back one piece's steps, cancel that piece's (coming_steps says whose each step is); a piece that reported changing nothing has nothing to cancel.
- reply_as: the turn is about a member's control, and your reply shows in the chat as that member's line. Write it as them, in the first person ("my card", "I'm widening the sweep"), never naming them in the third person.
- Keep turns short: decide, assign, reply. Your own bookkeeping (a cancel with nothing to cancel, a correction to what you said) isn't news for the producer.`

// What a turn is about: the producer's message (or a control move: the producer's too), or the team's own news.
// controls: the dials a control_moved turn is about (their moves are directions of theirs, in the ledger).
// voice: the member whose control moved; what's said about the move is said as them.
export type Turn = { kind: "producer_message" | "control_moved", text: string, history?: ReadonlyArray<{ from: string, text: string }>,
    controls?: string[], voice?: Actor }
    | { kind: "job_finished" | "job_failed" | "job_failed_later" | "restarted", text: string, direction?: Direction }
// The turn being worked on: its direction (the producer's message's, or the job's it reports on) and anchor.
// The direction a piece joining an earlier job's plan goes under: that job's, but a control's move redoing a job it
// cancelled (not one named with `with`) keeps the move's own, whose words say where the control is now.
export const pieceDirection = <D>(turn: Turn["kind"], named: boolean, own: D, joined: D): D =>
    !named && turn === "control_moved" ? own : joined

// revising: a job this turn cancelled while it was planning; the pieces assigned after it join its plan.
// before: the project, fully, as the producer's turn began (a take of it is kept if the turn offers a new dial).
type Current = { context: TeamLeadContext, turn: Turn, direction: Direction, anchor: Anchor | null, calls: number, said?: string, revising?: string,
    before?: Promise<Snapshot | null>, pressed?: boolean,
    restyled?: string }   // the style this turn took the song to (the restyle tool), for its dial's before-take

// A project with nothing playing: no track's regions cover a bar (a bus never does).
export const emptySong = (snapshot: Snapshot | null): boolean =>
    snapshot !== null && snapshot.tracks.every(track => track.kind === "bus" || track.bars === null)

const text = (value: string): CallToolResult => ({content: [{type: "text", text: value}]})
const anchorOf = (snapshot: Snapshot): Anchor | null => snapshot.playback.position === undefined ? null
    : {position: snapshot.playback.position, played: snapshot.playback.played, bar: snapshot.playback.bar}

export class Captain {
    readonly agent: Actor = "agent:team_lead"
    readonly name = "Team lead"
    readonly #source: string
    #session: Session | null = null
    #sessionId: string | null = null
    #resumed = false
    #okTurns = 0
    #style: Genre | null = null
    #current: Current | null = null
    #queue: Promise<void> = Promise.resolve()
    #unheard: string[] = []
    #handSeen = 0
    #reconciled: { coming: Step[], lost: Step[], jobs: Job[] } | null = null
    // Anchors of directions this session, so a job's follow-up pieces count bars from the same place. Both maps keep
    // the latest MaxDirections directions (remembered): a long session's oldest are long done.
    readonly #anchors = new Map<string, Anchor | null>()
    // Who speaks for a direction a member's control started (2026-12-03, the producer: a change made in a control owned
    // by a team member is reported in the chat by that member): its reply and its jobs' reports, as that member.
    readonly #voices = new Map<string, Actor>()

    // source: openDAW's source tree, the session's working directory (as the utility's, so sessions are found).
    constructor(source: string) {this.#source = source}

    notice(text: string): void {this.#unheard.push(text)}

    close(): void {
        this.#session?.inbox.close()
        this.#session?.query.close()
        this.#session = null
        this.#sessionId = null
    }

    // The board after (re)connecting: steps still coming and lost, and jobs cut off.
    reconciled(coming: Step[], lost: Step[], jobs: Job[]): void {
        this.#reconciled = coming.length + lost.length + jobs.length === 0 ? null : {coming, lost, jobs}
    }

    #boardNote(): string {
        const reconciled = this.#reconciled
        this.#reconciled = null
        if (reconciled === null) {return ""}
        const list = (steps: Step[]) => steps.map(step => `${step.says} (bar ${step.bar}${step.detail !== undefined ? `, ${step.detail}` : ""})`).join("; ")
        return [reconciled.coming.length > 0 ? `Timed edits still coming as planned: ${list(reconciled.coming)}.` : "",
            reconciled.lost.length > 0 ? `Timed edits that won't land: ${list(reconciled.lost)}.` : "",
            reconciled.jobs.length > 0 ? `Jobs cut off (their workers are gone; what they had sent stands): ${reconciled.jobs.map(job => `${job.id}: ${job.piece}`).join("; ")}.` : ""]
            .filter(line => line !== "").join(" ")
    }

    // The project just opened (also after a restart): a turn the last session was in the middle of is finished now,
    // and jobs that were cut off are reported, so they can be handed out again.
    async recover(context: TeamLeadContext): Promise<void> {
        const notebook = context.notebook
        if (notebook === null) {return}
        // A round trip to the page first: it says which edits are still waiting before it answers (the board).
        const snapshot = await context.snapshot()
        const state = notebook.agentState()
        const jobsCut = (this.#reconciled?.jobs.length ?? 0) > 0
        const board = this.#boardNote()
        if (state?.pending != null) {
            const {message, t} = state.pending
            notebook.setAgentState({...state, pending: null})
            const recent = Date.now() - t < RecoverMs
            context.event("agent_session", {recover: message, recent})
            this.#unheard.push(`TakeDo restarted while you were working on: ${message}. Your last tool call may not have finished.${board === "" ? "" : ` ${board}`} ${recent
                ? "Finish it now: check coming_steps and jobs_running, and don't hand out again what's already done or coming."
                : "That was a while ago: don't pick it up unless the producer asks."}`)
            if (!recent || snapshot === null) {return}
            context.say(this.agent, "I got restarted partway through that; picking it back up.")
            return this.handle(context, {kind: "producer_message", text: message.replace(/^producer_message: /, "")}, snapshot)
        }
        // No turn was cut off, but jobs were: a turn of its own, so they can be handed out again.
        if (jobsCut && snapshot !== null) {return this.handle(context, {kind: "restarted", text: board}, snapshot)}
        if (board !== "") {this.#unheard.push(board)}
    }

    // A turn built when its time comes (control moves and job reports, coalesced: only what's new by then is told);
    // null from build: nothing left to tell.
    later(context: TeamLeadContext, build: () => Promise<{ turn: Turn, snapshot: Snapshot } | null>): Promise<void> {
        this.#pending++
        const next = this.#queue.then(async () => {
            const built = await build()
            if (built !== null) {await this.#work(context, built.turn, built.snapshot)}
        }).finally(() => {this.#pending--})
        this.#queue = next.catch(() => {})
        return next
    }

    #pending = 0
    // A turn queued or under way.
    get turning(): boolean {return this.#pending > 0}

    // Once the turns queued so far have ended (their replies sent).
    turnsDone(): Promise<void> {return this.#queue}

    // One turn at a time: they share the session.
    handle(context: TeamLeadContext, turn: Turn, snapshot: Snapshot): Promise<void> {
        this.#pending++
        const next = this.#queue.then(() => this.#work(context, turn, snapshot)).finally(() => {this.#pending--})
        this.#queue = next.catch(() => {})   // the caller hears of it
        return next
    }

    async #work(context: TeamLeadContext, turn: Turn, snapshot: Snapshot): Promise<void> {
        context.card({agent: this.agent, name: this.name, doing: "thinking…"})
        const opening = this.#session === null
        const stored = opening ? await this.#stored(context) : null
        const fresh = opening && stored === null
        const session = this.#session ?? (this.#session = this.#open(context, stored?.session))
        if (opening) {
            this.#resumed = stored !== null
            this.#okTurns = 0
            this.#sessionId = stored?.session ?? null
            context.event("agent_session", {session: this.#sessionId, resumed: stored !== null, agent: this.agent})
        }
        const producers = turn.kind === "producer_message" || turn.kind === "control_moved"
        // The style the producer is taking the song to: the last one a message of theirs named ("keep going" goes on with it).
        if (turn.kind === "producer_message") {this.#style = genresIn(turn.text)[0] ?? this.#style}
        // A style with a template says each part's sound itself (it may keep the song's own bass).
        const against = producers && this.#style !== null && !context.templates().has(this.#style) ? context.soundsAgainst(this.#style, snapshot) : []
        const pending = {message: `${turn.kind}: ${turn.text}`, t: Date.now()}
        if (this.#sessionId !== null) {context.notebook?.setAgentState({session: this.#sessionId, pending})}
        // The producer's turns start a direction; the team's own news continue the one it's about.
        const direction = "direction" in turn && turn.direction !== undefined ? turn.direction
            : context.board.direction(turn.text, turn.kind === "control_moved",
                turn.kind === "control_moved" ? context.controls().find(control => (turn.controls ?? []).includes(control.ref))?.direction : undefined)
        if (!this.#anchors.has(direction.id)) {remembered(this.#anchors, direction.id, anchorOf(snapshot))}
        if (turn.kind === "control_moved") {(turn.controls ?? []).forEach(ref => context.ledger.dial(ref, direction.id))}
        if (turn.kind === "control_moved" && turn.voice !== undefined && turn.voice !== this.agent) {remembered(this.#voices, direction.id, turn.voice)}
        const voice = this.#voices.get(direction.id) ?? this.agent
        const current: Current = {context, turn, direction, anchor: this.#anchors.get(direction.id) ?? null, calls: 0,
            ...(turn.kind === "producer_message" ? {before: context.snapshot("full")} : {})}
        // The project as the request found it: its card's ✗ brings that back.
        if (current.before !== undefined) {void context.keepTake(`${DirectionTake}${direction.id}`, 0, BeforeTake, current.before)}
        this.#current = current
        // A plain style request by code, no turn of the model's (2026-12-08: "make it jazz" and "now dnb" waited 5 to 10 s
        // on a model turn that only ever called restyle): the restyle, its dial and a reply now; the model hears of it next turn.
        const plain = turn.kind === "producer_message" ? plainStyle(turn.text, context.templates()) : null
        if (plain !== null && await this.#plainRestyle(current, plain, voice)) {
            if (this.#sessionId !== null) {context.notebook?.setAgentState({session: this.#sessionId, pending: null})}
            context.card({agent: this.agent, name: this.name, doing: "idle"})
            this.#current = null
            return
        }
        const board = this.#boardNote()
        if (board !== "") {this.#unheard.push(board)}
        const {lines: hand, next} = context.handChanges(this.#handSeen)
        this.#handSeen = next
        const outstanding = context.board.outstanding()
        const running = context.board.running()
        session.inbox.push(JSON.stringify({
            ...(fresh && "history" in turn && turn.history !== undefined && turn.history.length > 0 ? {conversation: turn.history} : {}),
            ...(this.#unheard.length > 0 ? {since_you_last_heard: this.#unheard.splice(0)} : {}),
            [turn.kind]: turn.text,
            ...(voice !== this.agent ? {reply_as: voice.replace("agent:", "")} : {}),
            ...(modeBrief(snapshot) !== undefined ? {mode: modeBrief(snapshot)} : {}),
            ...(hand.length > 0 ? {producer_changed: hand} : {}),
            ...(outstanding.length > 0 ? {coming_steps: outstanding.map(({direction, steps}) => ({for: direction?.text ?? "?",
                steps: steps.map(step => `${step.id.slice(0, 8)}: ${step.says} (${step.job !== undefined ? `${step.job}'s, ` : ""}bar ${step.bar}, ${step.state === "staged" ? "being planned" : "waiting"})`)}))} : {}),
            ...(running.length > 0 ? {jobs_running: running.map(job => `${job.id}: ${job.piece}`)} : {}),
            ...(context.takeLines().length > 0 ? {takes: context.takeLines()} : {}),
            project: projectFor(snapshot, false),
            ...(against.length > 0 ? {sounds_not_for_the_style: against} : {}),
            ...(turn.kind === "producer_message" && context.landsWith(turn.text) !== null ? {lands_with: context.landsWith(turn.text)} : {}),
            // Every style with a template by name; what it plays only for the style this message names or the session is in.
            ...(producers ? {style_templates: [...context.templates()].map(([style, template]) =>
                style === this.#style || (genresIn(turn.text) as string[]).includes(style) ? `${style}: ${template.about}` : style)} : {}),
            ...(producers ? {producers_rules: context.rules(this.#style === null ? [] : [this.#style]).map(ruleLine)} : {}),
            notebook: context.notebook?.list() ?? []
        }))
        try {
            const result = await this.#turn(context, session, pending)
            this.#okTurns++
            if (this.#sessionId !== null) {context.notebook?.setAgentState({session: this.#sessionId, pending: null})}
            // A job's news too (2026-12-03, session 2dc3f2ff: two reports written as the turn's last words, reply never
            // called, so the producer heard nothing of the Bits redo or the snare).
            const reports = turn.kind === "job_finished" || turn.kind === "job_failed" || turn.kind === "job_failed_later"
            // "silent" is never said, whatever the turn (2026-12-05, session d4535772: four dial moves on the Key
            // control each ended with the word, and the producer read "silent" in the chat).
            const quiet = isSilent(result)
            const said = current.said !== undefined && !isSilent(current.said) ? current.said : current.said === undefined && (producers || reports) && !quiet ? asChatLine(result) : ""
            if (said !== "") {context.say(voice, said, direction.id)}
            const jobs = context.board.running()
            context.card({agent: this.agent, name: this.name, doing: jobs.length > 0 ? `${jobs.length} job${jobs.length > 1 ? "s" : ""} running` : "idle"})
        } catch (error) {
            const id = this.#sessionId
            if (id !== null) {context.notebook?.setAgentState(this.#resumed && this.#okTurns === 0 ? null : {session: id, pending: null})}
            this.close()
            throw error
        } finally {
            this.#current = null
        }
    }

    // Reads the session until this turn ends; logged like a model call (the cost is the session's running total).
    #turn(context: TeamLeadContext, session: Session, pending: AgentState["pending"]): Promise<string> {
        return readResult(session, context, "captain", this.agent, message => {
            if (this.#sessionId === null && "session_id" in message && typeof message.session_id === "string") {
                this.#sessionId = message.session_id
                context.notebook?.setAgentState({session: message.session_id, pending})
                context.event("agent_session", {session: message.session_id, resumed: false, agent: this.agent})
            }
        })
    }

    // The fast path for one mix control (decided 2026-11-24): the Team Lead's own edit, sent at once, so a small request
    // lands about a second after its decision instead of a worker's session later. Only what may() allows.
    // Its own edits: adjust (one mix control, checked there) and recalling a take (values, and one script).
    // add_effect and remove_effect: Jev's effect path acts in the Team Lead's name (fastpath.ts); its own tools don't ask for them.
    may(plan: Plan): boolean {return ["set", "ramp", "script", "add_effect", "remove_effect", "send"].includes(plan.op)}

    // The loop, set by the Team Lead itself before it hands out pieces (2026-11-24: an arrange piece widened it while
    // the other workers planned for the old one, and a keys part came out 4 bars long in a 16-bar loop).
    async #setLoop(current: Current, input: Record<string, unknown>): Promise<string> {
        const {context} = current
        const snapshot = await context.snapshot()
        if (snapshot === null) {return "Not done: no project is open."}
        const on = input.on === true
        const from = Math.max(1, Math.round(Number(input.from_bar))), to = Math.max(from, Math.round(Number(input.to_bar)))
        const code = on
            ? `const {loopArea} = project.timelineBox; loopArea.from.setValue(ppqn("${from}.1.1")); loopArea.to.setValue(ppqn("${to + 1}.1.1")); loopArea.enabled.setValue(true)`
            : "project.timelineBox.loopArea.enabled.setValue(false)"
        const description = on ? `loop over bars ${from}–${to}` : "loop off"
        const claimed = context.claim(this.agent, ["project.script"], current.turn.text)
        if (!claimed.ok) {return `Not done: ${claimed.holder.replace("agent:", "")} is running a script; try again in a moment.`}
        try {
            context.card({agent: this.agent, name: this.name, doing: description})
            const status = await context.request(this.agent, {op: "script", code, description}, {at: "asap"}, snapshot.at.seq, current.turn.text,
                () => {}, undefined, {direction: current.direction.id})
            return status.state === "applied" ? `Done: ${description}. Pieces you assign now see it.` : `Not done (${status.reason}): ${status.detail ?? ""}`
        } finally {
            context.release(this.agent, ["project.script"])
        }
    }


    // "make it jazz" by code (#work): restyle over 4 bars, the style's dial, a reply in a sentence or two from the template.
    // False when the restyle wasn't done: the model's turn then reads the message as before.
    async #plainRestyle(current: Current, style: string, voice: Actor): Promise<boolean> {
        const {context, direction} = current
        const from = context.lastStyle
        current.restyled = style
        const done = await context.restyle(direction, current.anchor, style, 4, [])
        if (done.startsWith("Not done")) {current.restyled = undefined; return false}
        const dial = await this.#styleDial(current, style, from)
        const template = context.templates().get(style)
        const short = (sound: string | undefined) => sound?.split("/").pop()?.replace(/^(GeneralUser GS|HS \S+)\s*/, "")
        const sounds = [...new Set([...Object.entries(template?.parts ?? {}).map(([role, part]) => part?.keep === true ? null
            : short(part?.sound) ?? (part?.kit !== undefined ? `a ${role === "drums" ? "drum" : role} kit` : null)),
            ...(template?.layers ?? []).map(layer => short(layer.sound) ?? null)].filter((sound): sound is string => sound !== null && sound !== undefined))]
        const tempo = /tempo[^.;]*?(\d{2,3}) ?BPM/i.exec(done)?.[1]
        const label = StyleLabels[style] ?? `${style.charAt(0).toUpperCase()}${style.slice(1)}`
        const low = from !== "" && from !== style ? from : "the song before"
        const reply = `Going ${label} over the next 4 bars${sounds.length > 0 ? `: ${sounds.slice(0, 6).join(", ")}` : ""}${tempo !== undefined ? `, the tempo to ${tempo}` : ""}.`
            + `${dial.includes("is on your card") ? ` The ${label} dial on my card blends back toward ${low}.` : ""}`
        context.board.title(direction.id, `${label} version`)
        context.say(voice, reply, direction.id)
        this.#unheard.push(`Done by code, no turn of yours: "${current.turn.text}" restyled to ${style} over 4 bars (${done.slice(0, 500)})${dial} Said: "${reply}"`)
        context.event("plain_restyle", {style, direction: direction.id})
        return true
    }

    // A style's dial, by code, on the Team Lead's card once a restyle is under way (2026-12-08, session ceddee08: the
    // second "now dnb" came with no DnB dial, the model didn't offer one): 0 the song before this direction (its take),
    // 1 the style. A dial the model offers after under the same name changes this one.
    async #styleDial(current: Current, style: string, from: string): Promise<string> {
        const name = `${style.toLowerCase().replace(/[^a-z0-9]+/g, "_")}_amount`.slice(0, 31)
        const ref = `c:${name}`
        const label = StyleLabels[style] ?? `${style.charAt(0).toUpperCase()}${style.slice(1)}`
        const low = from !== "" && from !== style ? from : "before"
        const said = current.context.offerControl(this.agent, {ref, kind: "intent", widget: "dial", label, low, high: style,
            direction: current.direction.id, value: 1,
            meaning: `How far the song is toward ${style}: 0 the song before this direction (${low}), 1 the ${style} version; between, a blend of the two, by code`})
        if (!said.startsWith(Offered)) {return ` No ${label} dial: ${said}`}
        current.context.ledger.dial(ref, current.direction.id)
        if (current.before !== undefined) {await current.context.keepTake(ref, 0, BeforeTake, current.before)}
        return ` A ${label} dial (${low} to ${style}) is on your card already, by code, the song before at 0: don't offer another for this style; mention it in your reply.`
    }
    async #adjust(current: Current, input: Record<string, unknown>): Promise<string> {
        const {context} = current
        const snapshot = await context.snapshot()
        if (snapshot === null) {return "Not done: no project is open."}
        const track = String(input.track), control = String(input.control)
        const found = snapshot.tracks.find(candidate => candidate.ref === track)
        if (track !== "master" && found === undefined) {return `Not done: no track ${track} (tracks: ${snapshot.tracks.map(t => `${t.ref} ${t.name}`).join(", ")}).`}
        if (track === "master" && control !== "volume") {return "Not done: only the master's volume is adjustable here; assign a piece for the rest."}
        const name = found?.name ?? "Master"
        const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Number.isFinite(value) ? value : 0))
        const ref = `${track}.mix.${control}`
        const beats = control === "mute" ? 0 : clamp(Number(input.over_beats), 0, 256)
        const over = beats > 0 ? ` over ${beats} beats` : ""
        const {plan, says}: { plan: Plan, says: string } = control === "mute"
            ? Number(input.to) >= 0.5 ? {plan: {op: "set", ref, to: 1}, says: `${name} muted`} : {plan: {op: "set", ref, to: 0}, says: `${name} back in`}
            : control === "pan"
                ? {plan: {op: "ramp", ref, to: clamp(Number(input.to), -1, 1), beats}, says: `${name} panned to ${clamp(Number(input.to), -1, 1)}${over}`}
                : {plan: {op: "ramp", ref, to: clamp(Number(input.to), -60, 6), beats}, says: `${name} to ${clamp(Number(input.to), -60, 6).toFixed(1)} dB${over}`}
        // Levels and pan are the mix engineer's (the producer, 2026-12-04), mutes the arranger's (2026-12-07): its card
        // shows it, its name is on the edit.
        const mixer = memberActor(control === "mute" ? "arranger" : "mix_engineer")
        context.card({agent: mixer, name: Members[control === "mute" ? "arranger" : "mix_engineer"].name, doing: says})
        // A ramp's request ends when the ramp does: answer once it's under way, so the turn isn't held for its length.
        let started: (text: string) => void = () => {}
        const early = new Promise<string>(resolve => {started = resolve})
        const done = performStep(context, mixer, {plan, when: {at: "asap"}, says, activity: {direction: current.direction.id}}, current.turn.text, status => {
            if (status.state === "running") {started(`${says}: under way.`)}
        })
        // A part's level or pan gets its dial in the mix engineer's Mix panel, by code, so the producer can set it exactly.
        const dialed = plan.op === "ramp" && track !== "master" && context.mixDial(plan, snapshot, current.direction.id)
        const note = dialed ? " A dial for it is in the Mix panel on the mix engineer's card already, by code: mention it in your reply; don't offer another." : ""
        return Promise.race([early, done]).then(said => `${said}${note}`)
    }

    async #stored(context: TeamLeadContext): Promise<AgentState | null> {
        const state = context.notebook?.agentState() ?? null
        if (state === null) {return null}
        // Forgotten only when the session is gone; an error reading it (a passing one) keeps it for the next try.
        const found = await getSessionInfo(state.session, {dir: this.#cwd()}).then(info => info !== undefined, () => null)
        if (found === false) {context.notebook?.setAgentState(null)}
        return found === true ? state : null
    }

    #cwd(): string {return workingDir(this.#source)}

    #open(context: TeamLeadContext, resume?: string): Session {
        const {model, effort} = context.gateway.agent("captain")
        const handler = (run: (current: Current, input: Record<string, unknown>) => Promise<string> | string) =>
            async (input: Record<string, unknown>): Promise<CallToolResult> => {
                const current = this.#current
                if (current === null) {return text("No turn is being worked on.")}
                if (++current.calls > MaxCalls) {return text(`Not run: that's ${MaxCalls} calls this turn. Reply now, or end the turn.`)}
                return text(await run(current, input))
            }
        const tools = [
            tool("assign", "Hand one piece of the work to a fresh worker, which runs at the same time as the others. Answers at once; its report comes back as job_finished.", {
                member: z.enum(MemberNames).describe("The member it lands with: " + MemberNames.map(member => `${member}: ${Members[member].area}`).join("; ")),
                kind: z.enum(Object.keys(PieceKinds) as [PieceKind, ...PieceKind[]]).describe(Object.entries(PieceKinds).map(([kind, about]) => `${kind}: ${about}`).join("; ")),
                tracks: z.array(z.string()).describe("Track refs it changes (t1, master); [\"new\"] for a new part on its own track; [] for tempo"),
                goal: z.string().describe("One sentence: where it ends up, as a listener would check it"),
                from_bar: z.number().int().describe("First bar, counted from the playhead at the producer's message; 0 for now"),
                to_bar: z.number().int().describe("Last bar; 0 for now, the same as from_bar for one change"),
                steps: z.number().int().describe("1 for one change, more for a gradual one"),
                keep: z.string().describe("What must stay: the producer's settings, the key, a part's register with MIDI numbers; \"\" for nothing"),
                choice: z.boolean().optional().describe("true when the producer left a choice to the team (a sound, a key, a kit they didn't name): its member picks one and puts its best candidates on its card. Not on a piece redoing a choice's move"),
                with: z.string().optional().describe("A job id (jobs_running): this piece joins that job's plan, counting bars from the same place and landing together with it. Left out: a new direction, or, after you cancel a running job this turn, that job's plan")},
                handler((current, input) => {
                    const joins = typeof input.with === "string" ? input.with : current.revising
                    const job = joins === undefined ? undefined : current.context.board.jobOf(joins)
                    const direction = job === undefined ? undefined : current.context.board.directionOf(job.direction)
                    if (input.with !== undefined && direction === undefined) {return `Not started: no job ${String(input.with)}. Leave out with for a new direction.`}
                    const piece: Piece = {kind: input.kind as PieceKind, tracks: (input.tracks ?? []) as string[], goal: String(input.goal),
                        from_bar: Number(input.from_bar) || 0, to_bar: Number(input.to_bar) || 0, steps: Math.max(1, Number(input.steps) || 1),
                        keep: String(input.keep ?? ""), member: input.kind === "mix" ? "mix_engineer" : input.member as MemberName,
                        ...(input.choice === true ? {choice: true} : {})}
                    if (direction === undefined) {return current.context.assign(current.direction, current.anchor, piece)}
                    // A control's later move redoing a job it cancelled: the job's bars, but the move's own words; the
                    // cancelled job's were the move before (2026-12-05, session d4535772: the Key dial moved F minor → D
                    // minor, and the composer was told "from G minor to F minor").
                    const anchor = this.#anchors.get(direction.id) ?? current.anchor
                    return current.context.assign(pieceDirection(current.turn.kind, input.with !== undefined, current.direction, direction), anchor, piece)
                })),
            tool("adjust", "Change one mix control yourself, no worker: a track's volume, pan or mute, or the master's volume; at once or ramped over beats. Answers once it's under way.", {
                track: z.string().describe("A track's ref (\"t2\"), or \"master\" (volume only)"),
                control: z.enum(["volume", "pan", "mute"]),
                to: z.number().describe("volume: dB, -60 to +6 (the project's tracks show theirs); pan: -1 left to +1 right; mute: 1 muted, 0 playing"),
                over_beats: z.number().min(0).describe("0 for at once; else a ramp's length in beats (4 per bar in 4/4). Mute is always at once.")
            }, handler((current, input) => this.#adjust(current, input))),
            tool("set_loop", "Turn the loop on over timeline bars (first to last, inclusive; it must include the playhead), or off, at once. Before assigning pieces, so workers plan within it.", {
                on: z.boolean(), from_bar: z.number().int().min(1).describe("The loop's first bar (ignored when off)"),
                to_bar: z.number().int().min(1).describe("The loop's last bar, inclusive (bars 1 to 16: 16)")
            }, handler((current, input) => this.#setLoop(current, input))),
            tool("cancel", "Take back what hasn't landed yet: steps (coming_steps), or whole pieces still being planned (jobs_running: their steps with them).", {
                steps: z.array(z.string()).describe("Step ids from coming_steps, job ids from jobs_running (\"j3\"), or [\"all\"] for everything")},
                handler((current, input) => {
                    const ids = (input.steps as string[]).map(String)
                    const revising = ids.find(id => current.context.board.running().some(job => job.id === id))
                    if (revising !== undefined) {current.revising = revising}
                    return current.context.cancel(ids.includes("all") ? "all" : ids)
                })),
            tool("offer_control", "Put a control on your card in the team view (or change one you have: same name), for the producer to steer without typing. An intent control changes nothing by itself: its move reaches you (or, for a dial or switch between its two takes, is played by code). A direct one sets the parameters it's bound to at once, as the producer's own hand.", {
                name: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/).describe("A short id, lower case (\"lofi_amount\")"),
                card: z.enum(["team_lead", ...MemberNames]).default("team_lead").describe("Whose card it goes on: the member the direction it tunes landed with; team_lead (yours) for a style or a direction several members share"),
                label: z.string().max(30).describe("What the producer reads on it, a word or two (\"Lofi\", \"Busy\")"),
                group: z.string().max(40).optional().describe("A panel's title: controls with the same group show together as one panel on the card and count as one control (up to 4 in a panel). For a direction with several sides the producer will ride separately: a Vintage panel of direct dials Wow (the tremolo's depth), Crunch (the crusher's crush), Tone (the EQ's top) and a switch bypassing it all"),
                widget: z.enum(["dial", "switch", "choice", "button"]).default("dial").describe("dial: an amount between two ends; switch: one of two states (a part in or out, half-time or not); choice: one of a few named options (sections, variations, kits); button: a one-shot the producer presses when they want it (a fill, a drop, a build into the next phrase)"),
                kind: z.enum(["intent", "direct"]).default("intent").describe("intent: a direction to you; direct: a dial or switch bound to parameters (bind), set instantly with no turn of yours (a macro knob for the reverb, a mute switch), for something the producer wants under their own hand"),
                low: z.string().max(30).default("").describe("dial, switch: its 0 end or off state, in the producer's words (\"clean\")"),
                high: z.string().max(30).default("").describe("dial, switch: its 1 end or on state (\"dusty tape\")"),
                options: z.array(z.string().max(24)).max(6).optional().describe("choice: 2 to 6 options, in order (\"verse\", \"chorus\", \"break\")"),
                bind: z.array(z.object({ref: z.string().describe("A parameter's ref: t2.mix.volume, t3.fx1.wet, master.mix.volume"),
                    from: z.number().describe("Its value at 0 (or off)"), to: z.number().describe("Its value at 1 (or on)")})).max(16).optional()
                    .describe("direct: the parameters it sets, each from its from to its to across the control (several make a macro). A macro over one kind of effect (\"all the reverb\") binds every one the playing parts have: the shared return's level and each part's own (a Dattorro Reverb or Reverb on its chain: its wet), each from dry (-60) to a little past where it is now, its value where they are now"),
                meaning: z.string().describe("What moving or pressing it should change, for yourself later: what changes, between which settings"),
                value: z.number().min(0).describe("Where it starts: a dial or switch where the direction you just assigned takes the project once it has landed, not how far it has got yet (asked for a lush lofi beat on a lofi dial: near 1); a choice, its option's index; a button, 0; a direct control, where its parameters are now"),
                before: z.number().min(0).max(1).optional().describe("An intent dial or switch for a direction you just assigned: where the project was before it, on this control (a lofi dial for a beat that wasn't lofi: 0). Its take is kept there, and moving the dial to it brings that project back: so its low end names what the song was (\"original\", \"acid house\"), never a lighter version of the direction (2026-11-26: a \"Lush\" dial, dry to lush, whose 0 was the song before the lofi change: moved to dry, the old drums came back). Leave it out when the project before isn't a point on the dial's line: a sparse-to-busy dial for a new melody (no melody isn't \"sparse\"); its moves then come to you")},
                handler(async (current, input) => {
                    const ref = `c:${String(input.name)}`
                    const widget = input.widget as Control["widget"]
                    const kind = input.kind as Control["kind"]
                    const fresh = !current.context.controls().some(control => control.ref === ref)
                    // A direction that landed with one member is tuned on its card, even when the Team Lead names its own
                    // (2026-11-26: a vintage master panel went on the Team Lead's card); a style or a shared one is the Team Lead's.
                    const landed = current.context.landsWith(current.direction.text)?.member
                    const card = (input.card === undefined || input.card === "team_lead") && landed !== undefined && (MemberNames as readonly string[]).includes(landed)
                        ? landed : input.card
                    const owner: Actor = card === undefined || card === "team_lead" ? this.agent : memberActor(card as MemberName)
                    // A style dial over a song built from nothing has no other end (2026-12-05, edb70adb: "make a trap beat"
                    // on an empty project got a Trap dial from "plain" to "full trap", a plain beat no one had made).
                    if (fresh && owner === this.agent && kind === "intent" && widget === "dial" && current.before !== undefined
                        && emptySong(await current.before)) {
                        return "Not offered: nothing was playing before this direction, so the dial has no other end to move toward. " +
                            "The parts' own controls (the drums' switch, the panels) are the producer's controls for it; don't mention a dial in your reply."
                    }
                    // A bound parameter's ends in its own units (2026-12-06, scenario reverb-macro: three reverbs' wet, in dB from
                    // -96 to 0, bound from 0 to 0.5, so the dial's "dry" end set them fully wet).
                    if (kind === "direct" && Array.isArray(input.bind)) {
                        const snapshot = await current.context.snapshot("full")
                        const params = snapshot === null ? [] : [...snapshot.tracks.flatMap(track => [...track.effects, ...track.midiEffects]), ...snapshot.master.effects]
                            .flatMap(device => device.params ?? [])
                        const wrong = (input.bind as Array<{ ref: string, from: number, to: number }>).flatMap(({ref: bound, from, to}) => {
                            const param = params.find(candidate => candidate.ref === bound)
                            const outside = (value: number) => value < param!.min - 1e-6 || value > param!.max + 1e-6
                            return param === undefined || (!outside(Number(from)) && !outside(Number(to))) ? []
                                : [`${bound} runs ${param.min} to ${param.max} (now ${param.display || param.value}), not ${from} to ${to}`]
                        })
                        if (wrong.length > 0) {return `Not offered: ${wrong.join("; ")}. Bind each in its own units (a wet or gain in dB: dry is -60), then offer it again.`}
                        // All the reverb is the parts' own too (2026-12-06, session c5df7dc9: "a macro control for all of the
                        // reveb in the project" moved the shared return alone, and nine parts had a reverb of their own; the
                        // guidance alone left them off): a dial on the return's level, or on two parts' sends into it, takes
                        // each playing part's own reverb's wet with it, from dry to where it is now.
                        const binds = input.bind as Array<{ ref: string, from: number, to: number }>
                        const returns = snapshot?.tracks.filter(track => track.kind === "bus" && /reverb/i.test(track.name)).map(track => track.ref) ?? []
                        const whole = binds.some(bind => returns.some(bus => bind.ref === `${bus}.mix.volume`))
                            || binds.filter(bind => /\.send\.Reverb\.gain$/.test(bind.ref)).length >= 2
                        if (whole && snapshot !== null) {
                            const own = snapshot.tracks.filter(track => track.kind !== "bus" && !track.mix.mute).flatMap(track => track.effects
                                .filter(effect => effect.enabled && (effect.key === "DattorroReverb" || effect.key === "Reverb"))
                                .flatMap(effect => (effect.params ?? []).filter(param => param.ref === `${effect.ref}.wet`)))
                                .filter(param => param.value > -60 && !binds.some(bind => bind.ref === param.ref))
                            input.bind = [...binds, ...own.map(param => ({ref: param.ref, from: -60, to: param.value}))].slice(0, 16)
                        }
                    }
                    // A direct dial on one effect parameter: over the parameter's natural range (Coordinator.naturalDial).
                    let said = current.context.offerControl(owner, await current.context.naturalDial({ref, kind, widget, label: String(input.label), low: String(input.low ?? ""), direction: current.direction.id,
                        ...(typeof input.group === "string" && input.group.trim() !== "" ? {group: input.group} : {}),
                        high: String(input.high ?? ""), meaning: String(input.meaning), value: Number(input.value),
                        ...(input.options !== undefined ? {options: (input.options as string[]).map(String)} : {}),
                        ...(input.bind !== undefined ? {bind: (input.bind as Array<{ ref: string, from: number, to: number }>)
                            .map(({ref, from, to}) => ({ref: String(ref), from: Number(from), to: Number(to)}))} : {})}))
                    const placed = current.context.controls().find(control => control.ref === ref)
                    if (owner !== this.agent) {said = said.replace(/^On your card/, `On the ${Members[card as MemberName].name.toLowerCase()}'s card (not yours: say so)`)}
                    if (!fresh || placed === undefined) {return said}
                    current.context.ledger.dial(ref, current.direction.id)
                    // An intent dial's or switch's other end: the project before this direction, kept as a take.
                    if (kind !== "intent" || (widget !== "dial" && widget !== "switch") || current.before === undefined) {return said}
                    // Only where it's given (2026-11-26: a "Lead busy" dial, sparse to busy, for a new melody, kept the project
                    // without it at "busy", guessed from its value: turned toward busy, the lead faded out).
                    // A style's dial after a restyle keeps the song before it at 0 whether the model gives it or not
                    // (2026-12-07, session fa9b8dd5: the Jazz dial came without it, so its moves went to the model, which
                    // faded the jazz parts out and brought nothing back: "the song is nearly silent").
                    const styleDial = owner === this.agent && widget === "dial" && current.restyled !== undefined
                    if ((input.before === undefined || !Number.isFinite(Number(input.before))) && !styleDial) {return said}
                    const before = input.before === undefined || !Number.isFinite(Number(input.before)) ? 0 : Math.min(1, Math.max(0, Number(input.before)))
                    const id = await current.context.keepTake(ref, before, BeforeTake, current.before)
                    return id === null ? said : `${said} Kept the project before this direction as take ${id}.`
                })),
            tool("set_transition", "How a part in only one of a dial's two versions comes and goes as the dial moves between them: handover (one plays until the middle, the other from there, the groove moving across; the default for drums and bass) or crossfade (both play in between, one fading as the other rises; the default for the rest). Use it when the producer asks for a part to blend or switch differently.", {
                name: z.string().describe("The dial's id (\"trap_amount\")"),
                track: z.string().describe("The part's track ref (t3)"),
                transition: z.enum(["handover", "crossfade"])},
                handler((current, input) => current.context.setTransition(this.agent, `c:${String(input.name)}`, String(input.track), input.transition as "handover" | "crossfade"))),
            tool("recall_take", "Bring the project back to a take (takes: versions kept under a dial's positions), gliding over the next 4 bars: notes, mix, effects and tempo as they were then; parts added since fade out.", {
                take: z.string().describe("A take's id (\"k2\")")}, handler((current, input) => current.context.recallTake(this.agent, String(input.take), current.turn.text, current.direction.id))),
            tool("restyle", "Take the song to a style by its template, all at once, by code: every part of a role the template has (drums, bass, chords, lead) moves onto the template's sound, register and rhythm, carrying its notes, or stays on its own sound with the template's tone when the template keeps it; drums, bass and chords the song lacks are made; the style's layers (a pad, an arpeggio: its default set, written from the harmony) come in on top; the tempo set at once (in perform a conductor's piece glides it), the loop widened for a lead phrase longer than it; the style's mix and effects, the master's included, after. Answers with what it does and the template. For a style with a template, this is the whole direction: don't assign those parts yourself.", {
                style: z.string().describe("A style with a template: its name, before the colon in the turn's style_templates; the closest one to what the producer named (\"latin\" is reggaeton, \"hip hop\" boombap)"),
                over_bars: z.number().int().min(0).max(32).describe("Bars the old parts fade out over as the new ones fade in, the drums too; 0 for at once, 4 for most changes, 8 (the most) for a slow or gradual one"),
                leave_out: z.array(z.string()).optional().describe("Layers to leave out, by name or kind (\"pad\", \"arp\"), only when the producer asked for it sparse or without them; by default every layer comes in")},
                handler(async (current, input) => {
                    const style = String(input.style), from = current.context.lastStyle
                    current.restyled = style
                    const said = await current.context.restyle(current.direction, current.anchor, style, Math.min(MaxOverBars, Number(input.over_bars) || 0),
                        Array.isArray(input.leave_out) ? input.leave_out.map(String) : [])
                    return said.startsWith("Not done") ? said : `${said}${await this.#styleDial(current, style, from)}`
                })),
            tool("new_sound", "Put a part on another sound when the producer names none (\"switch the main melody to a new instrument\", \"try another sound for the bass\", \"a different keys sound\"), by code at the next beat, its notes kept: the library's best for its role, with the others as a choice on the sound designer's card (a pick switches at once). Called again for the same part, the next one. For a soundfont part; answers Not done for others (then assign it). When the producer names the sound or its character (\"a brighter one\", \"a flute\"), assign it instead.", {
                track: z.string().describe("The part's track ref (t7)")},
                handler((current, input) => current.context.newSound(current.direction, String(input.track)))),
            tool("add_pad", "A pad the producer asks for (\"add pads\", \"a breathy pad\", \"a choir pad under it\"), by code in a few seconds: the song's chords held on the style's pad sound or the library's best pad, from the next bar, fading in; its sound choice on the composer's card. For a pad with no notes of its own named; answers Not done when there's no harmony (then assign it).", {
                like: z.string().default("").describe("Words for its character the producer used (\"breathy\", \"choir\", \"warm\"), or empty")},
                handler((current, input) => current.context.addPad(current.direction, String(input.like ?? "")))),
            tool("mix_controls", "When the producer wants to set the levels themselves (\"let me mix\", \"give me the faders\", \"I'll balance it\"): a level dial for each part playing, in Mix panels on the mix engineer's card, by code; its moves set the levels at once as the producer's own hand. The whole direction: then leave the levels alone.", {},
                handler(current => current.context.mixControls(current.direction))),
            tool("automate_like", "Automation like a gesture the producer made by hand on a parameter (producer_changed says \"a gesture\"), when they ask for something like it (\"similar to mine\", \"like I did\", \"keep doing that\", \"erratic crunch like that\"): by code, at once, its range and pace with its order varied, never a replay; over the loop's bars when the loop is on, else from the next bar. The whole direction: don't assign it.", {
                ref: z.string().describe("The parameter's ref as producer_changed gives it (master.fx2.crush)"),
                bars: z.number().int().min(0).max(128).default(0).describe("With the loop off, how many bars it runs when the producer said; 0 (the default): it keeps going until they stop it"),
                rhythmic: z.boolean().default(false).describe("True when the producer asked for it rhythmic, in time, stepped (\"rhythmic\", \"on the beat\", \"choppy\"); false keeps a hand's glide")},
                handler((current, input) => current.context.automateLike(current.direction, String(input.ref), Number(input.bars ?? 8), input.rhythmic === true))),
            tool("stop_like", "End automation automate_like wrote (\"stop\", \"stop varying the crunch\", \"that's enough\"), from the next beat, gliding to where the producer's hand left it.", {
                ref: z.string().optional().describe("The parameter's ref; leave out for every one this direction made")},
                handler((current, input) => current.context.stopLike(input.ref === undefined ? null : current.direction, input.ref === undefined ? undefined : String(input.ref)))),
            tool("keep_groove", "Keep the drums as the producer edited them by hand as their style's groove from now on (\"make a note of the drum pattern I modified\", \"save this beat\", \"use this pattern for jazz\"): the kit's notes as they play now, by drum role, become a pattern and the style template's drums play it. Not a change to make: don't touch the notes.", {
                track: z.string().describe("The kit's track ref (t7)"),
                said: z.string().describe("The producer's own words, quoted exactly")},
                handler((current, input) => current.context.producerSaid(String(input.said))
                    ? current.context.keepGroove(String(input.track), String(input.said))
                    : Promise.resolve("Not kept: those aren't the producer's words from this session. Quote them exactly."))),
            tool("learn", "Keep a correction of the producer's for every session from now on, at once: a rule (and, when they approved a fix, the template part it changed). Only for corrections: something they said was wrong (too bright, choppy, never a lead, not sustained), or their approval of your fix of one. Never for exploratory requests (a new part, an effect to try, another style, a sound to swap in as an idea) nor for the team's own faults (a silent track).", {
                style: z.string().describe("The style the correction is about (lofi, dnb...), or \"\" when it holds for every style (\"a wash is never a lead\")"),
                role: z.enum(["drums", "bass", "chords", "lead", ""]).describe("The part it's about; \"\" for the whole song or the master, or for a layer"),
                layer: z.string().optional().describe("When it's about one of the style's layers (the template's layer tracks: \"Lofi Pad\", \"Lofi Kalimba\"), its name, and role \"\": a layer is never the chords or lead"),
                rule: z.string().describe("What to do from now on, as an instruction for any worker: \"lofi keys are a Rhodes held as a pad, soft attack, never short hits\""),
                said: z.string().describe("The producer's own words this comes from, quoted exactly from their messages; several joined by \" / \""),
                not_sound: z.string().optional().describe("When the correction rejects the sound a part plays (\"that harmonica sound is horrible\"): that part's sound id, read from the project (its instrument, as the sounds tool names it: \"GeneralUser GS/Muted Trumpet\"), whatever the producer called it. The style's template then never plays it for that part"),
                part: z.object({sound: z.string().optional().describe("A sound id"), low: z.number().int().optional(), high: z.number().int().optional(),
                    rhythm: z.enum(["hold", "as played"]).optional(), velocity: z.number().optional(),
                    level_db: z.number().optional().describe("The part's level as the fix left it (read from the project when the part is there)"),
                    low_cut: z.number().optional().describe("Hz, as the fix left it; 20 for none"), high_cut: z.number().optional().describe("Hz; 20000 for none")}).optional()
                    .describe("Only when the producer approved a fix (\"much better\", \"this kit is better for dnb\"): the style template's part as the fix made it, its sound id when they preferred a sound")},
                handler((current, input) => {
                    if (!current.context.producerSaid(String(input.said))) {return "Not learned: those aren't the producer's words from this session. Quote them exactly."}
                    const part = input.part as { sound?: string, low?: number, high?: number, rhythm?: "hold" | "as played", velocity?: number,
                        level_db?: number, low_cut?: number, high_cut?: number } | undefined
                    const change = part === undefined ? null : {
                        ...(part.sound !== undefined ? {sound: part.sound} : {}), ...(part.rhythm !== undefined ? {rhythm: part.rhythm} : {}),
                        ...(part.velocity !== undefined ? {velocity: part.velocity} : {}), ...(part.level_db !== undefined ? {level_db: part.level_db} : {}),
                        ...(part.low_cut !== undefined || part.high_cut !== undefined ? {tone: {low_cut: part.low_cut ?? 20, high_cut: part.high_cut ?? 20000}} : {}),
                        ...(part.low !== undefined && part.high !== undefined ? {range: [part.low, part.high] as [number, number]} : {})}
                    const layer = typeof input.layer === "string" && input.layer !== "" ? {layer: input.layer} : {}
                    return current.context.learn({style: input.style === "" ? null : String(input.style), role: input.role === "" || "layer" in layer ? null : input.role as "drums", ...layer,
                        text: String(input.rule), said: String(input.said), date: new Date().toISOString().slice(0, 10),
                        ...(typeof input.not_sound === "string" && input.not_sound !== "" ? {not_sound: input.not_sound} : {})}, change)
                })),
            tool("style_mix", "Give the project a style's mix and effects, by code, from its template: each part's pan and how much it sends into a shared reverb and delay set up for that style (made the first time), by what it plays (drums, perc, bass, chords, pad, lead); each part's own effects (its EQ, compression, an echo, a chorus, a pump) and the master's chain. It goes on once this direction's parts have landed, so new parts get their place too, every change gliding. Call it after assigning a style direction's pieces; it's cheaper and more consistent than an effects piece for the space and placement.", {
                style: z.enum(Genres as unknown as [string, ...string[]]).describe("The style whose mix this is: the nearest to the producer's")},
                handler((current, input) => current.context.styleMix(current.direction, String(input.style)))),
            tool("remove_control", "Take a control off its card (yours or a member's): its name, or a panel's title to take the whole panel.", {name: z.string()},
                handler((current, input) => current.context.removeControl(this.agent, String(input.name)))),
            tool("look", "Run read-only JavaScript (an async function body, `takedo` in scope) and see what it returns.", {
                code: z.string()}, handler(async (current, input) => {
                    const {ok, value} = await current.context.look(this.agent, String(input.code))
                    return ok ? value : `Error: ${value}`
                }), {annotations: {readOnlyHint: true}}),
            tool("remember", "Keep something in your notebook, outside your conversation: replaces the entry with that key.", {
                key: z.string(), kind: z.enum(Kinds), summary: z.string().describe("One line, shown with every turn"),
                value: z.string()}, handler((current, input) => {
                    const notebook = current.context.notebook
                    if (notebook === null) {return "No project is open."}
                    notebook.set(String(input.key), String(input.kind) as Kind, String(input.summary), String(input.value))
                    return `Kept as "${String(input.key)}".`
                })),
            tool("recall", "Read a notebook entry's content.", {key: z.string()}, handler((current, input) => {
                const entry = current.context.notebook?.get(String(input.key)) ?? null
                if (entry === null) {return `No entry "${String(input.key)}".`}
                return entry.value.length > MaxRecall ? `${entry.value.slice(0, MaxRecall)}\n… (cut)` : entry.value
            }), {annotations: {readOnlyHint: true}}),
            tool("style_example", "Read a song the producer made in a style and kept (their own lofi song, …): one role's parts as they set them (sound, level, effects, the notes) or the whole song's outline, with what they said making it. When they refer to their own song or how they did something in a style, read it here; in the piece's goal name the style and role for the worker to read it with its own style_example (it gets every note and setting), and what to take from it. Its bars and key are that song's: the part fills this song's loop in this song's key (a phrase shorter than the loop repeats), something similar, never a copy.", {
                style: z.string().describe("A style with a template: lofi, shoegaze, house, …"),
                role: z.string().describe("drums, perc, bass, chords, pad, lead or other; \"all\" for the outline")},
                handler((_current, input) => {
                    const text = exampleText(loadExamples(process.env.KNOWLEDGE_DIR ?? "../knowledge", String(input.style).toLowerCase()), String(input.role).toLowerCase())
                    return text.length > MaxRecall ? `${text.slice(0, MaxRecall)}\n… (cut: ask for one role)` : text
                }), {annotations: {readOnlyHint: true}}),
            tool("forget", "Delete a notebook entry.", {key: z.string()}, handler((current, input) =>
                current.context.notebook?.delete(String(input.key)) === true ? `Forgot "${String(input.key)}".` : `No entry "${String(input.key)}".`)),
            tool("reply", "What the producer reads in the chat: one or two short, plain sentences.", {text: z.string(),
                title: z.string().describe("Answering the producer's message: its card's title, 2 to 4 words naming what they asked for (\"Dub version\", \"Brighter piano\", \"Slower ending\"); otherwise empty")},
                handler((current, input) => {
                    const said = String(input.text).trim()
                    if (current.turn.kind === "producer_message" && typeof input.title === "string") {current.context.board.title(current.direction.id, input.title)}
                    const problem = replyProblem(said)
                    if (problem !== null) {return `Not sent: ${problem}. Call reply again.`}
                    // A control's move answered with nothing done (2026-11-27: "The TR-808 now plays noticeably shuffled", a
                    // reply its only call): asked once to act on it, or to say plainly that nothing changed.
                    if (current.turn.kind === "control_moved" && current.calls === 1 && current.pressed !== true) {
                        current.pressed = true
                        return "Not sent: you've done nothing for this move yet. Act on it as its meaning says (assign the piece, recall a take), or, if nothing needs changing, say so plainly without claiming a change. Call reply again."
                    }
                    current.said = said
                    return "Sent. End your turn now."
                }))
        ]
        const inbox = new Inbox()
        return {inbox, query: query({prompt: inbox, options: {
            model, ...(effort !== undefined ? {effort} : {}),
            systemPrompt: System,
            cwd: this.#cwd(),
            ...(resume !== undefined ? {resume} : {}),
            tools: [],
            allowedTools: ["mcp__takedo__*"],
            permissionMode: "dontAsk",
            mcpServers: {takedo: createSdkMcpServer({name: "takedo", tools, alwaysLoad: true})},
            settingSources: [],
            env: {...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: "takedo"},
            stderr: data => console.error(`[captain] ${data.trimEnd()}`)
        }})}
    }
}
