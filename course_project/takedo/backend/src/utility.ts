import {memberActor, memberBrief, type MemberName, Members} from "./team.ts"
import {exampleText, loadExamples} from "./styleExamples.ts"
import {createSdkMcpServer, query, tool} from "@anthropic-ai/claude-agent-sdk"
import {Inbox, readResult, type Session, workingDir} from "./agentSession.ts"
import type Anthropic from "@anthropic-ai/sdk"
import type {CallToolResult} from "@modelcontextprotocol/sdk/types.js"
import {z} from "zod"
import {type Actor, type DrumPiece, type Note, type Plan, type Snapshot, type Genre, Genres, type SoundRole, SoundRoles, type Status, type When} from "../../shared/protocol.ts"
import type {Sample, Sound} from "./samples.ts"
import {pieceOf} from "./library.ts"
import {genresIn, genresOf} from "./soundStyles.ts"
import {ruleLine, rulesFor, templateText} from "./restyle.ts"
import {join as joinPath} from "node:path"
import {type Action, type Anchor, type Direction, type Piece, type PieceKind, PieceKinds, type Step as BoardStep} from "./board.ts"
import type {WorkerContext} from "./context.ts"
import type {Catalog} from "./catalog.ts"
import {drumMap, type Knowledge, modeBrief, shortlist} from "./knowledge.ts"
import {halfTimeWhole, rolesOf, type Tweak, Tweaks, vary} from "./variants.ts"
import {analyse, isDrums} from "./analysis.ts"
import {newPartChoice} from "./soundFit.ts"
import {barChords, bassLine, type BassStyle, BassStyles, chordName} from "./bassLine.ts"
import {Offered} from "./controls.ts"
import {silenced} from "./silence.ts"
import {hitOf, morphNotes, targetHitOf, tile} from "./generate.ts"
import {chordHits, type ChordSpec, drumHits, intoKey, melodyHits, type MelodySpec, type MiniSpec, parseKey, rangeOf} from "./compose.ts"
import {Kinds, type Kind} from "./notebook.ts"
import {Limits, type LlmMember, type Member, performStep, projectFor, type Task} from "./members.ts"

// The utility (STRATEGY.md, "Keep the open path"): anything openDAW can do that the members' fast operations don't
// cover, done in openDAW directly with code, the way the first live experiment did it (poc/edit_bench/live/eval.mjs). It looks around with read-only
// JavaScript, edits with scripts (each one edit, one undo step, attributed to it, refused for controls the producer
// holds), sees the result or the error, and tries again. It also has every member's fixed operations as tools,
// borrowed from them, for whatever they cover: those land on bars, ramp over time and are checked before they run.
// Slow-tier work, seconds to tens of seconds. Each instance is a worker: the captain (captain.ts) hands it one piece,
// it plans it in a fresh session, and reports back; its timed steps go out when it's done (Coordinator).
//
// It runs as a Claude Agent SDK session (decided 2026-11-11, STRATEGY.md): Claude Code's loop as a library. Our tools are an
// in-process MCP server ("takedo"); openDAW's source is read with Claude Code's own Read, Grep and Glob, from the
// pinned tree `make types` copies out (the session's working directory).

// Tool calls per message: a whole transformation takes looks, scripts and fixed operations (the hand-written loop
// allowed 30 rounds of several calls; running out made it stop halfway and offer the rest).
const MaxCalls = 80
// What a worker starts with follows its piece's kind (2026-11-23: a third of its context was the whole knowledge index,
// and every tool came with every piece). Not a gate: run and look reach anything openDAW supports, knowledge searches.
const EffectKinds: PieceKind[] = ["effects", "sound"]
const ToolKinds: Record<string, PieceKind[]> = {
    evolve_notes: ["drums", "notes", "arrange"],
    add_effect: EffectKinds, remove_effect: EffectKinds, send: ["mix", "effects"]
}
// The project with effect settings only on the piece's own tracks; the rest by name.
const focus = (project: ReturnType<typeof projectFor>, tracks: string[]) => ({...project,
    tracks: project.tracks.map(track => tracks.includes(track.ref) ? track
        : {...track, effects: track.effects.map(({ref, device, name}) => ({ref, device, name}))})})
const MaxRecall = 40000
const SourceTools = ["Read", "Grep", "Glob"]

// One task's edits: what landed (for the card and the reply), what's still landing, and failures nobody's heard yet.
type Work = { done: string[], pending: Promise<string>[], late: string[] }
// The message being worked on, for the tools' handlers (one at a time: they share the session). direction: its entry
// on the board, which holds its timed edits until the turn ends.
type Current = { context: WorkerContext, task: Task, work: Work, calls: number, said?: string, direction: Direction,
    anchor: Anchor | null, applied?: string[], appliedBars?: number, job?: string, ownDrumsShown?: boolean,
    refs?: ReadonlySet<string>, made?: string[], choice?: boolean, offered?: boolean,
    before?: Promise<Snapshot | null>, silenceTold?: boolean, tracks?: string[],
    bare?: string[], bareTold?: boolean, madeAt?: Map<string, { bar: number, kit: boolean }> }   // bare: instruments it made with no effect of their own yet, by name   // before: the project, fully, as the job began   // refs: the tracks when the job started; made: the parts it made, by name   // job: a worker's piece   // applied: what a knowledge entry's steps said they'd do (the fast route's reply)
const anchored = (when: When, anchor: Anchor | null): When =>
    when.at === "bar" && anchor !== null ? {...when, from: {position: anchor.position, played: anchor.played}} : when

