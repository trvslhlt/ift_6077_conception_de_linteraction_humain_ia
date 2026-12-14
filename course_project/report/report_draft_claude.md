# TakeDo: Continuous Music Composition and Performance via AI Control of Editable Artifacts

Claude's first full draft (2026-12-14), written from `report_draft.md`, `report_notes.md`, `final_report/references.md`
and the professor's feedback on the proposal (`proposal_feedback.md`). Citations are bib keys in
`final_report/references.bib`, written `[key]`. **[TODO]** marks something only the author can supply or check.
Figures are placeholders.

---

## Abstract

Digital audio workstations (DAWs) give musicians precise control over every note, sound and setting, but they accept
only technical operations, while musicians think in terms of intent: the chorus should lift, the bass should sit under
the kick. Generative AI closes this gap by rendering finished audio, which takes the work out of the musician's
hands; AI assistants that edit a DAW project do so one request at a time, between listens. We present **TakeDo**, a
prototype in which a producer gives *directions* in plain language while the music plays, and AI agents turn each one
into edits on the producer's own project, landing on the next bar without stopping playback. TakeDo turns each
direction into an object the producer can see and act on: a card that shows the work as it lands, can be kept or
taken back even halfway, and carries controls built for that direction, such as a dial that blends the song toward
drum and bass. Direction is handled at three speeds (code, a fast decision model, then language-model agents), so
that most changes are heard within a bar or two and several can be in flight at once. Drawing on the theory of direct
manipulation, we argue at two levels: that for a temporal medium, uninterrupted playback is itself the continuous
representation of the object of interest, which turn-based AI assistants break; and that language can serve as a way
to *create* objects of direct manipulation rather than to replace them. We discuss what this means for the gulfs of execution and evaluation when the user works through
agents rather than on the project directly.

## 1 Introduction

A self-producing musician plays back a draft and hears that the chorus does not lift. The fix has no single control.
It is spread across note velocities, the parts that play, the balance between tracks, the sounds, and the tempo. The
musician has to work out which parameters to change, on which tracks, and by how much. A DAW offers every one of
those operations, but only as operations: the gap between "make the chorus lift" and the edits that achieve it is
the user's to cross. In the terms of Hutchins, Hollan and Norman, the *semantic distance* between the musician's
intentions and the DAW's language is large [hutchins1985direct].

That distance falls differently on different people. Newcomers face all of it: they must learn the DAW's concepts,
its devices and their parameters, and some music theory and mixing practice, before an idea can become a sound.
Experienced producers have automated much of the crossing, so the DAW feels direct to them; but, as Hutchins et al.
note, "automatization does not reduce the semantic distance that must be spanned; the gulfs between a user's
intentions and the interface must still be bridged by the user" [hutchins1985direct, p. 327]. Experts pay in time
(building macros, programming automation, navigating plugins with unstandardised interfaces) and in reach: an idea
that spans many tracks cannot be performed live with two hands.

Musicians already have a way of working across this gap: they talk. In a studio, a producer listens and gives notes
("push the vocal into the chorus", "play the hats looser"), and engineers and session players turn them into moves
on the console and the instruments, often while the track plays. Studio talk about sound is a practised,
professional vocabulary [**TODO** check and cite Porcello 2004, "Speaking of Sound"], and the words producers use for
sound ("warm", "bright") map consistently enough to settings that they have been crowdsourced into effect presets
[cartwright2013socialeq; stables2014safe; seetharaman2016audealize].

Current AI tools take up this way of working only in part. Text-to-music generators accept expressive descriptions,
but answer with new audio, a closed artifact the musician can regenerate but not shape [copet2023musicgen;
hammad2025vibe]. AI assistants that edit a DAW project from language now exist, in research [elkins2025dawzy] and in
products (Section 2.4), but each request is a turn: the user asks, the assistant edits, the user listens again.

**TakeDo** keeps the producer in the music. The producer gives *directions* (we use this word rather than "notes",
which in music means something else) in text while the track plays. AI agents turn each direction into edits on the
producer's own project in openDAW, an open-source web DAW [michelle2026opendaw]: tracks, notes, instruments,
effects, automation and tempo. Changes land on the next bar, several directions can be in flight at once, and the
interface never blocks while work is under way. The name plays on "take two": in a studio a *take* is one recorded
performance, and every take in TakeDo can be redone; *do* is the direction the producer gives.

Our main concern in this report is not the agent machinery but the interaction it makes possible, and how it
relates to direct manipulation. A fair objection to a language interface over a DAW is that the DAW's continuous
representation of the music is direct manipulation "by virtue of using a DAW" (the professor's feedback on our
proposal), not by anything the language layer adds. We take the objection seriously, and answer it at two levels.

*The approach: continuity of playback.* Sound exists only in time. A DAW's timeline and meters show *about* the
music; the music itself is perceived only while it plays. For audio, then, the continuous representation of the
object of interest that direct manipulation requires [shneiderman1983direct] is the playback itself, and every
interaction that stops the music to make a request, wait and listen again breaks it. Turn-based AI assistants break
it on every request. An approach in which directions are carried out *while the music plays* keeps the object of
interest continuously present, and brings work through an AI closer to direct manipulation's ideal rather than
further from it.

*The implementation: directions as objects.* TakeDo also makes *the directions themselves* objects of interest:
each direction becomes a card that shows its work, can be kept or reverted, and carries controls built for it.
Language becomes a way to create direct-manipulation instruments [beaudouinlafon2000instrumental] rather than an
alternative to them.

**Contributions.**
1. **TakeDo**, a working system in which AI agents edit the user's own, editable DAW project during playback, with
   several directions in flight and a non-blocking interface (an artifact contribution). We found no product or
   paper that combines editing the user's existing project with acting live (Section 2.4). We argue that this
   continuity is itself a direct-manipulation property for a temporal medium: the playing music is the continuous
   representation of the object of interest.
2. **Directions as objects:** each direction is reified as a card with its own state, reversibility and generated
   controls, so that language creates objects of direct manipulation (a design principle).
3. **Three-speed handling of direction** (code, then a fast decision model, then agents), which keeps most changes
   within the musical time of a bar or two and makes continuous interaction practical.
4. An **analysis of the gulfs of execution and evaluation** when a user works through concurrent agents, including
   where direct manipulation theory stops giving guidance.

## 2 Related Work

### 2.1 Language combined with direct manipulation

The tension between delegating to agents and manipulating objects directly is old. Shneiderman argued for
interfaces where users "feel in control" and "the system is predictable"; Maes replied that agents "are not an
alternative for direct manipulation" and that "users still need to be able to bypass the agent"
[shneiderman1997direct]. Recent systems combine the two. DirectGPT applies Shneiderman's principles
[shneiderman1983direct] to an LLM interface, with a continuous representation of generated objects, manipulable
outputs and undo; participants were 50% faster than with a chat baseline [masson2024directgpt]. Stylette turns a
styling goal in language into changes to many CSS properties [kim2022stylette]. Closest to TakeDo's controls,
DynaVis "synthesizes a persistent widget" after each language edit to a chart, which participants preferred over
language alone [vaithilingam2024dynavis]; Malleable Prompting reifies the preferences in a prompt as sliders and
toggles [zhang2026widgets]; Spatula generates in-situ attribute controls for motion graphics, a time-based medium
[li2026spatula]; and AI-Instruments reify prompts as reusable instruments [riche2025aiinstruments], following
Beaudouin-Lafon's notion of an instrument as "the reification of one or more commands"
[beaudouinlafon2000instrumental]. The closest design is AniMate's *narrative motion blocks*, "clip-like components
located on a timeline that let animators specify animated behaviors with a combination of textual and manual input"
[bourgault2025motionblocks]. An animator names an action ("roll"), and the system generates sliders for it; a path
drawn by hand creates a block too, much as a demonstration does in TakeDo. The authors suggest that "identifying one or
multiple dimensions that can be represented and controlled manually to constrain the LLM's outcome" could help bring
language into other domains; their evaluation, with three professional animators, found the generated parameters
"effective for focusing on one action at a time". TakeDo shares the move from language to a control bound to a
time-based object, but in a medium that keeps playing: the blocks are authored while the animation is stopped, while
TakeDo's directions are created, steered and taken back during playback, several at once.