// What the producer reads must be a chat line (INTERACTION.md, "Who speaks in the chat"): the prompt alone didn't hold
// (a 9-sentence bulleted reply, 2026-11-21), so the reply tool refuses anything else and says what to fix.
export const MaxReplySentences = 2, MaxReplyChars = 240
// A tool's own result that says it didn't do what was asked (its words start "Not", or name a failure).
const refused = (result: string): boolean => /^Not\b|failed/.test(result)
const sentencesIn = (text: string): string[] => text.split(/(?<=[.!?])\s+/).filter(part => part.trim() !== "")
export const replyProblem = (text: string): string | null => {
    const trimmed = text.trim()
    if (trimmed === "") {return "it's empty"}
    if (/\n/.test(trimmed)) {return "it has line breaks: write one short paragraph"}
    if (/(^|\s)[-*•]\s|\*\*|^#|`/.test(trimmed)) {return "it has list marks or markdown: write plain sentences"}
    if (/\b(haven't|have not|didn't|did not|can't|cannot) (heard|hear|listened|confirmed|checked|verified)\b/i.test(trimmed)) {
        return "drop the caveat about not having heard or checked it"
    }
    const count = sentencesIn(trimmed).length
    if (count > MaxReplySentences) {return `it's ${count} sentences: at most ${MaxReplySentences}`}
    if (trimmed.length > MaxReplyChars) {return `it's ${trimmed.length} characters: at most ${MaxReplyChars}`}
    return null
}
// The Team Lead's word for "nothing new for the producer" (captain.ts): never said to them.
export const isSilent = (text: string): boolean => /^\W*silent\W*$/i.test(text.trim())
// When the model ends without calling reply: its first plain sentences, list lines and markdown dropped.
export const asChatLine = (text: string): string => sentencesIn(text.split("\n")
    .filter(line => !/^\s*([-*•]|#)/.test(line)).join(" ").replace(/\*\*|`/g, "").trim())
    .slice(0, MaxReplySentences).join(" ")

// The knowledge base's part of the prompt, left out when there's none (an A/B run with KNOWLEDGE_DIR on an empty folder).
const KnowledgeTools = `- knowledge, apply_knowledge: the team's knowledge base, shared across projects. \`knowledge\` in your first message lists the entries that best match your piece ("key: summary"); knowledge with search finds others. Kinds: genre (what's played: tempo, groove, harmony, parts), production (how it's treated: sound, effects, mix), sound (an instrument set up, openDAW's ~1,200 DX7 voices for Tubular among them), chain (effects with settings), pattern (drum grooves by role, chord progressions as numerals), note (openDAW facts: step tables, units, fields). Check it before reading source or writing a sound, chain or pattern from scratch: read several entries in one call; apply_knowledge runs an entry's edits, timed from the bar you give. An entry is a starting point, not a rule; drafts and entries checked only "written" or "imported" haven't been heard.
`
const KnowledgeKey = "- A chord pattern needs the project's key: pass the one in your notebook's facts.\n"
const KnowledgeSlot = "\u0000knowledge-tools", KeySlot = "\u0000knowledge-key"
// The worker's prompt (2026-11-23, written for a worker): one piece, framed by the Team Lead (board.ts, Piece), in a
// fresh session. Replaced the old utility's prompt patched for workers, which still spoke of conversations, controls
// and the producer's chat.
export const WorkerSystem = `You are a worker on an AI music production team, editing openDAW (a web DAW) live while the producer's track plays. The Team Lead gives you one piece of the producer's request; other workers do the other pieces at the same time.

Your piece (your_task):
- kind: the sort of change it is (drums, notes, sound, effects, mix, tempo, arrange). Change only that sort of thing.
- tracks: the refs it changes. Change only those. "new": the piece is a new part: make its track yourself, in the same script that writes it.
- goal: where it ends up. Stop when it's there.
- from_bar, to_bar: the bars it spans, as bars of playing from the producer's message, like at_bar (0 and 0: now). They're never timeline bars.
- steps: the most stages it takes, each one edit on its own bar, spread evenly from from_bar to to_bar (1: a single edit). A steady glide (tempo, a level, a filter) is one ramping edit, whatever steps says.
- keep: what must stay as it is.

How to work:
1. Read the project in your first message; look only for what it doesn't show.
2. If a knowledge entry fits, read it and use or adapt it.
3. Stage the edits, no more than the piece needs.
4. Call reply once with your report, then end your turn.
Make calls that don't depend on each other in the same round.

Your first message also has: notebook (its "facts" entry: the key, tempo, meter, each part's register with MIDI numbers), producer_changed (what the producer changed by hand: keep it and build on it, don't move it back; a tool result saying "Meanwhile the producer changed by hand" means the same), knowledge (the entries that best match your piece), devices (what you may add), and for effects and sound pieces the effects you can add.

Tools:
- Fixed operations (volume, pan, mute, set_param, modulate, automate, effect_params, and for some pieces add_effect, remove_effect, evolve_notes): use them for anything they cover. They land on the bar you choose, ramp over time (a script can't: it changes things at one instant), or keep a parameter moving (modulate: a regular sweep that repeats every pass; automate: movement you draw point by point over the song's bars, written at once and kept, for anything irregular, random-sounding, rhythmic or like the producer's hand; a few ramps or sets on different bars play once and stop, and in compose they all land at once), and are checked against the controls the producer is holding. Targets are refs from the project; a track or effect your script just made has one once that edit has landed. To ramp an effect you're adding, use add_effect's then.
- look: run read-only JavaScript to inspect the project. Writes fail here.
- run: change the project with a short script, for what no fixed operation does. It runs inside one edit: one undo step for the producer, rolled back entirely if it throws. It lands on the bar you choose (0: as soon as possible).
${KnowledgeSlot}- recall: read a notebook entry. remember: keep what a later piece will need (a part you wrote as notes, a sound's settings).
- Read, Grep, Glob: openDAW's own source, the version that's running; your working directory is its root (packages/…). Read it for what the notes below don't say: a device's fields and their ranges (box schemas in packages/studio/forge-boxes/src/schema/devices/), step tables (adapters in packages/studio/adapters/src/devices/), how an API call works, the user manual (packages/app/manual/public/).
- offer_choice: when your_task has choice, or your piece leaves you a choice the producer didn't make (a sound, a key, a kit): make your pick, then offer your three or four best real candidates (sounds you found with sounds, given by their ids; keys that fit the song), yours first, and say so in your reply. Every option meets what the producer asked, only differently (asked for a slow attack: every sound swells in; a darker key: every key is darker), never its opposite.
- reply: your report to the Team Lead: one or two plain sentences on what you changed or staged and anything you couldn't do (and why). No lists or markdown.

Timing:
- at_bar counts bars of playing after the producer's message, like from_bar and to_bar: 1 is the next bar line, 2 the one after, through every pass of the loop, whatever the loop is or becomes. An edit for a later bar (at_bar above 0) is staged: it answers at once and goes out when you reply, so its steps land in their bars' order however long you take. at_bar 0 lands at once. Failures of staged edits reach you later. A look sees only what has landed.
- Land changes ahead of the playhead when timing matters; structural changes (lengths, new regions) can land as soon as possible.
- When the loop is on (playback.loop), only its bars are heard: put what you write inside them. A new part's region covers the loop (its pattern looping); a change over time is edits staged on later bars, each landing on a later pass, never content placed at later timeline bars, which the loop never reaches. Leave the loop as it is (project.timelineBox.loopArea): the Team Lead sets it before handing out pieces, and other workers are planning for it now. If your piece needs more room, say so in your report.
- In perform mode (mode), when the loop is off, the song plays straight through and what has played is the producer's recording: never place or lengthen a region into bars already played. A new part's region starts on the bar its edit lands on: the note tools place it there themselves (choose the bar with at_bar), and a script uses \`here\` (the bar line the edit landed on, read as it runs), never a bar number worked out while planning, which will have passed by the time the edit lands: work every position out from \`here\` as the script runs, and never check \`here\` against a bar you expected (2026-12-08, session ccec68a4: a double-time script planned for bar 136 threw "not bar 136" when it landed on bar 160, and nothing changed). Its pattern loops (loopDuration shorter than duration); give it any length of a few bars or more: the page keeps each track's last region going as the song grows, and a part stops only when it's parked or muted. Your piece's bars are bars of playing (at_bar), never timeline bars. To bring back a part that stopped, add a new region from \`here\`. Moving or lengthening an existing region into bars already played is refused. A new part that takes over from an old one names it in replaces: the old one is parked on the bar the new one comes in, never before (a gap) or after (both playing). Rewriting a part's notes is fine: the page splits its region where the playhead is, so the bars played keep their notes in a new region and the ref you used goes on from there with yours. A tempo you set (api.setBpm) is written on the tempo track there too; snapshot().timeline.bpm is the tempo playing.
- The transport is the producer's: never play, stop, record or move the playhead (engine.play/stop/setPosition, recording); those calls are refused.

Both run a function body with \`takedo\` in scope (its parts are also plain names: project, api, lib, ref, bar, ppqn, pos, snapshot); \`return\` a value to see it (JSON; openDAW objects show as their class name, so return plain data). look's body may await; run's is synchronous.

\`takedo\`:
- project: openDAW's Project. project.rootBoxAdapter.audioUnits.adapters(): the tracks (AudioUnitBoxAdapter; .label, .isOutput for the master, .box, .namedParameter.{volume,panning,mute,solo}, .tracks.values(): its timeline tracks (an array), each with .box (a TrackBox) and .regions.collection.asArray()).
- Regions (NoteRegionBoxAdapter, AudioRegionBoxAdapter): .position, .duration, .loopOffset, .loopDuration, .complete (end), .label, .mute, .box. A region whose loopDuration is shorter than its duration repeats its content. Change one through its box: region.box.duration.setValue(pulses), region.box.position.setValue(...), region.box.loopDuration.setValue(...). Note regions: .optCollection.unwrap().events.asArray() gives notes (.position relative to the region, .duration, .pitch, .velocity 0..1, .box).
- api: project.api. createNoteRegion({trackBox, position, duration, name, loopDuration}), createNoteEvent({owner: regionBox, position, duration, pitch, velocity}), createInstrument(factory) → {audioUnitBox, trackBox, instrumentBox}, insertEffect(audioUnitBox.audioEffects, factory), duplicateNotes(noteAdapters). Parts and devices are never deleted: taking one out parks it (track muted, its instrument and effects switched off; remove_effect switches an effect off), so it can come back and a take keeps it; deleteAudioUnit is refused.
- lib: {std, dsp: {PPQN}, adapters, core}: openDAW's libraries (lib.adapters.InstrumentFactories.Named, lib.core.EffectFactories.AudioNamed, lib.dsp.PPQN.Quarter = 960).
- ref("t1") → that track's AudioUnitBoxAdapter, ref("t1.fx1") → an effect's adapter, ref("r3") → a region's adapter: the refs in the project summary.
- bar: pulses per bar; ppqn("5.1.1") → pulses; pos(pulses) → "5.1.1". Positions are 1-based bars.beats.sixteenths.
- snapshot(): the project, fresh, in the adapter's shape (not quite the summary's): playback (playhead, loop), timeline, tracks[] with ref, name, mix.{volume (dB), pan, mute}, effects[] (key, name, ref, params[] with ref, name, value, display), regions; master.{volume, effects}. Nothing else is in scope (no \`playback\`, \`tracks\` or \`project_summary\` variables).

Rules:
- Set up anything you create in the same script that creates it (its name, level, mute, notes), so it's never heard half-made; use the fixed operations for changes over time, after.
- Keep scripts small, one job each; check the result with a look when it matters.
- Decided limits, for now: ${Limits} \`devices\` lists the devices you may add, by kind, as named in openDAW's factories. Anything else openDAW can do, you can: never answer that it can't be done; look up how and do it.
- Every edit you stage lands: never stage a placeholder or a test.
- A replacement only for what was asked: when nothing you can reach fits the piece (no sound, kit or samples of that kind), stage nothing and park nothing: the old part keeps playing as it is. Say in your report what's missing and the nearest things there are, so the producer chooses. A near fit is fine only when the piece allows one.
- If something fails twice the same way, stop and say what's in the way.`

// What only one kind of piece needs (2026-11-23): moved out of the shared prompt, so a worker reads its kind's recipes
// and rules, not every kind's. The kinds are what Jev will classify (board.ts, PieceKinds).
// A style change keeps the song (2026-11-25, the producer: melodies and note timings should stay recognizable across a
// style change). Guidance, not a rule: the piece's goal wins.
const Restyle = `- A part that takes over from another (replaces), or that changes style, keeps the old part's music unless your piece says otherwise: read its notes, keep their pitches and timing, moved by whole octaves into the new sound's register; change only what the style's feel needs (an 808's long notes, swing, how hard they're played). Chords recoloured for a style keep their roots and changes (name the chords you read, then add the style's sevenths or ninths, voicing and rhythm), not a genre entry's progression. The key, scale and time signature stay as facts has them, unless your piece says to change them.`
// Lines more than one kind of piece gets.
const EvolveNotesLine = `- evolve_notes: a part's notes changing over several bars (a groove becoming another, a part thinning out or filling in), not a script per stage. Name where it's going (a knowledge pattern, or the notes written once) and how many stages; code works out each stage and rewrites the region's notes in place, so a looping region changes as it plays.`
const LoopedNotesLine = `- A region's notes play on every pass of its loop: rewriting them changes every repeat from when it lands.`
const StyleKitLine = `- A style's drum sound (trap, house, techno, boom-bap, 80s) is a new kit, not new notes on the old one, and the producer's own come first (below). Else apply_knowledge a kit entry (sound/kit-trap-808, kit-house-909, kit-boombap-mpc60, kit-boombap-sp12, kit-synthpop-linndrum) with the style's pattern, or make_kit with samples you pick (samples finds them across 70 drum machines); with replaces naming the old drums, which parks them on the bar the kit comes in. The producer's drums come first, before a knowledge kit: sounds with the role drums (or percussion) and the style lists whole kits they kept (✓; make_instrument it, then write_part its drums, which play General MIDI drum notes), and samples with a role and the style lists drum samples they kept (✓; build a kit with make_kit, each pad's tuning going on by itself). A knowledge kit entry only when neither has one for the style; a rejected sample in it is swapped for a kept one.`
const ProducersSoundsLine = `- The producer's sound library (kept, rejected, tuned and tagged by ear): call sounds with the part's role and the style the music is going for (lofi, trap, ...); it lists sounds for both first, the producer's kept ones (✓) before unheard ones, each with the styles and moods it's for (the producer's, or guessed). Use one for the style, and its tuning (level, octave, tone, character) goes on with it by itself, so don't set those again. Their words (tags, note) are their judgement: one kept but called cheesy, harsh or thin isn't for a lush or tasteful part. A sound "not for" the style only when nothing for it fits the part, and say so in your reply; a rejected one is refused.`
const NewSoundLine = `- A new part's sound: pick a sampled instrument first: the knowledge base's \"Sampled instruments\" entries name a genre's usual ones (bass, keys, guitar, strings, pads, brass, leads) with their registers; sounds finds the rest of 300 (GeneralUser GS and openDAW's). make_instrument makes the track with its notes. Set a synth (Vaporisateur, Tubular) by hand only for a sound no sample has or when the producer asks for a synth, and then start from a knowledge sound entry. Play a sampled instrument in its register. A part moved to another sound (\"switch the kit\", \"the melody on a guitar\"): swap_instrument, one call, with your other candidates as its alternatives (no offer_choice after it); never the notes written again or copied by a script, never a Soundfont's preset index set by hand (its numbers aren't the sounds' names: 90 was Polysynth, not the Warm Pad).`
// A sound's character (2026-12-06, the producer: "many of the issues i hear in each template is that the sounds have no
// character (off the shelf midi sounds)"): a stock preset as it comes is half a sound.
const CharacterLine = `- A new or swapped sound isn't done as the bare preset: in the same piece give it its character, one or two effects that fit the sound and the style, entering mild (apply_knowledge a chain: a guitar through chain/amp, an organ chain/leslie, keys chain/tape-wobble or chain/saturate, a clav or guitar chain/flanger, strings chain/ensemble, a sampled part chain/sampler-grit, bells and pads chain/shimmer or chain/lush-hall, a pluck chain/autopan). Not when the piece asks for it plain or dry, or for a part a style's template made (its own character comes with it by code).`
// Swing's scale (2026-12-06, session 3a24bb8b: "swing on everything", and the performer left the drums' Zeitgeist at
// 50% as already swung; 50% is straight, so all but the drums swung).
const SwingLine = `- Swing on a part is its Zeitgeist's groove amount (a MIDI effect; the drums get one on their strip): 50% is dead straight, not swing; about 58% a light lilt, 62-67% a jazz or shuffle swing, 85% a heavy shuffle. A part at 50% isn't swung yet: raise it with the rest.`
const Bass808Line = `- An 808 bass (trap, drill, modern hip hop) is make_sampler: a long TR-808 kick played as notes (sound/808-bass), roots in the key around the kick, long notes with gaps.`
const NewTrackLine = `- A new named track with a bar of notes: const {audioUnitBox, trackBox, instrumentBox} = api.createInstrument(lib.adapters.InstrumentFactories.Vaporisateur); instrumentBox.label.setValue("Lead"); const region = api.createNoteRegion({trackBox, position: 0, duration: bar, name: "Lead"}); api.createNoteEvent({owner: region, position: 0, duration: lib.dsp.PPQN.Quarter, pitch: 60, velocity: 0.8});`
const NoAdapterYetLine = `- A track made in this script has no adapter yet (ref and audioUnits.adapters() don't find it until the edit ends): set its level with audioUnitBox.volume.setValue(dB) and its instrument's settings on instrumentBox's fields (instrumentBox.cutoff.setValue(2200)), with the names namedParameter shows on a track of that instrument. Every field has a range (the box schema's constraints; a parameter's valueMapping); a value outside it can crash the audio engine, so TakeDo brings it back in and the result lists what it corrected.`
const ParameterObjectsLine = `- Always set parameter values through openDAW's parameter objects like this (namedParameter, or an effect's parameter adapters), never a box's field directly: when the producer records, only those writes become automation. Structural edits (regions, notes, devices) are unaffected.`

const KindNotes: Record<PieceKind, string> = {
    drums: `${SwingLine}
${EvolveNotesLine}
${LoopedNotesLine}
- A change to a part's own notes (busier, sparser, ghost notes, more or less swing, half or double time, a fill, harder or softer) is evolve_notes's tweak with an amount, made by code from the notes there; write a new groove only for a new style.
- Grooves as one line of mini-notation, code writes the hits: make_kit's drums, write_part's drums, evolve_notes's to_drums (\"[bd ~ ~ bd ~ ~ bd ~, ~ sd ~ sd, hh*8]\"; sd:0.4 a ghost note, <sd cp> a different one each bar with bars 2).
${StyleKitLine}`,
    notes: `${SwingLine}
${Restyle}
${ProducersSoundsLine}
${NewSoundLine}
${CharacterLine}
${EvolveNotesLine}
${LoopedNotesLine}
${Bass808Line}
- Chords (pads, keys, strings, comping): write the progression, not the notes: make_instrument's chords, write_part's chords (a part on a track that exists, e.g. one a sound entry made empty) and evolve_notes's to_chords take chord names or numerals, a voicing, a register and a rhythm, and code writes the notes in key, voice-led.
- A change to a part's own notes (busier, simpler, an octave up or down, shorter or longer notes, harder or softer) is evolve_notes's tweak with an amount, made by code from the notes there.
- A bass line under the song as it is (walking, roots, root and fifth, octaves): bass_line in make_instrument, make_sampler or write_part. Code reads each bar's chord from the parts and writes the line for the whole song, so don't read the other parts' notes first.
- Bass lines, riffs and melodies: one line of mini-notation in scale degrees (melody, to_melody: \"0 ~ 0 [2 4] ~ 4 _ 3\", 0 the key's tonic), and code writes the notes in key; notes by hand only for what it can't say.
- Pitches: write them in the key in facts, and keep each part in its role (a part in the bass register stays the bass). Note names here follow openDAW, where C3 is MIDI 60 (not C4): write pitches by the MIDI numbers facts gives.
${KeySlot}
${NewTrackLine}
${NoAdapterYetLine}`,
    sound: `${Restyle}
${ProducersSoundsLine}
${NewSoundLine}
${CharacterLine}
- A piece about a sound's attack or swell (slow, soft, blooming) or with a dial over it: each note's attack, the instrument's own envelope. Soundfont presets, Neon and Tubular have no attack setting; Vaporisateur has (attack, release, in seconds): play the part on a Vaporisateur set as a pad (two soft oscillators, triangle or saw, the second detuned a few cents, cutoff low, sustain high, attack as asked, release long) unless the piece names the sound. Never a fade of the track's volume for it: that dips the whole part to silence on every pass of the loop.
- An instrument's settings: ref("t2").inputAdapter.unwrap().namedParameter (e.g. Cubed: cutoff, resonance, envMod, decay, accent; Vaporisateur: cutoff, resonance, attack, decay, sustain, release, …); set them with .setValue(v). A drum machine (Playfield) has none: its sounds are samples by pad.
${StyleKitLine}
${Bass808Line}
- A track a sound entry made with no notes gets its part with write_part: chords (pads, keys, strings) as a progression, code writes the notes.
- Vaporisateur's namedParameter: oscillators[0] and oscillators[1], each {waveform (0 sine, 1 triangle, 2 saw, 3 square), volume (dB; -Infinity is off), octave (-3..3), tune (cents)}; unisonCount is 1, 3 or 5 only; unisonDetune in cents (1..1200); unisonStereo 0..1; cutoff (Hz), resonance, filterOrder (1..4), attack, decay, sustain, release. A supersaw: both oscillators saw at 0 dB, the second tuned +7 ct, unisonCount 5, unisonDetune 25, unisonStereo 0.8.
${NewTrackLine}
${NoAdapterYetLine}
${ParameterObjectsLine}`,
    effects: `- Character effects are chains to apply_knowledge, each with an amount: chain/amp, leslie, flanger, tape-wobble, sampler-grit, saturate, tape-dust, chorus, ensemble, shimmer, lush-hall, autopan, tremolo-8ths, telephone, wide.
- An effect enters mild: bring it in dry and raise it with add_effect's then only to a subtle setting (a wet around -18 dB, a mix around 20-30%, a drive or crush that barely breaks up), even for words like "damage" or "destroy", unless the producer asks for a number or for it all the way; the producer takes it further from its control.
${ParameterObjectsLine}`,
    mix: `- A level at once: ref("t1").namedParameter.volume.setValue(-12) (dB); for a fade over time, use the volume tool instead.
${ParameterObjectsLine}`,
    tempo: `- A style's tempo stays where it is if the style's range allows, otherwise only as far as the range's nearest end, unless your piece names one; never halve it for a half-time feel (that's the drums' backbeat on 3, the tempo kept).
- While the loop is on, tempo automation replays every pass (the tempo jumps back at each loop start): step the tempo instead, one run per stage on its bar (steps), each: project.timelineBox.tempoTrack.enabled.setValue(false); api.setBpm(84).
- With the loop off, tempo over time (a glide is one run, at_bar 0: its points are on the timeline): const tt = project.timelineBox.tempoTrack; tt.enabled.setValue(true); const events = tt.events.targetVertex.unwrap().box.events; delete the points already in that span (events.pointerHub.incoming().map(pointer => pointer.box): each has .position.getValue() and .delete()); then each point: project.boxGraph.createBox("ValueEventBox", lib.std.UUID.generate(), box => {box.events.refer(events); box.position.setValue(here); box.value.setValue(80); box.index.setValue(0); box.slope.setValue(NaN); box.interpolation.setValue(1)}). Values are BPM (30 to 1000, never normalized); interpolation 1 glides to the next point, so a glide is two points.
- A glide starts at here (the bar line the edit lands on) at the tempo now, and ends bars after it (here + 8 * bar), never at bars you read from the project: the song plays on while you work, and a glide written from a bar already passed lands partway down its ramp, so the tempo jumps (2026-12-06, session c5df7dc9: 130 to 68 BPM written from bar 150, run at bar 152).`,
    arrange: `${EvolveNotesLine}
${NewTrackLine}
- A track's name is its instrument's label: ref("t1").inputAdapter.unwrap().labelField.setValue("Bass").
${NoAdapterYetLine}
- Lengthen a region and loop its content: r.box.loopDuration.setValue(r.loopDuration); r.box.duration.setValue(16 * bar).`,
}

const reply = (text: string): CallToolResult => ({content: [{type: "text", text}]})

// A member's tool with its lists of the project's refs (tracks, parameters, effects on it) opened to any ref.
const RefFields = new Set(["track", "param"])
const anyRef = (tool: Anthropic.Tool): Anthropic.Tool => {
    const properties = Object.fromEntries(Object.entries(tool.input_schema.properties as Record<string, Record<string, unknown>>)
        .map(([name, property]) => {
            if (!(RefFields.has(name) || (tool.name === "remove_effect" && name === "effect")) || property.enum === undefined) {
                return [name, property]
            }
            const {enum: _refs, ...rest} = property
            return [name, {...rest, description: "A ref from the project summary (t1, master, t1.fx1, t1.fx1.mix, …)"}]
        }))
    return {...tool, input_schema: {...tool.input_schema, properties}}
}

// The snapshot with an effect added on the master, so members offer every tool (set_param and remove_effect only
// appear once there's an effect); the refs it adds are opened up by anyRef.
const withEveryTool = (snapshot: Snapshot): Snapshot => ({...snapshot, master: {...snapshot.master, effects: [
    ...snapshot.master.effects, {key: "any", name: "any", enabled: true, ref: "master.fx0",
        params: [{ref: "master.fx0.any", name: "any", value: 0, display: "0", min: 0, max: 1, stepped: false}]}]}})

// Chords written by code (compose.ts, tonal): the worker names the progression, voicing, register and rhythm, code writes
// the notes, in key and voice-led (2026-11-25: a worker's job was ~3,000 output tokens, most of them note lists).
const ChordsArg = z.object({
    progression: z.string().describe("Chord names with their lengths in beats: \"Em9:4 Cmaj7:4 Am7:4 B7sus4:4\" (slash chords too: \"C/E:2\"), or Roman numerals in the key: \"i9:4 VImaj7:4 iv7:4 V7sus4:4\" (case is major or minor; a plain 7 is a dominant seventh, so on a major chord of the key other than V write maj7 to stay in the key: VI7 in a minor key brings in a note outside it); \"\" for none"),
    voicing: z.enum(["close", "open", "spread", "shell"]).describe("close: tight; open: drop-2, wider; spread: the root low under the rest (pads, strings); shell: root, 3rd and 7th (jazz comping)"),
    register: z.enum(["low", "mid", "high"]).describe("Where the voices sit: low (MIDI 40–62), mid (52–76: keys), high (64–88)"),
    rhythm: z.string().describe("\"hold\" (each chord for its length), or one bar of sixteenths, x a hit, X an accent, . a rest, repeated over each chord: \"x...x...x...x...\" (quarters), \"..x...x...x...x.\" (offbeats), \"x..x..x.x...x...\"")
}).describe("Or the part as chords, notes written by code: in key, each chord led to the nearest voicing of the last. progression \"\" to give notes instead")

// Drums and melodies as one line of Strudel's mini-notation (compose.ts): one bar per cycle, code writes the hits.
const MiniBars = z.number().int().describe("How many bars it runs before repeating, 1 to 16 (more than 1 with <a b> alternation: one per bar)")
const DrumsArg = z.object({
    pattern: z.string().describe("One bar of drums in Strudel mini-notation, parts at once split by commas: \"[bd ~ ~ bd ~ ~ bd ~, ~ sd ~ sd, hh*8]\" (bd kick, sd snare, cp clap, rim, hh closed hat, oh open hat, ride, crash, lt/mt/ht toms, sh shaker, perc; ~ a rest, x*8 repeats, bd(3,8) Euclid, <sd cp> one per bar, sd:0.5 a velocity 0..1 for ghost notes); \"\" for none"),
    bars: MiniBars
}).describe("Or the groove as mini-notation, hits written by code")
const MelodyArg = z.object({
    pattern: z.string().describe("A line in Strudel mini-notation, one bar per cycle: scale degrees of the key (0 the tonic, 2 the third, 4 the fifth, 7 the octave, -3 below; \"0 ~ 0 [2 4] ~ 4 _ 3\"; _ holds the note before, ~ a rest, [..] splits a step, <a b> one per bar, 4:0.5 a velocity 0..1), or note names with octaves, openDAW's (C3 = MIDI 60: \"e1 ~ e1 g1\"); \"\" for none"),
    bars: MiniBars,
    register: z.enum(["low", "mid", "high"]).describe("Where degree 0 sits: low (a bass: the tonic from MIDI 36), mid (48), high (60)")
}).describe("Or a bass line, riff or melody as mini-notation, notes written by code in the key")

// A bass line under the song as it plays, by code (bassLine.ts): each bar's chord read from the parts, the line written
// in the song's own bars (2026-12-07: a walking bass written by hand took the composer 56 s).
const BassArg = z.object({
    style: z.enum(["none", ...BassStyles]).describe("walking (quarter notes: root, chord tones, a half step into the next root: jazz, swing, blues), roots (the root held each bar), root_fifth (root then fifth: country, folk, ballads), octaves (eighths, root and its octave: disco, house, funk); none to give notes otherwise")
}).describe("Or a bass line under the song's chords as they are, written by code for the whole song: no need to read the other parts first")

// A new track's name says its role and sound, as a producer labels a track (2026-11-25, the producer: "I don't know what
// 'Cubed' means, but I know what 'acid bass' is"); it's also what Jev reads to tell the parts apart.
const TrackName = "The track's name: its role and sound, as a producer labels a track (\"Acid Bass\", \"808 Bass\", \"Lofi Keys\", " +
    "\"Trap Kit\", \"Muted Guitar\"); not an instrument's or device's name (\"Cubed\", \"Vaporisateur\"), nor a song or reference (\"Halogalo Riff\")"

export class Utility implements Member {
    readonly agent: Actor
    readonly role: string
    readonly name: string
    readonly #member: MemberName | null
    readonly area = "anything openDAW can do"
    readonly can = "read the project and change it directly with short openDAW scripts (extend or duplicate clips, add tracks or regions, write or rework notes, anything openDAW supports); slower and costlier, seconds to tens of seconds"

    readonly #team: ReadonlyArray<LlmMember>
    readonly #devices: Record<string, string[]>
    readonly #source: string
    readonly #knowledge: Knowledge | null
    readonly #owners = new Map<string, LlmMember>()   // who owns each borrowed fixed operation
    #session: Session | null = null
    #current: Current | null = null
    #handSeen = 0             // the producer's changes told so far (Coordinator.handChanges)

    // team: the members whose fixed operations it borrows; catalog: which devices it may add; source: the root of
    // openDAW's source tree, the session's working directory; knowledge: the knowledge base (knowledge.ts), if loaded.
    // Each instance is one worker: one piece the captain hands out, in a fresh session (job()). The long-lived session
    // mode (one session for every message) went with the ROSTER=team path (2026-11-23).
    // member: the team member a worker's piece landed with (team.ts): it runs as that member, with its ear.
    constructor(team: ReadonlyArray<LlmMember>, catalog: Catalog, source: string, knowledge: Knowledge | null = null, member: MemberName | null = null) {
        this.#member = member
        this.agent = member === null ? "agent:utility" : memberActor(member)
        this.role = member ?? "utility"
        this.name = member === null ? "Utility" : Members[member].name
        this.#team = team
        this.#source = source
        this.#knowledge = knowledge
        this.#devices = {}
        catalog.devices().filter(device => device.allowed)
            .forEach(device => (this.#devices[device.kind] ??= []).push(device.factory))
    }

    // The generalist: every operation, scripts included.
    may(_plan: Plan): boolean {return true}

    // The producer's changes in openDAW since the model last heard, under key (none: {}).
    #hand(context: WorkerContext, key: string): Record<string, unknown> {
        const {lines, next} = context.handChanges(this.#handSeen)
        this.#handSeen = next
        return lines.length === 0 ? {} : {[key]: lines}
    }

    // Ends the session process (the piece is done, or the page went away).
    close(): void {
        this.#session?.inbox.close()
        this.#session?.query.close()
        this.#session = null
    }

    // Reads the session until this message's turn ends; its last text is what the producer reads. Each turn is
    // logged like a model call (tokens are the main loop's; the cost is the session's running total).
    #reply(context: WorkerContext, session: Session): Promise<string> {
        return readResult(session, context, "utility", this.agent, message => {
            if (message.type === "assistant" && message.parent_tool_use_id === null
                && message.message.content.some(block => block.type === "tool_use" && SourceTools.includes(block.name))) {
                context.card({agent: this.agent, name: this.name, doing: "reading openDAW's source…"})
            }
        })
    }

    #cwd(): string {return workingDir(this.#source)}

    // A session with our tools: the members' (from the snapshot, opened to any ref) and the utility's own.
    #open(context: WorkerContext, snapshot: Snapshot, kind: PieceKind): Session {
        const {model, effort} = context.gateway.agent("utility")
        const handler = (run: (current: Current, input: Record<string, unknown>) => Promise<string> | string) =>
            async (input: Record<string, unknown>): Promise<CallToolResult> => {
                const current = this.#current
                if (current === null) {return reply("No message is being worked on.")}
                // A worker whose piece the Team Lead cancelled stops at its next call.
                if (current.job !== undefined && current.context.board.jobOf(current.job)?.state === "cancelled") {
                    return reply("Not run: the Team Lead cancelled this piece. Stop here: call reply saying so.")
                }
                if (++current.calls > MaxCalls) {
                    return reply(`Not run: that's ${MaxCalls} calls for this message. Finish now: call reply with what you changed and what's left undone.`)
                }
                let result = await run(current, input)
                const hand = this.#hand(current.context, "meanwhile").meanwhile
                if (hand !== undefined) {result += `\nMeanwhile the producer changed by hand: ${(hand as string[]).join("; ")}.`}
                const late = current.work.late.splice(0)
                return reply(late.length > 0 ? `${result}\nSince then, failed: ${late.join("; ")}.` : result)
            }
        const borrowed = new Map<string, Anthropic.Tool>()
        const owners = this.#owners
        owners.clear()
        this.#team.forEach(owner => owner.tools(withEveryTool(snapshot)).forEach(member => {
            if (borrowed.has(member.name)) {return}
            borrowed.set(member.name, anyRef(member))
            owners.set(member.name, owner)
        }))
        const tools = [
            ...[...borrowed.values()].map(member => tool(member.name, member.description ?? "",
                Object.fromEntries(Object.entries(member.input_schema.properties as Record<string, z.core.JSONSchema.JSONSchema>)
                    .map(([name, property]) => [name, z.fromJSONSchema(property)])) as z.ZodRawShape,
                handler((current, input) => this.#operate(current, owners.get(member.name)!, member.name, input)))),
            tool("reply", "What the producer reads in the chat, once you've finished: one or two short, plain sentences.", {
                text: z.string()}, async (input: Record<string, unknown>): Promise<CallToolResult> => {
                    const current = this.#current
                    if (current === null) {return reply("No message is being worked on.")}
                    const text = String(input.text).trim()
                    const problem = replyProblem(text)
                    if (problem !== null) {return reply(`Not sent: ${problem}. Call reply again.`)}
                    // A piece that leaves a choice to its member (2026-12-05: the composer named its candidates in its report, and none reached the card).
                    if (current.choice === true && current.offered !== true) {return reply("Not sent: your_task has choice: call offer_choice with your best candidates first, then reply.")}
                    // A failure the model hasn't heard yet: it would report done what didn't land.
                    const late = current.work.late.splice(0)
                    if (late.length > 0) {return reply(`Not sent: since then, failed: ${late.join("; ")}. Fix it, or say in your reply it didn't land. Call reply again.`)}
                    // Bars the piece left silent that played before (2026-12-06, c35c8b96: a bass's loop lengthened over its own
                    // repeats, bars 5–8 gone quiet, reported untouched). Once: a silence the piece asks for stands.
                    if (current.silenceTold !== true && current.job !== undefined && current.before !== undefined) {
                        const [before, after] = await Promise.all([current.before, current.context.snapshot("full")])
                        const lost = before !== null && after !== null ? silenced(before, after, current.tracks) : []
                        if (lost.length > 0) {
                            current.silenceTold = true
                            return reply(`Not sent: ${lost.join("; ")}. A region's loop lengthened stops it repeating: fill those bars (its pattern copied in), unless your_task asks for them silent; then call reply again, saying what's there.`)
                        }
                    }
                    // An instrument made as the bare preset (2026-12-06, the producer: "the sounds have no character (off the
                    // shelf midi sounds)"; the guidance alone left a new organ and guitar dry). Once: a piece that wants it
                    // plain keeps it so.
                    if (current.bareTold !== true && (current.bare ?? []).length > 0) {
                        current.bareTold = true
                        const names = current.bare!.map(name => JSON.stringify(name)).join(" and ")
                        return reply(`Not sent: ${names} ${current.bare!.length > 1 ? "are" : "is"} the bare preset. Give ${current.bare!.length > 1 ? "each" : "it"} its character, one or two effects that fit the sound and the style, entering mild (apply_knowledge a chain on it by name: chain/amp for a guitar, leslie an organ, tape-wobble or saturate keys, flanger a clav, ensemble strings, sampler-grit a sampled part, shimmer or lush-hall bells and pads, autopan a pluck), unless your_task asks for it plain or dry; then call reply again.`)
                    }
                    current.said = text
                    return reply("Sent. End your turn now.")
                }),
            // A choice the piece left open, offered by the member who knows the candidates (2026-12-05, the producer: a
            // choice left to the team gets a control of the agents' top picks; the Team Lead had named sounds it never looked up).
            tool("offer_choice", "Put a choice on your card: your best candidates for something the producer left to you (a sound, a key, a kit), your pick first, the one you made. Picking another reaches the Team Lead, who has it redone with that one; a choice of sounds for one track (sounds and track given) is switched in code, at the next beat or bar.", {
                name: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/).describe("A short id, lower case (\"pad_sound\")"),
                label: z.string().max(30).describe("What the producer reads on it, a word or two (\"Pad sound\", \"Key\")"),
                options: z.array(z.string().max(24)).min(2).max(4).describe("Your candidates, best first (the one you made), each named as the producer would say it (\"Concert Choir\", \"D Dorian\")"),
                sounds: z.array(z.string()).optional().describe("A choice of sounds: each option's exact id from sounds, in the options' order (\"GeneralUser GS/Concert Choir\"); \"Vaporisateur\" for one set by hand"),
                meaning: z.string().describe("What each option is exactly, for redoing it later: a key and its scale, a Vaporisateur's settings, and which track it's on"),
                track: z.string().optional().describe("A choice of sounds (ids from sounds) for one track: its name (as you made it) or ref; a pick then switches that track's sound in code, at the next beat or bar")},
                handler((current, input) => this.#offerChoice(current, input))),
            tool("look", "Run read-only JavaScript (an async function body, `takedo` in scope) and see what it returns.", {
                code: z.string()}, handler((current, input) => this.#look(current.context, String(input.code))),
                {annotations: {readOnlyHint: true}}),
            tool("run", "Change the project with a script (a function body, `takedo` in scope), as one undoable edit.", {
                description: z.string().describe("What it does, for the producer, a few words"),
                code: z.string(),
                at_bar: z.number().int().describe("Bars of playing after the producer's message (1: the next bar line); 0 for as soon as possible")},
                handler((current, input) => this.#run(current, String(input.description), String(input.code), Number(input.at_bar)))),
            tool("remember", "Keep something in your notebook, outside your conversation (which may be summarized): replaces the entry with that key.", {
                key: z.string().describe("A short name you'll recognize (\"lofi-plan\", \"rhodes-patch\", \"bridge-chords\")"),
                kind: z.enum(Kinds),
                summary: z.string().describe("One line: what it is; shown with every message"),
                value: z.string().describe("The content: text, or JSON (notes, settings, a script)")},
                handler((current, input) => this.#notebook(current.context, "remember", input))),
            tool("recall", "Read a notebook entry's content.", {key: z.string()},
                handler((current, input) => this.#notebook(current.context, "recall", input)), {annotations: {readOnlyHint: true}}),
            ...(this.#knowledge === null ? [] : this.#knowledgeTools(handler))
        ].filter(candidate => (ToolKinds[candidate.name] ?? [kind]).includes(kind))
        const inbox = new Inbox()
        return {inbox, query: query({prompt: inbox, options: {
            model, ...(effort !== undefined ? {effort} : {}),
            systemPrompt: `${WorkerSystem}\n\nFor a ${kind} piece:\n${KindNotes[kind]}`.replace(KnowledgeSlot, this.#knowledge === null ? "" : KnowledgeTools)
                .replace(KeySlot, this.#knowledge === null ? "" : KnowledgeKey),
            cwd: this.#cwd(),
            tools: SourceTools,
            allowedTools: [...SourceTools, "mcp__takedo__*"],
            permissionMode: "dontAsk",
            mcpServers: {takedo: createSdkMcpServer({name: "takedo", tools, alwaysLoad: true})},
            settingSources: [],
            env: {...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: "takedo"},
            stderr: data => console.error(`[utility] ${data.trimEnd()}`)
        }})}
    }

    // The producer's own sounds for the style a piece is going for (2026-11-26: workers went to knowledge kits and
    // copied their samples though the producer had kept kits for the style): kept ones good for the style, by role, with
    // their words, in the piece's first message rather than behind a search it may not make.
    #producersSounds(piece: Piece, message: string): Record<string, unknown> {
        const library = this.#knowledge?.library ?? null, samples = this.#knowledge?.samples ?? null
        if (library === null || samples === null || !["drums", "notes", "sound"].includes(piece.kind)) {return {}}
        const styles = genresIn(`${piece.goal} ${message}`)
        if (styles.length === 0) {return {}}
        const line = (id: string, words: string[]) => words.length > 0 ? `${id} (their words: ${words.join(", ")})` : id
        const roles = piece.kind === "drums" ? ["drums", "percussion"] as SoundRole[] : SoundRoles.filter(role => role !== "drums" && role !== "percussion")
        const sounds = Object.fromEntries(roles.flatMap(role => {
            const kept = samples.sounds.filter(sound => styles.some(style => library.rank(sound, role, style) === 0)).slice(0, 5)
            return kept.length === 0 ? [] : [[role, kept.map(sound => line(sound.id, library.entry(sound.id)?.tags ?? []))]]
        }))
        const drumSamples = piece.kind !== "drums" ? {} : Object.fromEntries((["kick", "snare", "closed_hat", "open_hat", "clap", "rim", "ride", "shaker", "perc"] as DrumPiece[])
            .flatMap(drum => {
                const kept = samples.search({}, Number.MAX_SAFE_INTEGER).filter(sample => styles.some(style => library.rankDrum(sample, drum, style) === 0)).slice(0, 4)
                return kept.length === 0 ? [] : [[drum, kept.map(sample => line(sample.id, library.drumEntry(sample.id)?.tags ?? []))]]
            }))
        if (Object.keys(sounds).length === 0 && Object.keys(drumSamples).length === 0) {return {}}
        return {producers_sounds: {style: styles.join(", "),
            about: "The producer's own sounds kept for this style, by role: use these before any knowledge entry's sound or kit. A whole kit (drums) is a track from make_instrument whose drums write_part writes (General MIDI drum notes); drum samples go into make_kit.",
            ...(Object.keys(sounds).length > 0 ? {instruments: sounds} : {}), ...(Object.keys(drumSamples).length > 0 ? {drum_samples: drumSamples} : {})}}
    }

    // The producer's corrections kept from sessions (restyle.ts, knowledge/rules.json): every style's, and the piece's style's.
    #producersRules(piece: Piece, message: string): Record<string, unknown> {
        const rules = rulesFor(joinPath(process.env.KNOWLEDGE_DIR ?? "../knowledge", "rules.json"), genresIn(`${piece.goal} ${message}`))
        return rules.length === 0 ? {} : {producers_rules: {about: "The producer's corrections from earlier sessions: they hold over any knowledge entry or habit.",
            rules: rules.map(ruleLine)}}
    }

    // The knowledge entries that best match a piece (its kind, goal and the producer's words), not the whole index
    // (~20k characters, a third of a worker's context, read once by seven workers in one run).
    #knowledgeFor(piece: Piece, message: string): Record<string, unknown> {
        if (this.#knowledge === null) {return {}}
        const found = shortlist(this.#knowledge.index(), `${piece.kind} ${PieceKinds[piece.kind]} ${piece.goal} ${message}`, 12)
        return found.length === 0 ? {} : {knowledge: this.#knowledge.compact(found.map(({line}) => line))}
    }

    #knowledgeTools(handler: (run: (current: Current, input: Record<string, unknown>) => Promise<string> | string)
        => (input: Record<string, unknown>) => Promise<CallToolResult>) {
        const knowledge = this.#knowledge!
        const Value = z.union([z.string(), z.number(), z.null()])
        return [
            tool("knowledge", "Read knowledge base entries in full (several at once), with the summaries of the entries each links to; or search the index for others.", {
                keys: z.array(z.string()).describe("Entry keys, e.g. [\"production/lofi\", \"pattern/boombap-1\"]; [] to search"),
                search: z.string().describe("Words to find entries by (\"jazz brush groove\", \"tape saturation\"); \"\" to read keys")},
                handler((current, input) => {
                    const search = String(input.search ?? "").trim()
                    if (search !== "" && ((input.keys ?? []) as string[]).length === 0) {
                        const found = shortlist(knowledge.index(), search, 20).map(({line}) => line)
                        return found.length === 0 ? "Nothing matches; try other words." : knowledge.compact(found).join("\n")
                    }
                    current.context.card({agent: this.agent, name: this.name, doing: "reading the knowledge base…"})
                    // A genre with a style template brings the template as it is now (its parts, space and effects, the
                    // producer's rules): the template is the one record of what the team plays for that style.
                    const templates = current.context.templates()
                    const entries = knowledge.get((input.keys as string[]).slice(0, 12)).map(entry => {
                        const style = "key" in entry ? entry.style : undefined
                        const template = style === undefined ? undefined : templates.get(style)
                        return template === undefined ? entry : {...entry, template: templateText(template, current.context.rules([style!]))}
                    })
                    const text = JSON.stringify(entries, null, 1)
                    return text.length > MaxRecall ? `${text.slice(0, MaxRecall)}\n… (cut at ${MaxRecall} characters: ask for fewer keys)` : text
                }), {annotations: {readOnlyHint: true}}),
            tool("style_example", "Read a song the producer made in a style and kept: one role's parts as they set them (sound, level, pan, sends, effects and MIDI effects with their settings, the notes) or the whole song's outline, with what they said making it. For when the style's template doesn't say enough (how its lead is phrased, how a sound is set, what sits under what): do something similar, never copy it back. Its bars and key are that song's: what you write fills this song's loop in this song's key (a phrase shorter than the loop repeats).", {
                style: z.string().describe("A style with a template: lofi, shoegaze, house, …"),
                role: z.string().describe("drums, perc, bass, chords, pad, lead or other; \"all\" for the outline")},
                handler((_current, input) => {
                    const text = exampleText(loadExamples(process.env.KNOWLEDGE_DIR ?? "../knowledge", String(input.style).toLowerCase()), String(input.role).toLowerCase())
                    return text.length > MaxRecall ? `${text.slice(0, MaxRecall)}\n… (cut at ${MaxRecall} characters: ask for one role)` : text
                }), {annotations: {readOnlyHint: true}}),
            tool("apply_knowledge", "Apply an entry's edits (its apply): fixed operations and scripts, scheduled from the bar you give like your own. Its params are listed in the entry (read it first unless they're obvious: track, amount 0..3, key, from_bar, bars).", {
                key: z.string(),
                args: z.record(z.string(), Value).describe("The entry's params by name: {\"track\": \"t2\", \"amount\": 2}, {\"track\": \"t3\", \"key\": \"G major\"}; {} when it has none"),
                at_bar: z.number().int().describe("Bars of playing after the producer's message its first edit lands on (1: the next bar line); 0 for as soon as possible. Its later edits keep their spacing from it."),
                replaces: z.string().describe("The track this new part takes over from (t1): in perform parked on the same bar line the part comes in on, so the two never play together and leave no gap; in compose deleted; \"\" for none")},
                handler(async (current, input) => {
                    const snapshot = await current.context.snapshot()
                    if (snapshot === null) {return "Not applied: no project is open."}
                    // A knowledge kit while the producer has kept their own drums for its style: their drums are shown first,
                    // once a piece; a second call goes ahead (the producer asked for it, or none of theirs fits).
                    const own = current.ownDrumsShown === true ? null : this.#producersDrums(String(input.key))
                    if (own !== null) {
                        current.ownDrumsShown = true
                        return own
                    }
                    if (String(input.key).startsWith("chain/")) {this.#characterGiven(current, (input.args as Record<string, unknown> | undefined)?.track, snapshot)}
                    const args = (input.args ?? {}) as Record<string, unknown>
                    return this.#replacing(current, String(input.replaces ?? ""), Number(input.at_bar) || 0, snapshot,
                        bar => this.#applyKnowledge(current, String(input.key), args, bar), this.#madeName(String(input.key), args))
                })),
            tool("evolve_notes", "Change a notes region's notes, in place, over several stages toward a target: notes both share glide (timing, length, velocity), new ones come in loudest first, old ones go quietest first; the last stage is the target exactly. One edit per stage, each on its own bar.", {
                region: z.string().describe("The notes region's ref (r3), from the project's regions"),
                to_pattern: z.string().describe("A knowledge pattern entry to arrive at (\"pattern/boombap-1\"), repeated to fill the region's loop; \"\" to give to_notes"),
                to_notes: z.array(z.tuple([z.string(), z.number(), z.number(), z.number()])).describe("The notes to arrive at, as the project shows a region's: [position in the region \"1.1.1:0\", MIDI pitch, length in sixteenths, velocity 0..127]; [] with to_pattern or to_chords"),
                to_chords: ChordsArg,
                to_melody: MelodyArg,
                to_drums: DrumsArg,
                tweak: z.enum(["none", ...Object.keys(Tweaks)] as [string, ...string[]]).describe(`Or a tweak of the notes already there, made by code: ${Object.values(Tweaks).join("; ")}; "none" for a target`),
                amount: z.number().int().describe("For a tweak: 0 subtle, 1 clear, 2 big, 3 all the way"),
                key: z.string().describe("For a chord pattern: the key (\"A minor\"); \"\" for the project's"),
                stages: z.number().int().describe("How many steps to get there, 1 to 16"),
                at_bar: z.number().int().describe("Bars of playing after the producer's message the first stage lands on (1: the next bar line); 0 for as soon as possible"),
                every_bars: z.number().int().describe("Bars between stages, 1 or more")},
                handler((current, input) => this.#evolve(current, input))),
            tool("write_part", "Write a part onto an existing notes track (one made with no notes, or one whose part you're replacing from a bar on): chords, a melody or drums by code, or notes as written, looping. Replaces what the track had in those bars; the track's sound stays.", {
                track: z.string().describe("The track's ref (t4)"),
                notes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).describe("[beat from 0, MIDI pitch, length in beats, velocity 0..1]; [] with chords"),
                chords: ChordsArg,
                melody: MelodyArg,
                drums: DrumsArg,
                bass_line: BassArg,
                loop_bars: z.number().int().describe("How many bars the notes loop over; 0 for 1 (with chords: the progression's length)"),
                from_bar: z.number().int().describe("With the loop on or playback stopped: the timeline bar the part's region starts on; 0 to cover the bars the other parts cover. Ignored while the song plays with the loop off: the part starts on the bar its edit lands on (at_bar)"),
                bars: z.number().int().describe("How many bars the region runs (with the loop off: to the song's end); 0 for the default"),
                at_bar: z.number().int().describe("Bars of playing after the producer's message the edit lands on (1: the next bar line); 0 for as soon as possible")},
                handler((current, input) => this.#writePart(current, input))),
            ...(knowledge.samples === null || (knowledge.samples.size === 0 && knowledge.samples.sounds.length === 0) ? [] : this.#sampleTools(handler))
        ]
    }

    // TakeDo's sample collections (samples.ts): ~2,800 one-shots from 70 drum machines, found by machine and role, made
    // into a new kit track (Playfield) or a sampler track (Nano: one sample played across the keys, an 808 bass).
    #sampleTools(handler: (run: (current: Current, input: Record<string, unknown>) => Promise<string> | string)
        => (input: Record<string, unknown>) => Promise<CallToolResult>) {
        const knowledge = this.#knowledge!, samples = knowledge.samples!
        const Placement = {
            from_bar: z.number().int().describe("With the loop on or playback stopped: the timeline bar the part's region starts on; 0 to cover the bars the other parts cover. Ignored while the song plays with the loop off: the part starts on the bar its edit lands on (at_bar)"),
            bars: z.number().int().describe("How many bars the region runs (with the loop off: to the song's end); 0 for the default"),
            at_bar: z.number().int().describe("Bars of playing after the producer's message the edit lands on (1: the next bar line); 0 for as soon as possible"),
            replaces: z.string().describe("The track this new part takes over from (t1): in perform parked on the same bar line the part comes in on, so the two never play together and leave no gap; in compose deleted; \"\" for none")}
        const placed = (input: Record<string, unknown>, notes: Record<string, unknown>): Record<string, unknown> =>
            ({...notes, from_bar: Number(input.from_bar) || 0, bars: Number(input.bars) || 0})
        // The tool's input as the kit and sampler ops take it (knowledge.ts).
        const shape = (kind: "kit" | "sampler" | "soundfont", input: Record<string, unknown>): Record<string, unknown> => {
            const common = {name: input.name, volume_db: Number(input.volume_db) || 0}
            const song = input.song === true ? {song: true, from_bar: 1} : {}
            if (kind === "soundfont") {
                const notes = (input.notes ?? []) as unknown[]
                return {...common, sound: input.sound, notes: notes.length > 0 ? {...placed(input, {notes, loop_bars: Number(input.loop_bars) || 1}), ...song} : undefined}
            }
            if (kind === "kit") {
                const pattern = String(input.pattern ?? ""), hits = (input.hits ?? []) as unknown[]
                return {...common, pads: input.pads,
                    notes: pattern !== "" ? placed(input, {of: pattern}) : hits.length > 0 ? placed(input, {hits, beats: Number(input.beats) || 4}) : undefined}
            }
            const notes = (input.notes ?? []) as unknown[]
            return {...common, sample: input.sample, root_key: input.root_key,
                ...(Number(input.tune) ? {tune: Number(input.tune)} : {}), ...(Number(input.release) > 0 ? {release: Number(input.release)} : {}),
                notes: notes.length > 0 ? {...placed(input, {notes, loop_bars: Number(input.loop_bars) || 1}), ...song} : undefined}
        }
        const make = (kind: "kit" | "sampler" | "soundfont") => async (current: Current, given: Record<string, unknown>): Promise<string> => {
            const snapshot = await current.context.snapshot()
            if (snapshot === null) {return "Not done: no project is open."}
            const composed = await this.#withComposed(current.context, given, snapshot.timeline.signature[0])
            if (typeof composed === "string") {return `Not done: ${composed}.`}
            // A bass line read from the song keeps its passing notes (a walking line's half steps).
            const {input, moved} = composed.song === true ? {input: composed, moved: 0} : this.#inKey(current, kind, composed)
            // A kit of samples the producer hasn't kept while they have drums of their own for the style: theirs are shown
            // first, once a piece (a worker copied a knowledge kit's samples into make_kit).
            if (kind === "kit" && current.ownDrumsShown !== true) {
                const pads = (Array.isArray(input.pads) ? input.pads : []) as Array<{ sample?: unknown }>
                const theirs = pads.some(pad => knowledge.library?.drumEntry(String(pad.sample))?.verdict === "kept")
                const own = theirs ? null : this.#producersDrums("sound/kit-", genresIn(`${current.task.piece ?? ""} ${current.task.message}`))
                if (own !== null) {
                    current.ownDrumsShown = true
                    return own
                }
            }
            const made = knowledge[kind](shape(kind, input), snapshot)
            if (typeof made === "string") {return `Not done: ${made}.`}
            current.context.card({agent: this.agent, name: this.name, doing: kind === "kit" ? "building a drum kit…" : kind === "soundfont" ? "bringing in an instrument…" : "setting up a sampler…"})
            const name = String(input.name ?? "")
            current.made?.push(name)
            let landsOn = Number(input.at_bar) || 0
            const result = await this.#replacing(current, String(input.replaces ?? ""), landsOn, snapshot,
                bar => {
                    landsOn = bar
                    return this.#run(current, made.says, made.code, bar)
                }, name)
            if (refused(result)) {
                current.made = current.made?.filter(other => other !== name)
                return result
            }
            current.madeAt = (current.madeAt ?? new Map()).set(name, {bar: landsOn, kit: kind !== "soundfont"})
            if (kind !== "kit") {current.bare?.push(name)}
            // A new part on a library sound gets a choice of others on the card, by code (2026-12-07, the producer: a new
            // track should come with its instrument choices), unless a choice for it is there already.
            const offered = kind === "soundfont" ? this.#soundChoice(current, name, String(input.sound ?? "")) : ""
            // Staged, it has no ref until it lands (2026-12-03, session 10f89262: a worker aimed its new kit's fades at a guessed
            // t5, which by then was another worker's new bass).
            const fitted = moved > 0 ? `\n${moved} note${moved > 1 ? "s" : ""} outside the project's key moved to the nearest note in it.` : ""
            // Made with no notes, it has no region either (2026-12-07, scenario card-working: the composer wrote its walking
            // bass with a script reading the new track's first region, which failed, and the bass came in empty).
            const empty = kind !== "kit" && shape(kind, input).notes === undefined
                ? `\nIt has no notes and no region yet: write them with write_part, track ${JSON.stringify(name)} (it writes from the bar the track lands on), never a script looking for its region.` : ""
            const read = typeof input.chords_read === "string" ? `\nThe chords it follows, bar by bar from bar 1: ${input.chords_read}.` : ""
            return `${read}${/^Staged/.test(result) ? `${result}${fitted}\nIt has no ref until it lands: for its volume, pan, mute or send, give its name ${JSON.stringify(name)} as the track, never a guessed tN.` : result}${empty}${offered}`
        }
        return [
            tool("samples", "Find drum and percussion samples in TakeDo's collections (~2,800 one-shots from 70 classic drum machines: TR-808, TR-909, LinnDrum, MPC60, SP-12, DMX, ...) by machine, role and words; all empty lists the machines. Whole kits played as one instrument (GeneralUser GS's General MIDI kits: standard, room, jazz, brush, acoustic and more, and the producer's kept kits) are in sounds with role drums: look there too before saying a kind of kit doesn't exist.", {
                machine: z.string().describe("Part of a machine's name (\"808\", \"LinnDrum\", \"MPC\"); \"\" for any"),
                role: z.string().describe("kick, snare, clap, rim, closed hat, open hat, crash, ride, low tom, mid tom, high tom, cowbell, percussion, shaker, tambourine, misc, effect; \"\" for any"),
                words: z.string().describe("Words in the sample's id, the producer's tags or its moods (\"BD0010\", \"dusty\"); \"\" for none"),
                style: z.enum(["", ...Genres] as [string, ...string[]]).describe(`The style the music is going for (${Genres.join(", ")}); samples good for it come first; "" for any`)},
                handler((_current, input) => {
                    const machine = String(input.machine ?? ""), role = String(input.role ?? ""), words = String(input.words ?? "")
                    const style = String(input.style ?? "") as Genre | ""
                    if (machine === "" && role === "" && words === "" && style === "") {
                        return samples.machines().map(entry => `${entry.machine} (${entry.count}): ${entry.roles.join(", ")}`).join("\n")
                    }
                    // The producer's drum samples first (2026-11-26): kept ones (with their tags), then unheard; rejected never.
                    const library = knowledge.library
                    const piece = role === "" ? null : pieceOf({role} as Sample)
                    const tagsOf = (sample: Sample) => [...library?.drumEntry(sample.id)?.tags ?? [], ...library?.drumStyles(sample).moods ?? []]
                    const terms = words.toLowerCase().split(/\s+/).filter(term => term !== "")
                    const byTag = terms.length === 0 ? [] : samples.search({machine, role}, Number.MAX_SAFE_INTEGER)
                        .filter(sample => terms.every(term => tagsOf(sample).join(" ").includes(term)))
                    const found = [...new Set([...samples.search({machine, role, words}, Number.MAX_SAFE_INTEGER), ...byTag])]
                        .flatMap(sample => {
                            const rank = library?.rankDrum(sample, piece, style === "" ? null : style) ?? 1
                            return rank === null ? [] : [{sample, rank}]
                        })
                        .sort((a, b) => a.rank - b.rank).slice(0, 60)
                    return found.length === 0 ? "Nothing matches (or the producer rejected all that do); leave a field empty or list the machines."
                        : found.map(({sample, rank}) => {
                            const entry = library?.drumEntry(sample.id), styled = library?.drumStyles(sample)
                            const good = styled === undefined || styled.styles.length === 0 ? "" : ` · ${styled.confirmed ? "for" : "guessed for"} ${styled.styles.join(", ")}`
                            const moods = styled === undefined || styled.moods.length === 0 ? "" : ` · ${styled.moods.join(", ")}`
                            const notFor = style !== "" && rank % 4 >= 2 ? ` · not for ${style}` : ""
                            return entry?.verdict === "kept"
                                ? `✓ ${sample.id} (${sample.role ?? "?"}, ${sample.duration.toFixed(2)} s): kept by the producer${good}${moods}${notFor}${entry.tags.length > 0 ? ` · their words: ${entry.tags.join(", ")}` : ""}${entry.note ? ` (${entry.note})` : ""}`
                                : `${sample.id} (${sample.role ?? "?"}, ${sample.duration.toFixed(2)} s)${good}${moods}${notFor}`
                        }).join("\n")
                }), {annotations: {readOnlyHint: true}}),
            tool("make_kit", "A new drum track: a kit (openDAW's Playfield) of samples you pick, one per role, optionally playing a groove from the start. The pads get role names, so knowledge drum patterns and evolve_notes find them. The old drums stay: park them (mute) when the new kit comes in.", {
                name: z.string().describe(TrackName),
                pads: z.array(z.object({role: z.string().describe("kick, snare, clap, rim, closed_hat, open_hat, ride, crash, tom_low, tom_mid, tom_high, shaker, perc"),
                    sample: z.string().describe("A sample id from samples (\"RolandTR808/bd/BD0010\")")})),
                pattern: z.string().describe("A knowledge drum pattern to play (\"pattern/trap-halftime\"); \"\" for hits or none"),
                hits: z.array(z.tuple([z.number(), z.string(), z.number()])).describe("Or the groove written out: [beat from 0, role, velocity 0..1], 16ths are 0.25 beats; [] for none"),
                beats: z.number().describe("How many beats the hits loop over (4: one bar of 4/4); 0 with a pattern"),
                drums: DrumsArg,
                volume_db: z.number().describe("The track's volume, dB; 0 for unity"),
                ...Placement},
                handler(make("kit"))),
            tool("make_sampler", "A new sampler track (openDAW's Nano): one sample played across the keys at pitch, e.g. an 808 bass from a long TR-808 kick (RolandTR808/bd/BD0010 or BD5010: 3 s, sounding G1, root_key 31, tune -35), optionally with notes.", {
                name: z.string().describe(TrackName),
                sample: z.string().describe("A sample id from samples"),
                root_key: z.number().int().describe("The MIDI note the sample sounds at as recorded (60 if unknown or unpitched)"),
                tune: z.number().describe("Fine tuning, cents, -1200..1200; 0 for none"),
                release: z.number().describe("Release after a note ends, seconds (0.001..8); 0 for the default 0.1 (an 808 bass: 0.2–0.5)"),
                notes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).describe("[beat from 0, MIDI pitch, length in beats, velocity 0..1]; [] for none or with chords"),
                chords: ChordsArg,
                melody: MelodyArg,
                bass_line: BassArg,
                loop_bars: z.number().int().describe("How many bars the notes loop over; 0 for 1 (with chords: the progression's length)"),
                volume_db: z.number().describe("The track's volume, dB; 0 for unity"),
                ...Placement},
                handler(make("sampler"))),
            ...(samples.sounds.length === 0 ? [] : [
                tool("sounds", "Find instrument sounds by words in their names and descriptions: sampled instruments (soundfont presets: GeneralUser GS's 287 General MIDI sounds, and openDAW's upright piano, guitars, harp, organ, xylophone, TB-303) and openDAW's factory synth presets (\"openDAW/...\": FM Rhodes, organs, pads, house and square basses, brass, plucks, on Tubular, Neon, Vaporisateur). Usually a better start for a genre's bass, keys, strings, brass, guitar or pad than a synth set by hand. With role drums: whole kits (acoustic, jazz, brush, room, electronic), each a drum track playing General MIDI drum notes.", {
                    words: z.string().describe("Words in the name, the producer's tags or the moods (\"electric piano\", \"warm\"); \"\" for any: role and style are usually enough"),
                    role: z.enum(["", ...SoundRoles] as [string, ...string[]]).describe("The part it's for (bass, keys, pad, lead, strings, guitar, brass, bells, drums or percussion: a whole kit, other); \"\" for any"),
                    style: z.enum(["", ...Genres] as [string, ...string[]]).describe(`The style the music is going for (${Genres.join(", ")}); those good for it come first; "" for any`)},
                    handler((_current, input) => {
                        const words = String(input.words ?? "").trim(), role = String(input.role ?? "") as SoundRole | ""
                        const style = String(input.style ?? "") as Genre | ""
                        const library = knowledge.library
                        if (words === "" && role === "" && style === "") {
                            return [...new Map(samples.sounds.map(sound => [sound.soundfont, samples.sounds.filter(other => other.soundfont === sound.soundfont).length])).entries()]
                                .map(([font, count]) => `${font}: ${count} sounds`).join("\n")
                        }
                        // The producer's library first (2026-11-26): sounds for the role and the style, kept before unheard,
                        // then ones not for the style; rejected never. Styles and moods are the producer's, else guessed.
                        const described = (sound: Sound) => {
                            const entry = library?.entry(sound.id), styled = library?.styles(sound)
                            return `${entry?.tags.join(" ") ?? ""} ${styled?.moods.join(" ") ?? ""}`.toLowerCase()
                        }
                        const terms = words.toLowerCase().split(/\s+/).filter(word => word !== "")
                        const candidates = words === "" ? samples.sounds
                            : [...samples.searchSounds(words, 400), ...samples.sounds.filter(sound => terms.every(word => described(sound).includes(word)))]
                        const ranked = [...new Set(candidates)].flatMap(sound => {
                            const rank = library === null ? 1 : library.rank(sound, role === "" ? null : role, style === "" ? null : style)
                            return rank === null || (role !== "" && rank >= 4) ? [] : [{sound, rank}]
                        }).sort((a, b) => a.rank - b.rank).slice(0, 40)
                        if (ranked.length === 0) {return "Nothing matches; try fewer or other words, or another role."}
                        const keptCount = ranked.filter(({rank}) => rank % 2 === 0).length
                        const forStyle = ranked.filter(({rank}) => rank % 4 < 2).length
                        return [keptCount === 0 && library !== null ? "None of these is in the producer's library yet (all unheard)." : "",
                            style !== "" && forStyle === 0 ? `Nothing here is marked or guessed for ${style}; say so in your reply rather than pass one off as ${style}.` : "",
                            ...ranked.map(({sound, rank}) => {
                                const entry = library?.entry(sound.id), styled = library?.styles(sound)
                                const own = sound.source === "preset" ? ` (${sound.device}${sound.about ? `: ${sound.about}` : ""})` : ""
                                const good = styled === undefined || styled.styles.length === 0 ? "" : ` · ${styled.confirmed ? "for" : "guessed for"} ${styled.styles.join(", ")}`
                                const moods = styled === undefined || styled.moods.length === 0 ? "" : ` · ${styled.moods.join(", ")}`
                                const notFor = style !== "" && rank % 4 >= 2 ? ` · not for ${style}` : ""
                                return entry?.verdict === "kept"
                                    ? `✓ ${sound.id}${own}: kept by the producer${good}${moods}${notFor}${entry.tags.length > 0 ? ` · their words: ${entry.tags.join(", ")}` : ""}${entry.note ? ` (${entry.note})` : ""}; their tuning goes on with it`
                                    : `${sound.id}${own}: unheard${good}${moods}${notFor}`
                            })].filter(line => line !== "").join("\n")
                    }), {annotations: {readOnlyHint: true}}),
                tool("make_instrument", "A new track playing a sound from sounds (a soundfont preset on openDAW's Soundfont device, or an openDAW factory preset on its synth), optionally with notes from the start. Set its sound once; its notes play as written (keep a bass in the bass register).", {
                    name: z.string().describe(TrackName),
                    sound: z.string().describe("A sound id from sounds (\"GeneralUser GS/Finger Bass\")"),
                    notes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).describe("[beat from 0, MIDI pitch, length in beats, velocity 0..1]; [] for none or with chords"),
                    chords: ChordsArg,
                    melody: MelodyArg,
                    bass_line: BassArg,
                    loop_bars: z.number().int().describe("How many bars the notes loop over; 0 for 1 (with chords: the progression's length)"),
                    volume_db: z.number().describe("The track's volume, dB; 0 for unity"),
                    ...Placement},
                    handler(make("soundfont"))),
                // 2026-12-07, session 8c4b23b9: "switch the drum kit for one more acoustic sounding" took the sound designer
                // 33 s and 18 turns (the groove written again by hand), the melody to a guitar 117 s and three jobs (no tool
                // kept a part's notes on a new sound; one copied them with a script of its own).
                tool("swap_instrument", "A part moved to another sound, its notes kept: one call. A new track playing the sound (from sounds) with the part's notes from the bar it lands on (in compose, all of them), moved by whole octaves if you give one, at the part's level and pan, with its sends; the old part parked on that bar (deleted in compose). alternatives: your other candidates (ids from sounds), offered with yours as a choice on your card, a pick switching the sound at once. Drums to drums (a General MIDI kit), pitches to pitches; a Playfield kit's pads need make_instrument and write_part.", {
                    track: z.string().describe("The part's track ref (t1)"),
                    sound: z.string().describe("The new sound's id from sounds (\"GeneralUser GS/Brush Kit\")"),
                    name: z.string().describe("The new track's name (what it plays and on what: \"Melody Guitar\"); \"\" for the sound's"),
                    octave: z.number().int().describe("Whole octaves to move the notes into the new sound's register; 0 for none"),
                    alternatives: z.array(z.string()).max(3).describe("Other good candidates' ids from sounds, for the producer to pick from; [] for none"),
                    at_bar: Placement.at_bar},
                    handler(async (current, input) => {
                        const snapshot = await current.context.snapshot()
                        if (snapshot === null) {return "Not done: no project is open."}
                        const old = snapshot.tracks.find(track => track.ref === String(input.track))
                        if (old === undefined) {return `Not done: no track ${String(input.track)}.`}
                        const sound = samples.sound(String(input.sound))
                        if (sound === null) {return `Not done: no sound ${String(input.sound)} (find them with sounds).`}
                        const asked = String(input.name ?? "").trim()
                        const name = asked !== "" && asked !== old.name ? asked : sound.preset === old.name ? `${sound.preset} 2` : sound.preset
                        const made = knowledge.swap({from: old.ref, sound: sound.id, name, octave: Number(input.octave) || 0}, snapshot)
                        if (typeof made === "string") {return `Not done: ${made}.`}
                        current.context.card({agent: this.agent, name: this.name, doing: `${old.name} → ${sound.preset}…`})
                        current.made?.push(name)
                        const result = await this.#replacing(current, old.ref, Number(input.at_bar) || 0, snapshot,
                            bar => this.#run(current, made.says, made.code, bar), name)
                        if (refused(result)) {
                            current.made = current.made?.filter(other => other !== name)
                            return result
                        }
                        const others = ((input.alternatives ?? []) as unknown[]).map(String).map(id => samples.sound(id)).filter(other => other !== null && other.id !== sound.id)
                        if (others.length === 0) {return result}
                        const options = [sound, ...others].map(other => other!.preset.slice(0, 24))
                        const offered = this.#offerChoice(current, {name: `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "part"}_sound`,
                            label: `${name}`.slice(0, 30), options, sounds: [sound, ...others].map(other => other!.id), track: name,
                            meaning: `The sound ${old.name}'s part plays on, on the track ${name}.`})
                        return `${result}\n${offered}`
                    })),
                ...(samples.effects.length === 0 ? [] : [tool("effect_preset", `Put one of openDAW's factory effect presets at the end of a track's effects (or the master's), already set: ${samples.effects.map(effect => `${effect.name} (${effect.device}${effect.about ? `, ${effect.about}` : ""})`).join("; ")}. Quicker and safer than setting an effect by hand; change its parameters after if the piece needs.`, {
                    track: z.string().describe("The track's ref (t2), or master"),
                    preset: z.string().describe("The preset's name (\"Large Plate\")"),
                    at_bar: Placement.at_bar},
                    handler(async (current, input) => {
                        const snapshot = await current.context.snapshot()
                        if (snapshot === null) {return "Not done: no project is open."}
                        const made = knowledge.effectPreset(input, snapshot)
                        if (typeof made === "string") {return `Not done: ${made}.`}
                        return this.#run(current, made.says, made.code, Number(input.at_bar) || 0)
                    }))])])
        ]
    }

    // A new part's choice of sounds (soundFit.ts newPartChoice), as a line for the tool's answer; "" when none.
    #soundChoice(current: Current, name: string, id: string): string {
        const library = this.#knowledge?.library ?? null, sound = this.#knowledge?.samples?.sound(id) ?? null
        if (library === null || sound === null || current.job === undefined || this.agent === "agent:utility") {return ""}
        if (current.context.controls().some(control => control.sounds?.track === name)) {return ""}
        // A choice of its sound the member offered already, before the part was made (with no track, a pick of it goes to
        // a model): this one, switched in code, takes its place (session 2026-12-07: "Bass sound" and "Sound: Walking Bass").
        current.context.controls().filter(control => control.owner === this.agent && control.widget === "choice" && control.sounds === undefined
            && control.meaning.includes(`= ${sound.id}`)).forEach(control => current.context.removeControl(this.agent, control.ref))
        const style = genresIn(`${current.task.piece ?? ""} ${current.task.message}`)[0] ?? null
        const choice = newPartChoice(name, sound, library, `c:${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "part"}_sound`, style)
        if (choice === null) {return ""}
        current.offered = true
        const said = current.context.offerControl(this.agent, {...choice, direction: current.direction.id})
        if (!said.startsWith(Offered)) {return ""}
        current.context.ledger.dial(choice.ref, current.direction.id)
        return `\nA choice of its sound is on your card already (${choice.options!.join(", ")}); a pick switches it in code. Don't offer another for it.`
    }

    // A choice put on the member's card (offer_choice; swap_instrument's alternatives). With sounds and the track they're
    // for, every one a soundfont preset, a pick switches the track in code (Control.sounds, Coordinator #switchSound).
    #offerChoice(current: Current, input: Record<string, unknown>): string {
        if (current.job === undefined || this.agent === "agent:utility") {return "Not offered: only a member's piece offers a choice."}
        const ref = `c:${String(input.name)}`
        // Only sounds that exist (2026-12-05: a "Long Pad" offered as openDAW/pad-long-neon, which isn't one, failed when picked).
        const options = (input.options as string[]).map(String), sounds = Array.isArray(input.sounds) ? (input.sounds as string[]).map(String) : null
        const library = this.#knowledge?.samples?.sounds ?? []
        if (sounds !== null) {
            if (sounds.length !== options.length) {return `Not offered: ${options.length} options but ${sounds.length} sounds; give one sound per option.`}
            const known = new Set(library.map(sound => sound.id))
            const unknown = sounds.filter(sound => sound !== "Vaporisateur" && !known.has(sound))
            if (unknown.length > 0) {return `Not offered: ${unknown.join(", ")} ${unknown.length > 1 ? "aren't sounds" : "isn't a sound"} in the library; use ids sounds gave you.`}
        }
        // A choice of the same part's sound is there already (made with the part, by code): not a second one.
        const twin = sounds === null ? undefined : current.context.controls().find(control => control.sounds !== undefined && sounds.includes(control.sounds.ids[0]!))
        if (twin !== undefined && twin.ref !== ref) {return `Not offered: "${twin.label}" (${twin.ref}) is on the card already, a choice of the ${twin.sounds!.track}'s sound that switches in code.`}
        const track = typeof input.track === "string" ? input.track.trim() : ""
        const switched = sounds !== null && track !== "" && sounds.every(id => library.some(sound => sound.id === id))
            ? {track, ids: sounds} : undefined
        current.offered = true
        const said = current.context.offerControl(this.agent, {ref, kind: "intent", widget: "choice", label: String(input.label), low: "", high: "", value: 0, options, direction: current.direction.id,
            ...(switched !== undefined ? {sounds: switched} : {}),
            meaning: `${String(input.meaning)}${sounds === null ? "" : ` Sounds: ${options.map((option, index) => `${option} = ${sounds[index]}`).join("; ")}.`}`})
        if (current.context.controls().some(control => control.ref === ref)) {current.context.ledger.dial(ref, current.direction.id)}
        return said
    }

    // The producer's own drums for a knowledge kit's styles, as the reason not to use the kit; null when they have none.
    #producersDrums(key: string, given: Genre[] | null = null): string | null {
        const knowledge = this.#knowledge, library = knowledge?.library ?? null
        if (knowledge === null || library === null || !key.startsWith("sound/kit-")) {return null}
        const entry = given === null ? knowledge.get([key])[0] : null
        if (given === null && (entry === undefined || entry === null || "missing" in entry)) {return null}
        const styles = given ?? genresOf((entry as { tags: string[] }).tags)
        if (styles.length === 0) {return null}
        const own = library.ownDrums(styles)
        if (own === null) {return null}
        const kits = own.kits.slice(0, 6).map(sound => {
            const words = library.entry(sound.id)?.tags ?? []
            return `${sound.id}${words.length > 0 ? ` (their words: ${words.join(", ")})` : ""}`
        })
        return [`Not done: the producer kept their own drums for ${styles.join(" and ")}, which come before a knowledge kit.`,
            kits.length > 0 ? `Their kits: ${kits.join("; ")}. One is a drum track with make_instrument (a whole kit), then write_part its drums, which play General MIDI drum notes; replaces parks the old drums.` : "",
            own.pieces.length > 0 ? `Their samples (samples with a role and the style lists them, ✓): ${own.pieces.join(", ")}; make_kit builds a kit of them, each pad tuned their way.` : "",
            `Use theirs. Call again only if the producer asked for this kit or none of theirs fits the piece, and say why in your reply.`]
            .filter(line => line !== "").join("\n")
    }

    // The project's key as the facts recorded it ("E minor"), or "".
    // A pitched part's notes written outright, moved into the project's key (the notebook's facts) unless the piece asks
    // for notes outside it (blues, jazz, chromatic). Drums (a kit's hits) aren't pitches.
    #inKey(current: Current, kind: "kit" | "sampler" | "soundfont", input: Record<string, unknown>): { input: Record<string, unknown>, moved: number } {
        const notes = input.notes
        if (kind === "kit" || !Array.isArray(notes) || notes.length === 0) {return {input, moved: 0}}
        const asked = `${current.task.piece ?? ""} ${current.task.message}`
        if (/chromatic|blues|jazz|bebop|outside the key|out of key|atonal|dissonan/i.test(asked)) {return {input, moved: 0}}
        let key: string | null = null
        try {
            const facts = JSON.parse(current.context.notebook?.get("facts")?.value ?? "null") as { key?: { tonic: string, mode: string } | null } | null
            key = facts?.key ? `${facts.key.tonic} ${facts.key.mode}` : null
        } catch {key = null}
        if (key === null || !notes.every(note => Array.isArray(note) && typeof note[1] === "number")) {return {input, moved: 0}}
        const fitted = intoKey(notes as Array<[unknown, number]>, key)
        return {input: {...input, notes: fitted.notes}, moved: fitted.moved}
    }

    #factsKey(context: WorkerContext): string {return context.notebook?.key() ?? ""}

    // A tool's chords or melody written into its notes (and loop), its drums into its hits (and beats), by code.
    async #withComposed(context: WorkerContext, input: Record<string, unknown>, beatsPerBar: number): Promise<Record<string, unknown> | string> {
        const bass = input.bass_line as { style?: string } | undefined
        if (bass?.style !== undefined && (BassStyles as string[]).includes(bass.style)) {
            const full = await context.snapshot("full")
            if (full === null) {return "no project is open"}
            const {chords, bars} = barChords(full, [String(input.track ?? "")])
            if (bars === 0) {return "no parts with notes to write a bass line under; give its notes or a melody"}
            const names = chords.map(chordName)
            context.card({agent: this.agent, name: this.name, doing: `${bass.style.replace("_", " ")} bass by code over ${bars} bars`})
            // The song's own bars from bar 1, so it sits under each chord wherever it lands (kb writeNotes, song).
            const key = parseKey(this.#factsKey(context))
            const scale = key === null ? null : new Set((key.mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map(step => (key.tonic + step) % 12))
            return {...input, notes: bassLine(chords, bass.style as BassStyle, beatsPerBar, scale), loop_bars: bars, bars, song: true,
                chords_read: names.join(" ")}
        }
        const chords = input.chords as ChordSpec | undefined
        if (chords !== undefined && chords.progression.trim() !== "") {
            const written = chordHits({...chords, key: this.#factsKey(context) || undefined}, beatsPerBar)
            if (typeof written === "string") {return written}
            context.card({agent: this.agent, name: this.name, doing: `chords by code: ${chords.progression}`})
            return {...input, notes: written.hits, loop_bars: Number(input.loop_bars) || written.beats / beatsPerBar}
        }
        const melody = input.melody as MelodySpec | undefined
        if (melody !== undefined && melody.pattern.trim() !== "") {
            const written = melodyHits({...melody, key: this.#factsKey(context) || undefined}, beatsPerBar)
            if (typeof written === "string") {return written}
            context.card({agent: this.agent, name: this.name, doing: `notes by code: ${melody.pattern}`})
            return {...input, notes: written.hits, loop_bars: written.beats / beatsPerBar}
        }
        const drums = input.drums as MiniSpec | undefined
        if (drums !== undefined && drums.pattern.trim() !== "") {
            const written = drumHits(drums, beatsPerBar)
            if (typeof written === "string") {return written}
            context.card({agent: this.agent, name: this.name, doing: `drums by code: ${drums.pattern}`})
            return {...input, pattern: "", hits: written.hits, beats: written.beats}
        }
        return input
    }

    // A part onto an existing track (knowledge.part, kb.pattern), its chords written by code.
    async #writePart(current: Current, given: Record<string, unknown>): Promise<string> {
        const full = await current.context.snapshot("full")
        if (full === null) {return "Not done: no project is open."}
        // A track this job made, by its name until it lands (2026-12-07, session 85fb1dc5: a lofi kit made with
        // make_instrument, its groove refused by write_part, "no track Lofi Drums 808", went in with no notes and took a
        // second job): written against a stand-in for it, on the bar it lands on or later. A soundfont's kit plays General
        // MIDI drum notes, what a stand-in with no pads maps to; a kit of samples has pads only make_kit knows.
        const named = String(given.track ?? ""), staged = current.madeAt?.get(named)
        const standIn = staged !== undefined && !full.tracks.some(track => track.ref === named || track.name === named)
        if (standIn && staged.kit) {return `Not done: ${named} is a kit of samples still landing; give its pattern or hits in make_kit itself.`}
        const snapshot: Snapshot = !standIn ? full : {...full, tracks: [...full.tracks, {ref: named, name: named, kind: "notes", instrument: "",
            device: null, midiEffects: [], effects: [], mix: {volume: 0, pan: 0, mute: false, solo: false}, bars: null, lanes: [], regions: []}]}
        if (standIn) {given = {...given, at_bar: Math.max(Number(given.at_bar) || 0, staged.bar)}}
        const beatsPerBar = snapshot.timeline.signature[0]
        const input = await this.#withComposed(current.context, given, beatsPerBar)
        if (typeof input === "string") {return `Not done: ${input}.`}
        let notes = (input.notes ?? []) as unknown[]
        if (Array.isArray(input.hits)) {        // drums: each role on the track's pad for it
            const hits = input.hits as Array<[number, string, number]>
            const track = snapshot.tracks.find(candidate => candidate.ref === input.track || candidate.name === input.track)
            if (track === undefined) {return `Not done: no track ${String(input.track)}.`}
            const mapped = drumMap(new Set(hits.map(([, role]) => role)), track)
            if (typeof mapped === "string") {return `Not done: ${mapped}.`}
            notes = hits.map(([beat, role, velocity]) => [beat, mapped.notes[role], 0.25, velocity])
            input.loop_bars = Number(input.beats) / beatsPerBar
        }
        const made = this.#knowledge!.part({track: input.track, notes: {notes, loop_bars: Number(input.loop_bars) || 1,
            from_bar: input.song === true ? 1 : Number(input.from_bar) || 0, bars: Number(input.bars) || 0, ...(input.song === true ? {song: true} : {})}}, snapshot)
        if (typeof made === "string") {return `Not done: ${made}.`}
        const result = await this.#run(current, made.says, made.code, Number(input.at_bar) || 0)
        return typeof input.chords_read === "string" ? `${result}\nThe chords it follows, bar by bar from bar 1: ${input.chords_read}.` : result
    }

    // A part's notes changed in stages by code (generate.ts): the model names the target and the pacing, not the notes of
    // every stage. Each stage is a script rewriting the region in place (kb.replaceNotes), staged on its bar like the
    // worker's own.
    async #evolve(current: Current, input: Record<string, unknown>): Promise<string> {
        const {context} = current
        const knowledge = this.#knowledge!
        const full = await context.snapshot("full")
        if (full === null) {return "Not done: no project is open."}
        const ref = String(input.region)
        const track = full.tracks.find(candidate => candidate.regions.some(region => region.ref === ref))
        const region = track?.regions.find(candidate => candidate.ref === ref)
        if (track === undefined || region === undefined || region.kind !== "notes") {
            const refs = full.tracks.flatMap(candidate => candidate.regions.filter(r => r.kind === "notes").map(r => `${r.ref} (${candidate.name})`))
            return `Not done: ${ref} isn't a notes region; these are: ${refs.join(", ")}.`
        }
        const beatsPerBar = full.timeline.signature[0]
        const at = (pos: string): number => hitOf([pos, 0, 0, 0], beatsPerBar)[0]
        const loopBeats = region.loop !== null ? region.loop * beatsPerBar : at(region.to) - at(region.from)
        const from = (region.notes ?? []).map(note => hitOf(note, beatsPerBar))
        const toNotes = (input.to_notes ?? []) as Note[]
        let to = toNotes.map(note => targetHitOf(note, beatsPerBar)).filter(([beat]) => beat >= 0 && beat < loopBeats)
        const says: string[] = []
        const patternKey = String(input.to_pattern ?? "")
        if (patternKey !== "") {
            const key = String(input.key ?? "") || this.#factsKey(context)
            const pattern = knowledge.patternHits(patternKey, track, key === "" ? {} : {key}, beatsPerBar)
            if (typeof pattern === "string") {return `Not done: ${pattern}.`}
            to = tile(pattern.hits, pattern.beats, loopBeats)
            says.push(...pattern.says)
        }
        const chords = input.to_chords as ChordSpec | undefined
        if (chords !== undefined && chords.progression.trim() !== "") {
            const written = chordHits({...chords, key: chords.key || this.#factsKey(context) || undefined}, beatsPerBar)
            if (typeof written === "string") {return `Not done: ${written}.`}
            to = tile(written.hits, written.beats, loopBeats)
            says.push(`chords ${chords.progression}`)
            context.card({agent: this.agent, name: this.name, doing: `chords by code: ${chords.progression}`})
        }
        const melody = input.to_melody as MelodySpec | undefined
        if (melody !== undefined && melody.pattern.trim() !== "") {
            const written = melodyHits({...melody, key: this.#factsKey(context) || undefined,
                range: rangeOf(from.map(([, pitch]) => pitch))}, beatsPerBar)     // the part keeps to where it plays
            if (typeof written === "string") {return `Not done: ${written}.`}
            to = tile(written.hits, written.beats, loopBeats)
            says.push(`notes ${melody.pattern}`)
            context.card({agent: this.agent, name: this.name, doing: `notes by code: ${melody.pattern}`})
        }
        const drums = input.to_drums as MiniSpec | undefined
        if (drums !== undefined && drums.pattern.trim() !== "") {
            const written = drumHits(drums, beatsPerBar)
            if (typeof written === "string") {return `Not done: ${written}.`}
            const mapped = drumMap(new Set(written.hits.map(([, role]) => role)), track)
            if (typeof mapped === "string") {return `Not done: ${mapped}.`}
            to = tile(written.hits.map(([beat, role, velocity]) => [beat, mapped.notes[role], 0.25, velocity]), written.beats, loopBeats)
            says.push(`drums ${drums.pattern}`, ...mapped.says)
            context.card({agent: this.agent, name: this.name, doing: `drums by code: ${drums.pattern}`})
        }
        const tweak = String(input.tweak ?? "none")
        // A pitched part at half time is all of it at half the speed, its loop twice as long, in one stage (2026-12-07,
        // session 85fb1dc5: "half time the main melody" was written as a second region over the vibraphone's own,
        // refused as overlapping; the tweak kept the loop's length and dropped its second half). Drums keep the feel.
        if (tweak === "halftime" && !isDrums(track)) {
            const code = knowledge.script("replaceNotes", {region: ref, ...halfTimeWhole(from, loopBeats)})
            if (code === null) {return "Not done: the knowledge base's page helpers (scripts/kb.js) are missing."}
            context.card({agent: this.agent, name: this.name, doing: `${region.name || ref} at half time by code`})
            return this.#run(current, `${region.name || ref} at half time: every note at half the speed, the loop ${loopBeats * 2 / beatsPerBar} bars`,
                code, Number(input.at_bar) || 0)
        }
        if (tweak !== "none" && tweak in Tweaks) {
            const varied = vary(tweak as Tweak, {hits: from, beats: loopBeats, beatsPerBar, ...rolesOf(track)}, Number(input.amount) || 0)
            if (typeof varied === "string") {return `Not done: ${varied}.`}
            to = varied
            says.push(`${tweak} (${Number(input.amount) || 0})`)
            context.card({agent: this.agent, name: this.name, doing: `${tweak.replace("_", " ")} by code`})
        }
        if (to.length === 0) {return "Not done: give the target, as to_pattern, to_notes, to_chords, to_melody or to_drums, or a tweak."}
        const count = Math.max(1, Math.min(16, Math.round(Number(input.stages) || 1)))
        const every = Math.max(1, Math.round(Number(input.every_bars) || 1))
        const atBar = Number(input.at_bar) || 0
        const start = atBar > 0 ? atBar : 1
        const stages = morphNotes(from, to, count)
        context.card({agent: this.agent, name: this.name, doing: `evolving ${region.name || ref} in ${count} stages`})
        const results: string[] = []
        for (const [index, notes] of stages.entries()) {
            const code = knowledge.script("replaceNotes", {region: ref, notes})
            if (code === null) {return "Not done: the knowledge base's page helpers (scripts/kb.js) are missing."}
            const bar = atBar <= 0 && index === 0 ? 0 : start + index * every
            const result = await this.#run(current, `${region.name || ref}: stage ${index + 1} of ${count} (${notes.length} notes)`, code, bar)
            results.push(`${index + 1}. ${bar === 0 ? "now" : `bar ${bar}`}: ${result}`)
            if (!/^(Staged|Scheduled|Under way|Applied)/.test(result)) {break}
        }
        return `${ref}: ${from.length} notes to ${to.length}, ${count} stages, every ${every} bar${every === 1 ? "" : "s"}.${says.length > 0 ? ` ${says.join("; ")}.` : ""}\n${results.join("\n")}`
    }

    // An entry's edits, each through the same path as the utility's own (fixed operation or script), timed from one bar.
    // A new part that takes over from a track: the part and the old track's park (the mute operation, so a loop-off take
    // keeps it as automation) both staged for one bar of the direction, so they go out from one anchor and land on one bar
    // line. While playing, never at once: an edit at once lands mid-bar, and a park staged for the next bar left both
    // parts playing for a bar (2026-11-25, the trap scenario: each worker said so in its report).
    // name: the new part's, which takes over the old one's sends (2026-12-06, session 3a24bb8b: the vibes, then a muted
    // trumpet, then an alto sax, each new track came in dry, and the Team Lead sent the mix engineer after each one; one
    // of those found the old track gone and its send level with it).
    async #replacing(current: Current, replaces: string, atBar: number, snapshot: Snapshot, write: (bar: number) => Promise<string>,
                     name?: string): Promise<string> {
        if (replaces === "") {return write(atBar)}
        const old = snapshot.tracks.find(track => track.ref === replaces)
        if (old === undefined) {return `Not done: no track ${replaces} to replace.`}
        const sends = async (bar: number): Promise<string> => {
            const owner = this.#owners.get("send")
            const kept = (old.sends ?? []).filter(send => send.gain > -60)
            if (owner === undefined || name === undefined || name === "" || kept.length === 0) {return ""}
            const done: string[] = []
            for (const send of kept) {
                done.push(await this.#operate(current, owner, "send", {track: name, bus: send.bus, to_db: send.gain, over_beats: 1, at_bar: bar}))
            }
            return `\n${old.name}'s sends carried over: ${done.join("; ")}`
        }
        // In compose, the old part is deleted once the new one is in (the producer, 2026-12-03: "in compose mode it should
        // be able to delete elements"; session 04ff53b7 left two parked chord tracks they then asked to have deleted).
        if (snapshot.playback.mode === "compose") {
            const written = await write(0)
            if (refused(written)) {return written}
            return `${written}${await sends(0)}\n${await this.#run(current, `${old.name} deleted (replaced)`,
                `api.deleteAudioUnit(ref(${JSON.stringify(replaces)}).box); return ${JSON.stringify(`${old.name} deleted`)}`, 0)}`
        }
        const owner = this.#owners.get("mute")
        if (owner === undefined) {return "Not done: no member offers mute."}
        const bar = atBar > 0 || !snapshot.playback.playing ? atBar : 1
        const written = await write(bar)
        if (refused(written)) {return written}
        return `${written}${await sends(bar)}\n${await this.#operate(current, owner, "mute", {track: replaces, muted: true, at_bar: bar})}`
    }

    async #applyKnowledge(current: Current, key: string, args: Record<string, unknown>, atBar: number): Promise<string> {
        const {context} = current
        const snapshot = await context.snapshot()
        if (snapshot === null) {return "Not applied: no project is open."}
        // A chain on a part this job made, by its name until it lands (2026-12-06, session c5df7dc9: a new shoegaze guitar's
        // chorus took a second job each time, "the track has no ref until it lands"): planned against a stand-in for it.
        const madeTrack = typeof args.track === "string" && (current.made ?? []).includes(args.track)
            && !snapshot.tracks.some(track => track.ref === args.track)
        const planFor: Snapshot = !madeTrack ? snapshot : {...snapshot, tracks: [...snapshot.tracks, {ref: String(args.track), name: String(args.track),
            kind: "notes", instrument: "", device: null, midiEffects: [], effects: [], mix: {volume: 0, pan: 0, mute: false, solo: false},
            bars: null, lanes: [], regions: []}]}
        let planned = this.#knowledge!.expand(key, args, planFor)
        // A chord pattern without a key: the project's, estimated from its notes (analysis.ts), and said so.
        let estimated = ""
        if (typeof planned === "string" && /needs key|needs the project's key|chord pattern needs/.test(planned) && args.key === undefined) {
            // The recorded facts first (Coordinator, keepFacts): estimating from the notes now would count the agents' own.
            const recorded = context.notebook?.key() ?? null
            if (recorded !== null) {
                planned = this.#knowledge!.expand(key, {...args, key: recorded}, snapshot)
                estimated = ` Key: ${recorded}, from the project's facts.`
            }
        }
        if (typeof planned === "string" && /needs key|needs the project's key|chord pattern needs/.test(planned) && args.key === undefined) {
            const full = await context.snapshot("full")
            const found = full === null ? null : analyse(full).key
            if (found !== null) {
                planned = this.#knowledge!.expand(key, {...args, key: `${found.tonic} ${found.mode}`}, snapshot)
                estimated = ` Key: ${found.tonic} ${found.mode}, estimated from the notes (confidence ${found.confidence.toFixed(2)}, runner-up ${found.runnerUp}); pass key to choose another.`
            }
        }
        if (typeof planned === "string") {return `Not applied: ${planned}.`}
        current.applied = planned.map(step => step.says)
        current.appliedBars = Math.max(1, ...planned.map(step => step.at + 1))
        context.card({agent: this.agent, name: this.name, doing: `applying ${key}`})
        // Bars of playing from the message when anchored (a job's, a direction's), else the timeline's.
        const start = atBar > 0 ? atBar : current.anchor !== null ? 1 : snapshot.playback.bar + 1
        const bars = planned.map(step => atBar <= 0 && step.at === 0 ? 0 : start + step.at)
        const results: string[] = []
        for (const [index, step] of planned.entries()) {
            const bar = bars[index]
            if (step.kind === "op") {
                const owner = this.#owners.get(step.name)
                results.push(owner === undefined ? `${step.says}: no member offers ${step.name}`
                    : await this.#operate(current, owner, step.name, {...step.input, at_bar: bar}))
            } else {
                results.push(await this.#run(current, step.says, step.code, bar))
            }
        }
        return `${key}: ${planned.length} edit${planned.length === 1 ? "" : "s"}.${estimated}\n${results.map((result, index) => `${index + 1}. ${planned[index].says}: ${result}`).join("\n")}`
    }

    // Starts an edit that may land bars from now without waiting for it, so the next one is planned from about the same
    // playhead and the edits keep their spacing. Resolves with the edit's result if it ends at once, else as soon as it's
    // scheduled or under way; a later failure goes to work.late, for the model's next tool result or the producer.
    // settle: wait for the edit's end instead (compose, where every edit lands at once: the worker hears a refusal as its
    // result, not after it has reported; 2026-12-03, session bd682b90).
    #start(work: Work, edit: (onStatus: (status: Status) => void) => Promise<string>, settle = false): Promise<string> {
        // told: the model was answered "scheduled" (the first status wins the race), so a failure after it is late, even one
        // in the same moment (2026-11-26: a script scheduled and failed at once; the worker heard only "scheduled" and
        // reported the swap done).
        let told = false, failed = false
        let started: (text: string) => void = () => {}
        const early = new Promise<string>(resolve => {started = resolve})
        const finished = edit(status => {
            // A cancelled step isn't a failure: it was taken back on purpose.
            if (status.state === "failed" || (status.state === "dropped" && status.reason !== "cancelled")) {failed = true}
            if (!told && status.state === "scheduled") {told = true; started(`Scheduled, lands at ${status.landsAt ?? "the bar you chose"}; you'll hear back only if it fails. Go on.`)}
            if (!told && status.state === "running") {told = true; started("Under way; you'll hear back only if it fails. Go on.")}
        }).then(text => {
            if (failed && told) {work.late.push(text)}
            return text
        })
        work.pending.push(finished)
        return settle ? finished : Promise.race([early, finished])
    }

    // The track a sound entry makes, by the name it will have: the name given, else the entry's own default, else its
    // voice's or sound's last word ("Tubular_Classics/Flute": Flute). Undefined for an entry that makes no track.
    #madeName(key: string, args: Record<string, unknown>): string | undefined {
        if (!key.startsWith("sound/")) {return undefined}
        if (typeof args.name === "string" && args.name !== "") {return args.name}
        const [entry] = this.#knowledge?.get([key]) ?? []
        const input = (entry as { apply?: { steps?: Array<{ input?: Record<string, unknown> }> } } | undefined)?.apply?.steps?.[0]?.input ?? {}
        if (typeof input.default_name === "string") {return input.default_name}
        const named = [input.voice, input.sound, input.preset_name].find((value): value is string => typeof value === "string")
        return named?.split("/").pop()
    }

    // An effect aimed at an instrument the job made (by its name until it lands, then its ref): it isn't bare any more.
    #characterGiven(current: Current, track: unknown, snapshot: Snapshot): void {
        if (current.bare === undefined || typeof track !== "string") {return}
        const name = snapshot.tracks.find(entry => entry.ref === track)?.name ?? track
        current.bare = current.bare.filter(made => made !== name)
    }

    // A track ref a job didn't see when it started and didn't make: another worker's new part, or one that doesn't exist yet
    // (a part staged in this plan has no ref until it lands; its name stands for it).
    #guessedTrack(current: Current, input: Record<string, unknown>, snapshot: Snapshot): string | null {
        const track = typeof input.track === "string" ? input.track : null
        if (current.refs === undefined || track === null || !/^t\d+$/.test(track) || current.refs.has(track)) {return null}
        const now = snapshot.tracks.find(entry => entry.ref === track)
        if (now !== undefined && (current.made ?? []).includes(now.name)) {return null}
        const mine = (current.made ?? []).map(name => JSON.stringify(name)).join(", ")
        return `${track} ${now === undefined ? "isn't in the project" : `is ${JSON.stringify(now.name)}, another part`}. ` +
            (mine === "" ? "Use a ref from the project." : `A part you made is named by its name until it lands: ${mine}.`)
    }

    // A fixed operation, borrowed: a lookup answers at once; anything else becomes the owner's step on a fresh
    // snapshot, run as the utility's.
    // A timed one is staged on the board (#stage) unless it's being sent (sending: the board's step, #commit).
    async #operate(current: Current, owner: LlmMember, name: string, input: Record<string, unknown>, sending?: BoardStep): Promise<string> {
        const found = owner.lookup(name, input)
        if (found !== null) {return found}
        const {context, task, work} = current
        const snapshot = await context.snapshot()
        if (snapshot === null) {return "Not done: no project is open."}
        if (name === "add_effect") {this.#characterGiven(current, input.track, snapshot)}
        const guessed = sending === undefined ? this.#guessedTrack(current, input, snapshot) : null
        if (guessed !== null) {return `Not done: ${guessed}`}
        const step = owner.step(name, input, snapshot)
        if (typeof step === "string") {return `Not done: ${step}.`}
        // Compose: nothing waits for a bar, so nothing is staged; the edit goes out now and its result is the answer.
        const composing = context.mode === "compose"
        if (composing) {step.when = {at: "asap"}}
        if (sending === undefined && step.when.at === "bar") {return this.#stage(current, step.when.bar, step.says, {op: name, input})}
        step.board = sending?.id
        step.activity = {direction: current.direction.id, ...(current.job !== undefined ? {job: current.job} : {})}
        context.card({agent: this.agent, name: this.name, doing: step.says})
        step.when = anchored(step.when, current.anchor)
        return this.#start(work, onStatus => performStep(context, this.agent, step, task.piece ?? task.message, onStatus)
            .then(result => {
                work.done.push(result)
                return result
            }), composing)
    }

    // A timed edit, kept on the board until the turn ends (ARCHITECTURE.md, "The team's structure").
    #stage(current: Current, bar: number, says: string, action: Action): string {
        const {board} = current.context
        // 2026-12-04, session bbb6b0ee: a pad's top cut staged for "bar 67", the song's bar then, landed 67 bars of
        // playing later and undid the fix the producer had approved meanwhile.
        if (bar > 32) {return `Not staged: at_bar ${bar} is ${bar} bars of playing away. at_bar counts bars from the producer's message (1: the next bar line, 0: now), never the song's bar numbers; a change for now is 0 or 1.`}
        const staged = board.stage(current.direction.id, this.agent, bar, says, action, current.job)
        if (!staged.ok) {return `Not staged: ${staged.reason}.`}
        return `Staged for bar ${bar} (${board.count(current.direction.id, bar)} on that bar in this plan); it goes out with the rest when you reply.`
    }

    // The turn is over: its direction's staged steps go out together, in bar order, from the message's anchor moved
    // past the playhead (board.ts, commitAnchor), so none is late and they land in their bars' order. Failures are
    // said and told to the model with the next message (#finish).
    async #commit(current: Current): Promise<void> {
        const {context} = current
        const steps = context.board.take(current.direction.id, current.job)
        if (steps.length === 0) {return}
        const now = await context.snapshot()
        if (now === null) {
            current.work.late.push(`the plan's ${steps.length} timed edits: not sent, no project is open`)
            return
        }
        if (current.anchor !== null) {
            current.anchor = context.board.anchor(current.direction.id, current.anchor, now, Math.min(...steps.map(step => step.bar)))
        }
        for (const step of steps) {
            if (context.board.step(step.id)?.state !== "sent") {continue}   // cancelled meanwhile
            const bar = step.bar
            const {action} = step
            const owner = "op" in action ? this.#owners.get(action.op) : undefined
            const result = "op" in action
                ? owner === undefined ? `no member offers ${action.op}` : await this.#operate(current, owner, action.op, {...action.input, at_bar: bar}, step)
                : await this.#run(current, action.description, action.script, bar, step)
            if (refused(result) || /^no member|Another script/.test(result)) {current.work.late.push(`${step.says}: ${result}`)}
        }
    }

    #notebook(context: WorkerContext, name: string, input: Record<string, unknown>): string {
        const notebook = context.notebook
        if (notebook === null) {return "No project is open, so there's no notebook."}
        const key = String(input.key)
        if (name === "remember") {
            notebook.set(key, String(input.kind) as Kind, String(input.summary), String(input.value))
            return `Kept as "${key}".`
        }
        if (name === "recall") {
            const entry = notebook.get(key)
            if (entry === null) {return `No entry "${key}".`}
            return entry.value.length > MaxRecall ? `${entry.value.slice(0, MaxRecall)}\n… (cut at ${MaxRecall} characters)` : entry.value
        }
        return notebook.delete(key) ? `Forgot "${key}".` : `No entry "${key}".`
    }

    async #look(context: WorkerContext, code: string): Promise<string> {
        context.card({agent: this.agent, name: this.name, doing: "looking…"})
        const {ok, value} = await context.look(this.agent, code)
        return ok ? value : `Error: ${value}`
    }

    async #run(current: Current, description: string, code: string, bar: number, sending?: BoardStep): Promise<string> {
        const {context, work} = current
        const composing = context.mode === "compose"
        if (composing) {bar = 0}
        if (sending === undefined && bar > 0) {return this.#stage(current, bar, description, {script: code, description})}
        context.card({agent: this.agent, name: this.name, doing: description})
        const claimed = context.claim(this.agent, ["project.script"], description)
        if (!claimed.ok) {return "Another script is running; try again in a moment."}
        const when: When = anchored(bar > 0 ? {at: "bar", bar} : {at: "asap"}, current.anchor)
        const fresh = await context.snapshot()
        return this.#start(work, async onStatus => {
            try {
                let landsAt = ""
                const status = await context.request(this.agent, {op: "script", code, description}, when,
                    fresh?.at.seq ?? 0, description, update => {
                        landsAt = update.landsAt ?? landsAt
                        onStatus(update)
                    }, sending?.id, {direction: current.direction.id, ...(current.job !== undefined ? {job: current.job} : {})})
                if (status.state === "applied") {
                    work.done.push(`${description}${landsAt ? ` (from ${landsAt})` : ""}`)
                    const corrected = status.result?.corrected ?? []
                    return `Applied${landsAt ? ` at ${landsAt}` : ""}: ${status.result?.updates ?? 0} changes. Returned: ${status.result?.value ?? "undefined"}${corrected.length > 0 ? `. Corrected, outside openDAW's ranges (look up a field's range before writing it): ${corrected.join("; ")}` : ""}`
                }
                if (status.state === "dropped" && status.reason === "cancelled") {return `${description}: cancelled before it landed.`}
                if (status.state === "dropped") {return `${description}: undone, it changed a control the producer is holding. Leave that control alone.`}
                return `${description}: failed (${status.reason}): ${status.detail ?? ""}. Nothing was changed.`
            } finally {
                context.release(this.agent, ["project.script"])
            }
        }, composing)
    }

    // A worker's piece: a fresh session, the captain's direction and anchor, so its timed steps join the plan's other
    // pieces on one timeline. Resolves with its report to the captain; its staged steps go out when it's done
    // (Coordinator.assign, send), each piece's as soon as it's planned (2026-11-23).
    async job(context: WorkerContext, job: { id: string, piece: string, task: Piece, message: string, direction: Direction, anchor: Anchor | null },
              snapshot: Snapshot): Promise<string> {
        context.card({agent: this.agent, name: this.name, doing: `${job.id}: ${job.piece}`})
        const session = this.#session = this.#open(context, snapshot, job.task.kind)
        const work: Work = {done: [], pending: [], late: []}
        const current: Current = {context, task: {message: job.message, piece: job.piece}, work, calls: 0,
            direction: job.direction, anchor: job.anchor, job: job.id, refs: new Set(snapshot.tracks.map(track => track.ref)), made: [], bare: [],
            ...(job.task.choice === true ? {choice: true} : {}), before: context.snapshot("full"), tracks: job.task.tracks}
        this.#current = current
        this.#handSeen = 0
        session.inbox.push(JSON.stringify({
            ...(this.#member !== null ? {who_you_are: memberBrief(this.#member)} : {}),
            your_task: job.task,
            // A control's move, worded for the Team Lead ("moved your control"), sent workers looking for what the dial was
            // wired to; finding nothing, the 2026-12-03 session's sound designer staged nothing (its piece was plain).
            ...(job.direction.control ? {producer_moved_a_dial: `${job.message.replace("moved your control", "moved the control")} ` +
                "The Team Lead turned that move into your_task: do your_task. What you stage is what the move does (there's no wiring of the dial to look for); tell the producer what changed, not how the dial works."}
                : {producer_message: job.message}),
            ...(modeBrief(snapshot) !== undefined ? {mode: modeBrief(snapshot)} : {}),
            ...this.#hand(context, "producer_changed"),
            project: {...focus(projectFor(snapshot, true), job.task.tracks), regions: snapshot.tracks.map(track => ({track: track.ref,
                regions: track.regions.map(({ref, name, from, to, loop}) => ({ref, name, from, to, loop}))}))},
            notebook: context.notebook?.list() ?? [],
            ...this.#knowledgeFor(job.task, job.message),
            ...this.#producersSounds(job.task, job.message),
            ...this.#producersRules(job.task, job.message),
            devices: this.#devices,
            ...(EffectKinds.includes(job.task.kind) ? Object.assign({}, ...this.#team.map(member => member.context(snapshot))) : {})
        }))
        try {
            const summary = await this.#reply(context, session)
            const report = current.said ?? asChatLine(summary)
            context.card({agent: this.agent, name: this.name, doing: `${job.id} planned`})
            if (work.late.length > 0) {context.jobLate(job.id, work.late.map(line => line.replace(/\.+$/, "")).join("; "))}
            return report || (work.done.length > 0 ? `${work.done.join("; ")}.` : "Changed nothing.")
        } catch (error) {
            context.board.drop(job.direction.id)
            throw error
        } finally {
            this.#current = null
            this.close()
        }
    }

    // Sends a direction's staged steps, all its workers' (Coordinator, when its last job is done): any worker can, since
    // steps are data. Failures go to the captain (Coordinator.jobLate) once everything has landed.
    // job: send only that job's steps (each worker's part goes out when it's planned, 2026-11-23).
    // Returns when they're sent: settled, once each has landed or failed; late, the failures so far (a caller that reports
    // them takes them out, so they aren't reported again).
    async send(context: WorkerContext, direction: Direction, anchor: Anchor | null, job?: string): Promise<{ settled: Promise<unknown>, late: string[] }> {
        const work: Work = {done: [], pending: [], late: []}
        await this.#commit({context, task: {message: direction.text, piece: null}, work, calls: 0, direction, anchor,
            ...(job !== undefined ? {job} : {})})
        const settled = Promise.all(work.pending).then(() => {
            context.card({agent: this.agent, name: this.name, doing: "idle"})
            if (work.late.length > 0) {context.jobLate(null, work.late.splice(0).map(line => line.replace(/\.+$/, "")).join("; "), direction)}
        })
        return {settled, late: work.late}
    }


}