### 2.2 Steering while the work unfolds

Several systems argue against turn-taking with generative AI. TaleBrush notes that "existing systems often leverage
simple turn-taking between the writer and the AI" and lets writers steer a story with a sketched curve
[chung2022talebrush]; PromptPaint allows "changing of prompts during generation" [chung2023promptpaint]; Script2Screen
lets writers "immediately hear" changes to a performance [wang2026script2screen]. Sensecape and VISAR argue against
the linear chat as the only view of the interaction [suh2023sensecape; zhang2023visar]. In music, live coding has long
changed the code of a running performance without stopping the sound [**TODO** check: Collins et al. 2003], and LLM
agents now edit Strudel live-coding patterns alongside a performer, each "through distinct cursors", with concurrent
human and agent edits kept consistent; its authors observe that "visible machine participation shifts the performer
from direct creation toward curation" [hollowell2026swarm]. It is the closest prior work on agents editing during a
performance, but its object is code, not a DAW project. Adaptive game music changes at bar boundaries in response to events
without stopping (LucasArts' iMUSE, 1991) **[TODO: check]**. The Fairy Cursor attaches an AI assistant to the
user's cursor for "lightweight, continuous, in-the-flow help", noting that "chat-based agents are powerful for
explicit requests, but pull users out of their workflow"; its study found "clear communication of the assistant's
state and intent" critical [cao2026fairycursor]. TakeDo is in-the-flow in time rather than in space: directions are
given and carried out while the music plays, and each direction's card communicates its state.

### 2.3 Music: semantic audio, generation and real-time control

Semantic audio research maps descriptive words to effect settings [cartwright2013socialeq; stables2014safe;
seetharaman2016audealize], and language models can now predict effect parameters from text [doh2025llm;
chu2025text2fx]; each makes one kind of adjustment, outside playback. Automatic mixing sets levels across tracks
without direction [deman2017ten]. Text-to-music models generate audio from prompts [copet2023musicgen]; interfaces
for them help creators explore prompts and outputs [yakura2023iteratta; hammad2025vibe], and steering tools give
novices more ownership of generated music [louie2020novice]. Loop Copilot uses an LLM to conduct an ensemble of
music models across dialogue turns, but edits generated audio, not a project [zhang2023loopcopilot]. On the
performance side, the Radio Baton and Conductor Program let performers shape a stored score's tempo and dynamics as
it plays [mathews1991radio], through fixed mappings [hunt2003mapping]; a gesture's sound must follow within about
10 ms [wessel2001intimate], far faster than any language model, which is why TakeDo's controls run in code once
built.

### 2.4 AI in production tools

Most of the industry's AI effort renders finished audio (full-song generators such as Suno and Udio; stem
separation) or analyses a stopped project and proposes settings (mastering and mixing assistants). Assistants that
operate a DAW from language arrived in 2025–2026: DAWZY turns text and voice into reversible ReaScript edits in REAPER
[elkins2025dawzy]; Logic Pro 13 and FL Studio added chat assistants that create tracks and change levels and
plugin parameters; monody and Chorus edit notes, devices and automation with per-request undo or review; and
Model Context Protocol servers let general agents drive Ableton Live or REAPER. All are framed as operating the
studio between listens: none documents edits that land during playback. Real-time systems exist, but generate their
own audio stream (Google's Lyria RealTime) or edit code (the live-coding agents above). **[TODO: footnote URLs; these
are from vendor pages and press, checked 2026-12-11.]**

## 3 TakeDo

### 3.1 A session

*Figure 1 (double column): the TakeDo panel beside openDAW during playback: the chat, direction cards with their
controls, the team members' cards, and the activity column. [TODO screenshot]*

The producer opens a project in openDAW, here an arrangement of a Bach piece with a walking bass that is present
but switched off, and opens the TakeDo panel beside it. The panel asks whether this is a *Compose* session (anything
may change, at once) or a *Perform* session (changes glide in, nothing is lost); we describe Perform, which is where
TakeDo differs most from other tools. The music starts and keeps playing for the rest of the session.

**Orientation.** The team first analyses the project to orient its work, and offers starter controls on its cards:
the composer's tempo, a switch for each parked part, an EQ from the sound designer. The producer's first action is
not a request but a click: the bass switch brings the walking bass in at once.

**A musical direction.** The producer types **"half-time main melody"**. From the next bar the melody plays at half
speed, same notes. The direction is musical, not technical, and no model was needed to carry it out.

**A style, carried over.** **"Evolve into dnb"**: the reply and the first change arrive in about a tenth of a second,
and over four bars the drums give way to an 808/909 kit, a 303 bass and a Rhodes come in one at a time, and the tempo
climbs from 136 to about 170. The song changes style without losing what made it this song: the melody and harmony
carry over into the new arrangement. A card for the direction appears with a **DnB dial**.

**Partial application.** Moving the dial to the middle blends the song before with the drum-and-bass version, at
once: a large change can be applied in part, and the amount is set by hand, not by rephrasing.

**A direction from a non-expert.** **"Add a warm background"** names a feeling, not an instrument. Pads come in,
fading from the next bar, and other pad sounds are offered on the composer's card. **"Lower the background"** then
refers to what was just added.

**Reversal at two levels.** **"Now go to jazz"**: jazz parts begin to come in, and the producer changes their mind
and presses ✗ on the jazz card while it is still landing. Within a couple of bars the song glides back to the
drum-and-bass version: the jazz parts fade out and are parked, the earlier parts come back as they were, the jazz
controls disappear, and the level never dips. Later, **"return to the original"** reverses an earlier direction by
language, bringing the melody back to full speed: reversal works through the card and through words.

**A technical direction, in context.** **"Add a bit crusher on master"** is a production direction in technical
terms; it lands at once with a panel of its controls (crunch, bits, mix). **"And a delay"** adds a delay after it,
the team understanding from the conversation where and what.

**Show, don't tell.** The producer rides the crunch by hand for a few bars, then types **"play the crunch like I
did"**. The team takes the hand movement as a demonstration of a kind of motion and continues in that style, not as
a replay. A phrase played on a MIDI keyboard could serve the same way, as a sketch for the composer to elaborate.

Throughout, the producer never stops the music, never waits for one direction before giving the next, and can
still use openDAW directly. Two things not shown here complete the picture: the producer's corrections update the
team's knowledge during the session (Section 3.5), and the whole performance, the producer's hand moves and the
agents' edits alike, is recorded as ordinary project data (notes, devices and automation) that can be edited by
hand afterwards, or exported.

### 3.2 Directions as objects

*Figure 2 (single column, zoomed): a direction card: title in the producer's words, colour, the team's reply, its
controls, ✓ and ✗. [TODO screenshot]*

The professor's feedback on our proposal put the key question for this section: if direct manipulation requires a
continuous representation of the object of interest, and the DAW already represents the music, what is the object
of interest that TakeDo adds? Our answer is the producer's own directions, and the agents' work on them.

Each direction becomes a **card**. The card shows the direction in the producer's words, in its own colour **[TODO: check
whether the colour also marks its edits in the activity column]**; the team's reply; whether its work is still landing (a dashed border while it is);
and the controls built for it. Two buttons settle it: ✓ keeps the work and clears the card's controls; ✗ takes the
work back, even halfway through, and in Perform mode does so by gliding, never by cutting to silence. Cards are
independent: ✗ on one leaves the others' work in place.

A direction can also bring **controls**, built by the agents for that direction: a *dial* between two ends named in
the producer's words ("original" to "drum and bass"), a *switch* (a part in or out, half-time or not), a *choice*
among a few named options (sounds, sections), or a *button* for a one-shot (a fill, a drop). Once a direction's work
has landed, its dial moves between two recorded states of the project, so moving it is handled by code: values glide
and parts cross-fade as the hand moves, with no model involved. The producer can also ask for a control over specific
parameters ("give me a knob for the reverb"), several bound together as a macro.

Seen through Shneiderman's principles [shneiderman1983direct], the card applies direct manipulation to the
direction rather than to the track:
- *Continuous representation of the object of interest:* the card is visible as long as the direction matters,
  with its state (landing or landed) and its controls.
- *"Physical actions … or labeled button presses instead of complex syntax":* once created, a direction is refined
  by moving a dial, flipping a switch or pressing ✗, not by rephrasing.
- *"Rapid, incremental, reversible operations whose impact on the object of interest is immediately visible":* the dial blends continuously;
  ✗ reverses a direction at any point; changes are heard within a bar.

In Beaudouin-Lafon's terms, each control is an instrument that reifies a direction [beaudouinlafon2000instrumental].
The language input is the means of *creating* the instrument; the instrument is then used directly.

### 3.3 Not turn-based: many directions in flight, and an interface that never blocks

Directions do not wait for each other. A direction's work is split among agents that run in parallel; an edit for a
later bar is scheduled and lands on its own; and the producer can type the next direction, ride a dial or press ✗
while earlier work is still landing. The only times the chat is locked are before the session's mode is chosen and
while the connection to the agents is down. One part is still sequential: the agent that plans directions (shown as
the Team Lead) plans them one at a time, so a long plan can delay the start of the next one, though not its
playback.

This is what we mean by *continuous*: the producer's experience of the music is never interrupted to wait for the
system, and the producer's intent can be revised while it is being carried out.

### 3.4 Three speeds

*Figure 3 (single column): the three speeds: code (immediate), a fast decision model (next bar), language-model
agents (a phrase or more). [TODO: reuse three_speeds.png from the proposal]*

Continuity depends on speed, and language models are slow. TakeDo handles each direction on the fastest path that
can serve it:
1. **Code.** Directions that match a known operation (half-time, a style change from a stored template, a dial move
   between two recorded states, a sound switch) are carried out by code. The first edit of a style change lands in
   about 0.1 s; a bass line written by code from the song's chords takes 15.8 s, against 75 s when a model wrote it
   note by note.
2. **A fast decision model.** Routine mix and effect directions are classified by Jev, a model that returns typed
   judgments rather than text [typesafe2026systemone], and carried out without a language-model turn.
3. **Language-model agents.** Everything else goes to Claude Haiku agents that write and run scripts against
   openDAW's API, in seconds to tens of seconds.

The order matters for the interaction, not only for cost. Hutchins et al. note that "a repetitive operation is
probably best done via a script" [hutchins1985direct, p. 335]; TakeDo turns the agents' slow, general work into fast,
specific code wherever it can, so that the producer can stay in the flow of the music.

### 3.5 Learning from corrections

Style templates (21 styles, each with its parts, sounds, grooves, effects and mix), a library of reviewed sounds and a
set of rules learned from the producer's corrections ("distortion stays light across the song", from "less
distortion") let code carry out what used to need a model. They also change the producer's role: rather than
composing, the producer reviews what the system proposes and corrects it, and each correction is kept. In our use,
this turned generation into judgment: the producer's time went into critiquing and refining what was offered, and
that judgment then made later generation cheap. **[TODO: keep or cut for length; evidenced only on one song so far.]**

### 3.6 Implementation

The page is a modified build of openDAW, whose project state is observable and scriptable from the page. A Node
backend runs the agents (Claude Haiku through the Claude Agent SDK), the Jev routing and the knowledge base, and talks
to the page over a WebSocket. Every agent edit passes through a change bus that schedules it on a bar, records which
direction it belongs to (so ✗ can revert exactly that work), and gives the producer's own hand priority over agent
writes to the same control.

## 4 Discussion: the gulfs, through agents

**The gulf of execution.** Hutchins et al. define the gulf of execution as bridged "by making the commands and
mechanisms of the system match the thoughts and goals of the user" [hutchins1985direct, p. 318]. A direction in plain
language narrows the *semantic* distance (the producer states the intent, not the parameters) and the *articulatory*
distance (directions take the form producers already use with engineers and players). Hutchins et al.'s own musical
example shows why this matters: a piano is more direct than a violin for producing a note, but "when the task is
playing a musical piece well rather than simply producing notes, the directness of the interfaces can change"
[hutchins1985direct, pp. 328–329]. A DAW's faders are direct for setting one value and indirect for "make the chorus
lift". Language alone, however, is a poor instrument for degree ("a bit more", "not that much") [zhang2026widgets],
and for perceptual qualities that are hard to name [chung2023promptpaint; shi2025brickify]. Generated controls take
over where language is weak: the direction names *what*, the dial sets *how much*. The gulf of envisioning
[subramonyam2024envisioning], knowing what to ask for, remains: TakeDo offers starter controls from its analysis of
the project, but gives the producer little sense of what else it can do (Section 5).

**The gulf of evaluation.** Directness also requires that output "present a good conceptual model of the system that
is readily perceived, interpreted, and evaluated" [hutchins1985direct, p. 318]. In a medium that plays, the music
itself is the main feedback, and it is only available while the music plays. This is why continuity matters to the
theory and not only to convenience: a turn-based assistant opens the gulf of evaluation on every request, because the
producer must stop, wait, and listen again to judge the result, comparing it with a version they now only remember.
Norman names this cost directly: "if the change in system state does not occur immediately following the execution
of the action sequence, the resulting delay can severely impede the process of evaluation, for the user may no
longer remember the details of the intentions or the action sequence" [norman1986cognitive, p. 41 **(check page)**]. In TakeDo the
producer hears a change on the next bar, against the music they were just hearing. TakeDo adds the card's state and the
team's short reply. But working through concurrent agents creates an evaluation problem the theory only partly anticipates. Norman
already noted that "real activity does not progress as a simple sequence of stages", and that a person monitoring
"a complex, ongoing operation" works reactively, from what they observe [norman1986cognitive, pp. 41–42 **(check pages)**]. A producer
directing agents during playback is in that position, with a difference: the changes they are evaluating were not
made by their own hand, several are landing at once, and the outcome is heard as one mix. To evaluate, the producer
must first work out *which* direction made the sound they just heard: a problem of attribution that the gulf of
evaluation, framed around one user's own action, does not name. Cards that each own their changes help; they do not
solve it.

**Direct engagement and the intermediary.** Hutchins et al. describe direct engagement as "a feeling of involvement
directly with a world of objects rather than of communication with an intermediary" [hutchins1985direct, p. 332].
An agent team *is* an intermediary, and TakeDo does not pretend otherwise: the chat is communication. What it adds is
that the intermediary's work becomes an object (the card), and the intermediary hands back instruments (the controls),
so that after a direction is given, the producer's engagement with it can again be direct. The DAW underneath remains
untouched and fully usable, in line with Maes's requirement that users can "bypass the agent"
[shneiderman1997direct].

**Mixed initiative and the cost of a wrong guess.** Horvitz's principles for mixed-initiative interfaces ask
agents to infer "ideal action in light of costs, benefits, and uncertainties", to provide "efficient means by which
users can directly invoke or terminate the automated services", and to minimise "the cost of poor guesses, including
appropriate timing out and natural gestures for rejecting attempts at service" [horvitz1999principles, pp. 159–160].
TakeDo follows the last two closely: ✗ is a one-gesture termination that also undoes, and changes are timed to the
bar. It departs from another. Horvitz recommends "doing less" under uncertainty, to "minimize the need for costly
undoing or backtracking"; TakeDo instead acts at once on its best interpretation, because in TakeDo undoing is not
costly: ✗ glides the music back within a couple of bars, without stopping it. Reversibility changes the trade Horvitz
describes, and asking first would break the music's flow. Shneiderman made the matching point for the user's side:
"easy reversibility reduces user anxiety about making mistakes" [shneiderman1983direct, p. 58 **(check page)**]; here
it also lowers the stakes of the agents' mistakes.

**Demonstration.** When the producer rides a control by hand and asks for "more like that", the hand movement is a
demonstration in Myers's sense [myers1992demonstrational]: TakeDo infers a kind of motion and produces something
similar, not a replay. Myers's warnings apply: "any system that guesses will sometimes be wrong", and the user must
see what was inferred so they can correct it [cypher1993watch]; in TakeDo, the reply on the card and the sound itself
are that feedback.

**Beyond what we can already do.** Hutchins et al. warn that an interface that only "allows us to do things we can
already do and to think in ways we already think" misses "the most exciting potential of new technology"
[hutchins1985direct, p. 336]. Each single edit TakeDo makes could be made by hand. What a person cannot do by hand is
make many coordinated edits across a song while it plays, or decide which edits would realise an intent they can
describe but not operate. TakeDo extends both who can produce and what an experienced producer can do live.

### 4.1 Directions as a common currency for interaction

The interaction we have described has a property that reaches beyond this prototype. A direction, once created, is an
object with its own state (landing, landed, kept, reverted), its own controls, and its own share of the project's
changes. Nothing about that object depends on how it was created or where it is shown. Text is one way to create a
direction; in TakeDo, a click on a switch and a demonstration by hand already are others. This makes the direction a
kind of common currency between many possible ways of interacting with the same music:
- **Other inputs.** Speech, for producers whose hands are busy or who cannot use a mouse; a phrase played on a MIDI
  keyboard, as a demonstration for the composer to elaborate; images added to and removed from a mood board, each
  addition a direction about the music's character.
- **Other surfaces.** The same directions and their controls could be shown on a phone beside the instrument, on a
  performer's foot controller, or to an audience: a crowd listening to a stream could each hold a few of the controls
  and steer one composition together.
- **Other timelines.** A play's script could be given ahead of time as a sequence of directions, each cued by the
  action on stage, so that the music follows the actors' pacing rather than a fixed recording.

We do not claim these as contributions: none is built, and each raises its own questions (whose direction wins when
several people hold controls; how an audience sees what its moves did). We raise them because they follow from
treating directions as objects. Reifying a command as an instrument [beaudouinlafon2000instrumental] makes it a thing that can be
placed, and a thing that can be placed can be operated from more than one place. Direct manipulation theory asks
for a continuous representation of the object of interest; when the object of interest is the user's intent, that
representation can be shared, moved and multiplied.

## 5 Limitations

- **Continuity holds only for familiar directions.** The fast paths are fast because templates and code were
  written ahead of time. A direction outside them goes to the agents and takes 30 s or more, and the interaction falls
  back toward turn-taking.
- **Evaluation with concurrent directions** (Section 4) is only partly supported: the producer can tell what was
  asked, not always which change made which sound. The agents also cannot hear the result: a dial that changes
  nothing, or a part that fails silently, has been our most frequent defect.
- **No sense of the agents' work in place.** Cards and the activity column show what is happening, but not *where* in
  the song: there is nothing like the agents' cursors in the timeline that the professor suggested, or the Fairy
  Cursor's in-place presence [cao2026fairycursor].
- **Discovery.** Little in the interface shows what TakeDo can do, beyond the starter controls.
- **The metaphor's mismatch.** A real session team pushes back and suggests ideas; TakeDo's agents comply. The
  metaphor invites human expectations that the agents do not meet, a known barrier for non-experts
  [zamfirescupereira2023johnny].
- **One DAW.** TakeDo depends on openDAW's scriptable project; it is not a layer over any DAW.
- **One user.** All evidence so far comes from a single producer who is also the designer.

## 6 Future Work

### 6.1 Planned evaluation

**Study 1: directing during playback.** A within-subjects study comparing TakeDo with two baselines on the same
projects: (a) openDAW alone, and (b) TakeDo with playback stopped and one direction at a time (a turn-based,
DAWZY-like condition).
- **Participants:** about 24, in three groups: producers who are not musicians, musicians who are not producers,
  and musician-producers, recruited from university music and media programs; DAW experience recorded, since
  language may cost experts effort [kim2022stylette].
- **Tasks:** realise target changes given as reference audio and as descriptions ("make the chorus lift",
  "evolve this loop toward house over 16 bars"), plus one open task on the participant's own idea.
- **Independent variables:** condition; participant group.
- **Dependent variables:** task success judged by blind listeners against the target [chu2025text2fx]; time; number
  and length of directions [masson2024directgpt]; use of controls and ✗; sense of control and agency
  [zhang2024vrcopilot]; perceived ownership [louie2020novice]; whether participants rephrase after a failure
  [zamfirescupereira2023johnny].
- **Hypotheses:** TakeDo reaches targets faster than both baselines for non-producers; for experienced producers,
  it matches or beats openDAW alone on multi-track changes during playback and costs time on single-parameter edits.

**Study 2: technical benchmark.** For a fixed set of directions, the latency on each path, the share of directions
served by code and the decision model, and how often a dial or switch has no audible effect.

### 6.2 Other directions

- **The agents' work in place:** marking where each direction's edits land on the timeline, and letting the producer
  drag or block them there, as the professor suggested, in the
  manner of the Fairy Cursor [cao2026fairycursor] or the live-coding agents' visible cursors [hollowell2026swarm].
- **Agents that listen:** analysing the rendered audio to check that a change had the intended effect.
- **The inputs and surfaces of Section 4.1,** starting with speech, which the original proposal planned.
- **Richer knowledge:** linking the producer's vocabulary to facts about styles and instruments, so that taste
  captured on one song carries over to others.

## 7 Conclusion

TakeDo lets a producer direct changes to their own project in plain language while the music plays, and turns each
direction into an object they can see, steer with controls built for it, keep, or take back. The prototype shows
that agents can edit an existing, editable project live, with several directions in flight, and that handling
direction at three speeds makes this continuous rather than turn-based. We argued that this extends direct
manipulation rather than abandoning it: language narrows the gulf of execution by creating instruments, which the
producer then uses directly. Its open problems, evaluating overlapping changes and seeing where agents work, are
problems of the gulf of evaluation, which become central once the user works through agents. The approach is not
specific to music: any tool with a scriptable project could let people direct it by intent while keeping every
change theirs to edit.

---

## Notes for the author (not part of the report)

- **Length:** roughly 5,500 words before figures, likely over 8 pages in two columns with three figures. Cut first:
  3.5 (learning from corrections), 2.4 (products, to a paragraph), the mixed-initiative and demonstration
  paragraphs in Section 4.
- **The platform idea** is Section 4.1, framed as an interaction (a reified direction, a "common currency" between
  inputs and surfaces) rather than as a technical platform, and explicitly not claimed as a contribution, since the
  feedback says the technical side isn't the course's focus.
- **Interview decisions (2026-12-14):** core claim at two levels (continuity of playback for the approach; directions
  as objects for this implementation); platform as a Discussion subsection; direct manipulation deep, others brief;
  3.5 kept short; the name explained; 3-condition study; Perform walkthrough following the author's case list;
  markdown until settled, then LaTeX.
- **Numbers to check before submitting:** 0.1 s, 15.8 s vs 75 s, ~5 s for the sound switch, 136 → ~170 BPM, 21
  styles, 30 s+ for agents. They come from `report_notes.md` and the demo script.
- **Add to the bib:** Porcello 2004, Collins et al. 2003 (the Fairy Cursor and the NIME 2026 paper are in).
