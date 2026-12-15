# TakeDo: Continuous Audio Composition and Performance via AI Control of Editable Artifacts

Claude's draft, version 2 (2026-12-14), revised against the full assignment and its grading criteria. Citations are bib keys in `final_report/references.bib`, written `[key]`. **[TODO]** marks something only the author can supply or check. Figures are placeholders. Notes for the author are at the end.

**Terms used throughout (keep them fixed):** *producer* (the person using TakeDo); *direction* (a request in words); *card* (the chat item for one direction); *control* (a slider, knob, switch, choice or button); *agents* (the AI programs that carry out directions); *project* (the producer's openDAW song).

---

## Abstract

Audio software gives precise control over many production operations, but only through technical actions. Creators, however, think in terms of goals: "make it warmer," "let it build." AI solutions have been proposed to fill this gap but introduce gaps of their own. AI audio generators that accept natural language goals return closed audio artifacts a creator cannot edit. AI assistants that edit projects work on one request at a time with playback stopped. We present TakeDo, a system for audio composition and performance. In TakeDo, a producer gives directions via a chat UI. AI agents turn each direction into edits to the producer's project, and dynamic UI controls,  while audio plays. Each direction becomes a card in the chat indicating the planned, in progress, and completed changes. Those changes can be accepted, rejected, or modified. TakeDo provides controls made in response to directions, such as a slider that blends the project between two genres. We ground the design in direct manipulation. For sound, the audio playing is the continuous view of the object of interest, so playback should not stop. And a direction in words can create objects to manipulate by hand, instead of replacing them. We discuss what this means for the gulfs of execution and evaluation when the producer works through agents.

## 1 Introduction

**Audio software asks its users to translate their goals into many small technical steps.** A producer listens to a draft and hears that the chorus does not lift. No single change fixes this. The fix is spread over loudness, which parts play, balance between tracks, sound design, and tempo. A digital audio workstation (DAW) offers controls for each of these operations, but does not tell a producer which should be used, when, or how. Hutchins, Hollan and Norman call this gap between what a person wants and what the interface's language can say *semantic distance* [hutchins1985direct].

**This distance costs beginners and experts in different ways.** Beginners face all of it. They must learn the DAW, its instruments and effects, and often some music theory before an idea can become a sound. Experts have learned to cross the gap quickly, so the DAW feels direct to them. But practice "does not reduce the semantic distance". The user still has to bridge it [hutchins1985direct, p. 327]. Experts pay in time: building macros, drawing automation, learning each plugin's layout. Experts also meet a limit that beginners do not yet see: their own hands and attention. An idea that spans many controls cannot be played live by one person. TakeDo addresses both the beginner's lack of knowledge and the expert's limited reach.

**In studios, people cross this gap by talking.** A producer listens and gives directions ("push the vocal into the chorus", "play the hats looser"). Engineers and session players turn them into moves on the console and the instruments, often while the track plays. Translating this talk is a core skill that engineers are trained in. When a guitarist says her sound is too "thin", the engineer must turn the word into equalizer moves that make it sound "full" [porcello2004speaking, p. 739]. Many such words are codified: "boxy" refers "quite specifically" to too much sound around 250–500 Hz [porcello2004speaking, p. 747]. They are shared enough to be mapped to effect settings [cartwright2013socialeq; stables2014safe].

**Current AI tools support this way of working only in part.** AI audio generators take a description and return a finished recording [copet2023musicgen]. The user can ask again, but cannot shape the result [hammad2025vibe]. Newer assistants edit the user's own project from a typed request [elkins2025dawzy]. Each request is a blocking turn with a fixed sequence: ask, wait, play, judge.

**TakeDo lets a producer give directions while the audio plays.** The producer types a direction. AI agents turn it into edits to the producer's own project in openDAW, an open-source DAW that runs in the browser [michelle2026opendaw]. The edits can change tracks, notes, instruments, effects, automation and tempo. Crucially, TakeDo does not remove or otherwise limit the DAW's capabilities so the producer can work by hand at any time. Every agent edit is an ordinary project manipulation which the producer can audit. Edits land during playback. Several directions can be in progress at once without blocking user interaction. The name plays on "take two" and "take deux". In a studio a *take* is one recorded performance, and any take in TakeDo can be redone. *Do*, the imperative, is the direction.

**We ground TakeDo in direct manipulation, at two levels.** First, the object of interest is not a picture of the sound but the sound itself. We experience sound in time, so it is only present while it plays. For sound the *continuous representation of the object of interest* [shneiderman1983direct] is the audio playing. Any assistant that stops playback for each request breaks it. But hearing the sound is only half of direct manipulation. Acting on it is the other half. A typed direction is a command, not an action. Second, TakeDo makes each direction an object the producer can see and act on: a card with its own controls, whose changes can be accepted, rejected or modified. Words create objects, and hands work with them. In Beaudouin-Lafon's terms, each control is an *instrument* for a direction [beaudouinlafon2000instrumental]. The first level narrows the gulf of evaluation; the second, the gulf of execution.

**This paper makes three contributions:**
1. TakeDo, a working system in which AI agents edit the producer's own project while it plays, with several directions in progress at once. Three speeds of handling (plain code, then a fast decision model, then agents) let most changes be heard within a bar or two. TakeDo restricts nothing the DAW can do, and every edit the agents make stays editable.
2. Directions as objects: each direction becomes a card that shows its changes and lets the producer accept, reject or modify them.
3. An analysis of the gulfs of execution and evaluation when a person works through several agents at once.

## 2 Related Work

*Table 1 (single column): how TakeDo compares to the closest work.*

| | Edits the user's own work | Acts during playback | Words create controls | Several requests at once |
|---|---|---|---|---|
| Audio generators (Suno, MusicGen) | no | no | no | no |
| DAW assistants (DAWZY, Logic Pro 13, FL Studio) | yes | no | no | no |
| Live generation (Lyria RealTime) | no (own audio) | yes | no | no |
| Live-coding agents [hollowell2026swarm] | yes (code) | yes | no | yes |
| DynaVis, Malleable Prompting | yes | not a medium in time | yes | no |
| AniMate [bourgault2025motionblocks] | yes | no | yes | no |
| **TakeDo** | **yes** | **yes** | **yes** | **yes** |

### 2.1 Agents versus direct manipulation

**A long debate asks whether agents and direct manipulation can work together.** Shneiderman argued that users should "feel in control" and that "the system is predictable". Maes replied that agents "are not an alternative for direct manipulation", and that users must be able to "bypass the agent" [shneiderman1997direct]. Horvitz proposed rules for when an agent should act and when it should ask [horvitz1999principles]. TakeDo sides with Maes. The agents work on top of a DAW that stays fully usable, and the producer's own hand always wins. Many systems that pair AI with direct manipulation build a new, smaller tool around the AI, which offers only the operations the AI supports **[TODO: name two or three systems from class]**. TakeDo leaves the DAW whole: anything openDAW can do, the producer can still do by hand, or ask the agents to do.

**Recent systems turn words into controls the user can move.** DirectGPT applies Shneiderman's rules to a chat model: the user sees the objects and can undo. Its users were 50% faster than with plain chat [masson2024directgpt]. DynaVis edits a chart from a request, then adds "a persistent widget" for further changes; users preferred it to words alone [vaithilingam2024dynavis]. Malleable Prompting turns the preferences in a prompt into sliders and toggles [zhang2026widgets]. AI-Instruments turn prompts into reusable instruments [riche2025aiinstruments]. The closest is AniMate. Its "narrative motion blocks" sit on an animation timeline. A phrase like "roll" on a block creates sliders for that motion [bourgault2025motionblocks]. TakeDo shares this idea, but in a medium that keeps playing. AniMate's blocks are made with the animation stopped. TakeDo's directions are made, steered and rejected during playback.

### 2.2 Turn-taking versus steering during the work

**Several systems argue against taking turns with AI.** TaleBrush notes that most writing tools "leverage simple turn-taking" and lets writers steer a story with a sketched line [chung2022talebrush]. PromptPaint lets users change prompts "during generation" [chung2023promptpaint]. Sensecape and VISAR argue against a linear chat as the only view [suh2023sensecape; zhang2023visar]. The Fairy Cursor keeps an AI helper next to the mouse cursor. Its authors note that chat-based agents "pull users out of their workflow" [cao2026fairycursor]. TakeDo stays in the user's flow in time rather than in space.

**Music has its own tradition of changing a piece while it plays.** Live coders rewrite the code of a running piece without stopping the sound [**TODO** check: Collins et al. 2003]. In a recent system, AI agents edit live code next to the performer, each with its own cursor; the performer shifts "from direct creation toward curation" [hollowell2026swarm]. Game music has long switched parts on bar lines in response to play [**TODO** check: iMUSE, 1991]. Max Mathews' Conductor Program let a performer shape the tempo and loudness of a stored score as it played [mathews1991radio]. These systems change music live, but none edits a DAW project from directions in words.

### 2.3 Generating audio versus shaping a project

**Most AI for audio makes new recordings or fixes one setting.** Text-to-music models create audio from a prompt [copet2023musicgen]. Interfaces for them help users explore prompts [yakura2023iteratta], and steering tools give beginners more sense of ownership [louie2020novice]. Loop Copilot uses a language model to direct several music models, but it edits generated audio, not a project [zhang2023loopcopilot]. Other work maps words to one effect's settings, from crowd data [cartwright2013socialeq; seetharaman2016audealize] or from language models [doh2025llm; chu2025text2fx]. Automatic mixing sets levels without direction [deman2017ten]. Each makes one kind of change, with playback stopped. Generated audio is also a finished recording: its parts cannot be pulled apart and changed one by one. Every change TakeDo makes is notes, instruments, effects and automation that the producer can edit by hand.

### 2.4 AI in audio products

**Products now edit DAW projects from words, but only between listens.** DAWZY turns text and voice into reversible script edits in the REAPER DAW [elkins2025dawzy]. In 2026, Logic Pro and FL Studio added chat assistants that create tracks and change levels and plugin settings. Other new tools edit notes, devices and automation, with undo per request. None of them says it can edit during playback. Live systems exist, like Google's Lyria RealTime, but they generate their own audio stream. **[TODO: footnote URLs; from vendor pages and press, checked 2026-12-11.]** Table 1 sums up the gap TakeDo fills.

## 3 TakeDo

### 3.1 A session

*Figure 1 (two columns): (a) openDAW's own view and (b) TakeDo's view of the same song, one click apart, during playback. [TODO screenshot]*

**A session starts from an existing project.** Here the producer opens an arrangement of a Bach piece with a walking bass that is switched off. The TakeDo chat asks for a mode. *Compose* changes anything at once. *Perform* glides every change in and never deletes anything. We describe Perform. Playback starts and runs for the whole session.

**The agents first study the project and offer controls.** They list the parts and suggest starting points: a tempo dial, a switch for each part that is off, an EQ. The producer's first action is a click, not a request. The bass switch brings in the walking bass at once.

**The producer gives a musical direction.** "Half-time main melody." From the next bar, the melody plays at half speed with the same notes. No AI model was needed; plain code did it.

**The producer changes the style.** "Evolve into dnb." The first change arrives in about a tenth of a second. Over four bars, a new drum kit, bass and keyboard come in one at a time, and the tempo climbs from 136 to about 170. The melody and harmony stay. A card for the direction appears in the chat, and a slider from "before" to "dnb" appears in the team lead's panel (Figure 1b).

**The producer sets how far.** Moving the slider to the middle blends the old song with the drum-and-bass version, at once. A big change can be applied in part, by hand.

**A beginner's direction works too.** "Add a warm background" names a feeling, not an instrument. Pads fade in from the next bar, and other pad sounds appear as choices. "Lower the background" then refers back to the pads.

**A direction can be reversed in two ways.** "Now go to jazz." Jazz parts start to come in. The producer changes their mind and presses ✗ on the jazz card while it is still landing. Within two bars, the song glides back to drum and bass. The jazz parts fade out, the old parts return, and the sound never drops out. Later, "return to the original" undoes an earlier direction in words: the melody goes back to full speed.

**Technical directions work as well.** "Add a bit crusher on master" adds the effect at once, with a panel of its settings. "And a delay" adds a delay; the agents work out where from the conversation.

**The producer can show instead of tell.** The producer moves the crunch control by hand for a few bars, then types "play the crunch like I did." The agents take the hand movement as an example of a kind of motion. They make something similar, not a copy.

**Playback never stops during all this.** The producer never waits for one direction before giving the next. They can also use openDAW directly at any time. Two things are not shown above. The producer's corrections are saved, so later directions follow them (Section 3.5). And the whole performance is saved as ordinary project data: notes, instruments, effects and automation that can be edited by hand later.

### 3.2 Directions as objects

*Figure 2 (one column, zoomed): a direction's card in the chat, and its controls in a team member's panel. [TODO screenshot]*

**Each direction becomes a card.** The card sits in the chat. It shows the direction in the producer's words, the agents' short reply, and the changes that are planned, in progress and completed. The card reads "working…" while its work lands, and it has a colour of its own. Its controls appear in the panel of the team member who made them (Section 3.6), tagged with the same colour. The card has two buttons. ✓ accepts the work and removes its controls. ✗ rejects it, even halfway. The producer can also modify the work, with its controls or by hand in openDAW. In Perform mode, ✗ glides the sound back; it never cuts to silence. Each card is separate: ✗ on one leaves the others alone. Like DirectGPT [masson2024directgpt] and Malleable Prompting [zhang2026widgets], TakeDo keeps each request on screen as an object with its own state, not as a line of text that scrolls away.

**A card can carry controls made for its direction.** There are five kinds. A *slider* moves between two ends named in words ("before" to "dnb"). A *knob* sets one of a device's settings, such as a crusher's crunch (Figure 2). A *switch* turns something on or off (a part, half-time). A *choice* picks among a few named options (sounds, sections). A *button* fires a one-time event (a fill, a drop). The producer can also ask for a control over chosen settings ("give me a knob for the reverb"). This follows DynaVis [vaithilingam2024dynavis] and AniMate [bourgault2025motionblocks], which add controls after a request. Words are poor at amounts ("a bit more", "not that much") [zhang2026widgets]; a slider is not.

**Once a direction's work has landed, its slider needs no AI.** TakeDo saves the project before and after the direction. The slider blends between the two. Values glide and parts cross-fade as the hand moves. This keeps the slider fast enough to play, since a performer expects sound to follow a gesture within about 10 ms [wessel2001intimate].

**The card applies Shneiderman's three rules to the direction** [shneiderman1983direct]:
- *Continuous representation of the object of interest:* the card stays on screen while the direction matters.
- *Physical actions instead of complex syntax:* the producer refines a direction with a slider, switch or ✗, not by typing again.
- *Rapid, incremental, reversible operations whose impact is immediately visible:* the slider blends as it moves; ✗ works at any time; changes are heard within a bar.

### 3.3 Many directions at once

**TakeDo does not take turns.** The agents split a direction into parts and work on them in parallel. An edit meant for a later bar waits and lands on its own. Meanwhile, the producer can type the next direction, move a slider or press ✗. The text box is locked only before a mode is picked and when the connection to the agents is down. One step is still one at a time: the agent that plans directions plans them in order. A long plan can delay the start of the next direction, but never playback.

**Changes land on bar lines.** Horvitz asks agents to consider "the timing of services" so they do not disturb the user [horvitz1999principles]. In music, the bar line is the natural time to change. Game music uses the same rule [**TODO** check: iMUSE].

### 3.4 Three speeds

*Figure 3 (one column): the three speeds. [TODO: reuse three_speeds.png from the proposal]*

**Language models are slow, so TakeDo uses them last.** Each direction goes to the fastest path that can handle it:
1. **Plain code.** Known steps run as code: half-time, a style from a saved template, a slider move, a sound switch. The first edit of a style change lands in about 0.1 s. A bass line written by code from the song's chords takes 15.8 s; written by a model note by note, it took 75 s.
2. **A fast decision model.** Routine mix and effect directions go to Jev, a model that picks from fixed options instead of writing text [typesafe2026systemone].
3. **Agents.** Everything else goes to Claude Haiku agents. They write and run short programs against openDAW. This takes seconds to tens of seconds.

**The speed of a path shapes the interaction, not only the cost.** Beaudouin-Lafon calls the time between an action and its effect the *temporal offset* [beaudouinlafon2000instrumental]. A longer offset makes an instrument feel less direct. Hutchins et al. also note that "a repetitive operation is probably best done via a script" [hutchins1985direct, p. 335]. TakeDo turns common directions into code so that they stay within a bar or two.

### 3.5 Learning from corrections

**The producer's corrections are kept.** TakeDo stores 21 style templates, a library of sounds the producer has reviewed, and rules learned from corrections. For example, "less distortion" became the rule "distortion stays light across the song." Code can then apply a style without a model. In our use, this changed the producer's job from writing parts to judging them. This follows Patchview, where user corrections "align the LLM's future behaviors" [chung2024patchview]. **[TODO: tested on one song so far; cut first if over length.]**

### 3.6 How it is built

**TakeDo runs inside openDAW's page.** A button switches between openDAW's own view and TakeDo's, which keeps openDAW's transport in reach. TakeDo's view has three columns: the activity, the team and the chat. The team has a panel for each agent. A team lead plans each direction and hands its parts to members for notes (composer), playing (performer), sound (sound designer), balance (mix engineer), time and form (conductor), and parts coming in and out (arranger). We changed openDAW so the page can read and edit the project. A Node server runs the agents (Claude Haiku), the Jev routing and the saved knowledge. Every agent edit passes through one queue. The queue places each edit on a bar, records which direction it belongs to (so ✗ can undo exactly that work), and lets the producer's hand win over the agents on any control.

## 4 Discussion: the gulfs, through agents

**Continuous playback narrows the gulf of evaluation.** Hutchins et al. say this gulf is bridged when the output is "readily perceived, interpreted, and evaluated" [hutchins1985direct, p. 318]. For sound, the output is heard only while it plays. A turn-based assistant stops playback for every request. The producer then judges the result against a version they only remember. Norman names this cost: when a change is delayed, "the resulting delay can severely impede the process of evaluation, for the user may no longer remember the details of the intentions" [norman1986cognitive, p. 41 **(check page)**]. In TakeDo, the producer hears each change on the next bar, next to what they just heard.

**But several agents at once make evaluation harder.** Norman already saw that "real activity does not progress as a simple sequence of stages", and that a person watching "a complex, ongoing operation" reacts to what they see [norman1986cognitive, pp. 41–42 **(check pages)**]. A producer directing agents is in this position, with one difference. The changes were not made by the producer's own hand. Several land at once. And all of them are heard as one mix. Before judging a change, the producer must first work out which direction made it. The theory has no name for this step. We call it *attribution*. Cards help, because each owns its changes. They do not solve it.

**Directions narrow the gulf of execution.** Hutchins et al. say this gulf is bridged "by making the commands and mechanisms of the system match the thoughts and goals of the user" [hutchins1985direct, p. 318]. A direction states the goal, not the settings. This shortens semantic distance. Directions also take the form producers already use with engineers and players. This shortens *articulatory distance*, the gap between the form of an input and its meaning [hutchins1985direct, p. 322]. Hutchins et al. give a musical example. A piano is more direct than a violin for playing a note. But for playing a piece well, "the directness of the interfaces can change" [hutchins1985direct, pp. 328–329]. In the same way, a DAW fader is direct for setting one value, and indirect for "make the chorus lift."

**Words alone leave part of the gulf open.** Words are weak at amounts [zhang2026widgets], and at qualities that are hard to name [chung2023promptpaint; shi2025brickify]. A direction's controls fill this gap: the direction says what, the slider says how much. A gap remains before the first word, though. Users often do not know what to ask an AI for, a problem called the *gulf of envisioning* [subramonyam2024envisioning]. TakeDo's starting controls help a little.

**An agent is a go-between, but its work can be made direct again.** Hutchins et al. describe *direct engagement* as "a feeling of involvement directly with a world of objects rather than of communication with an intermediary" [hutchins1985direct, p. 332]. Agents are an intermediary, and the text box is communication. TakeDo does not hide this. Instead, it turns the agents' work into an object (the card) and hands back instruments (the controls). After a direction is given, the producer works on it directly again.

**Because ✗ is cheap, TakeDo acts first and asks later.** Horvitz asks agents to weigh "costs, benefits, and uncertainties" before acting. He also asks for "efficient means … to directly invoke or terminate" a service, and for "natural gestures for rejecting" it [horvitz1999principles, pp. 159–160]. TakeDo follows these last two: ✗ is one gesture that stops and undoes. It departs from another rule. Horvitz suggests "doing less" when unsure, to avoid "costly undoing." TakeDo acts at once instead, because its undoing is not costly: ✗ glides the sound back without stopping it. Asking first would stop the flow. Shneiderman made the same point from the user's side: "easy reversibility reduces user anxiety about making mistakes" [shneiderman1983direct, p. 58 **(check page)**].

**Showing works with the same object.** When the producer moves a control and asks for "more like that", the hand movement is a demonstration [myers1992demonstrational]. TakeDo makes something similar, not a copy. Myers warns that "any system that guesses will sometimes be wrong", and that users need to see what was guessed [cypher1993watch]. The card's reply and the sound itself are that feedback; ✗ is the way out.

**TakeDo does what a person cannot do by hand.** Hutchins et al. warn that an interface that only lets us "do things we can already do" misses "the most exciting potential of new technology" [hutchins1985direct, p. 336]. Each single edit TakeDo makes could be made by hand. But no one can make many linked edits across a song while it plays. And a beginner cannot choose the edits for a goal they can only describe.

### 4.1 Directions as a shared currency

**A direction does not depend on how it was made or where it is shown.** It has a state (planned, in progress, completed, accepted, rejected), its own controls, and its own share of the project's changes. Today a direction can come from text, a click, or a hand movement. Other inputs could create directions in the same way. Speech would help producers whose hands are busy or who cannot use a mouse. A phrase played on a MIDI keyboard could be an example for the agents to build on. Images on a mood board could each be a direction about the mood.

**The same directions could also be shown in many places.** A phone beside the instrument, or a foot pedal, could hold a few controls. An audience listening to a stream could each hold one control and steer a piece together. A play's script could be written ahead as a list of directions, each started by the action on stage, so the sound follows the actors' pace.

**We do not claim these as contributions.** None is built. Each raises its own questions, such as whose direction wins when several people hold controls. We raise them because they follow from treating directions as objects. A command made into an instrument [beaudouinlafon2000instrumental] becomes a thing, and a thing can be placed anywhere.

## 5 Limitations

**Continuous use only holds for directions TakeDo already knows.** The fast paths are fast because templates and code were written ahead of time. A new kind of direction goes to the agents and can take 30 s or more. Then TakeDo falls back toward taking turns. This mirrors a limit of direct manipulation itself. Hutchins et al. note that directness "increases the ease and power of performing some activities at a potential cost of generality and flexibility" [hutchins1985direct, p. 335]. TakeDo's fast paths make the same trade.

**The theory of the gulfs assumes the user acts alone.** As Section 4 shows, evaluating several agents' changes at once needs a step the theory does not name: working out which direction caused a sound. TakeDo only partly supports it. The agents also cannot hear their own results. A slider that changes nothing, or a part that fails without notice, has been our most common bug.

**TakeDo shows what the agents do, but not where.** Cards list each direction's work. Nothing marks, on the timeline, where an agent is about to change the song. The Fairy Cursor [cao2026fairycursor] and the live-coding agents [hollowell2026swarm] show agents' work in place; TakeDo does not.

**The team metaphor promises more than the agents give.** A real session player pushes back and suggests ideas. TakeDo's agents mostly do as they are told. A metaphor sets expectations, and broken expectations mislead users [neale1997metaphors]. Users who treat AI like a person also tend to give up after one failure [zamfirescupereira2023johnny].

**All evidence so far comes from one producer, who is also the designer.** TakeDo also works only with openDAW.

## 6 Future Work

### 6.1 Planned evaluation

**Study 1 tests our main claim: directing during playback beats taking turns.** It is a within-subjects study with three conditions, in balanced order:
- **A. openDAW alone.**
- **B. TakeDo, turn-based:** playback stops for each direction, and one direction runs at a time.
- **C. TakeDo, live:** as described in this paper.

Comparing B and C isolates the effect of continuity. Comparing A with B and C shows the effect of directions.

**Participants:** 24 adults in three groups of 8: producers who are not musicians, musicians who are not producers, and people who are both. We would recruit them from university music and media programs. We record DAW experience, since words can slow down experts [kim2022stylette].

**Tasks:** each session uses a 16-bar loop. Each condition has three matched tasks:
1. Match a target: make the loop sound like a reference recording that differs in style and mix.
2. Follow a written goal, such as "make the chorus lift" or "slowly turn this into house over 16 bars."
3. One free task on the participant's own idea, about 10 minutes.

**Procedure:** a 10-minute training per condition, the three tasks, then a short questionnaire. Each session lasts about 90 minutes and is screen- and audio-recorded.

**Measures:**
- **Task success:** listeners who do not know the condition rate how close each result is to the target [chu2025text2fx].
- **Time** to finish each task, and **time with playback stopped**.
- **Number and length of directions** [masson2024directgpt]; **use of controls and ✗**.
- **Rephrasing after a failure**, from the logs [zamfirescupereira2023johnny].
- **Sense of control, agency and ownership,** by questionnaire [zhang2024vrcopilot; louie2020novice].

**Expected results:** C beats B on time and on sense of control for all groups. For non-producers, both TakeDo conditions beat A on task success. For experienced producers, C matches A on single-setting edits and beats it on changes across many tracks.

**Study 2 is a technical benchmark.** For a fixed set of 100 directions, we measure the time on each path, the share served by code and by the decision model, and how often a control has no audible effect.

### 6.2 Other improvements and new uses

**Show the agents' work in place.** We would mark, on the timeline, where each direction will change the song, and let the producer drag or block it there. This follows the Fairy Cursor [cao2026fairycursor] and the live-coding agents' cursors [hollowell2026swarm]. *[TODO: optional mock-up figure.]*

**Let the agents listen.** Agents could analyse the sound after a change and check that it did what was asked.

**Add other inputs and surfaces,** starting with speech, as described in Section 4.1.

**Carry taste to new songs.** Linking the producer's words to facts about styles and instruments could let corrections made on one song help on others.

**Apply the approach to other media.** Any tool with a scriptable project could work this way. In video editing, a director could give directions while a cut plays. In game design, a designer could change rules while a level is being played. In each case, the person directs by goal, and every change stays theirs to edit.

## 7 Conclusion

**TakeDo lets a producer direct changes to their own project while the audio plays.** Each direction becomes a card that the producer can see, steer with its own controls, accept, reject or modify. Three speeds of handling keep most changes within a bar or two, so the work does not turn into taking turns. The producer keeps the whole DAW, and every edit the agents make stays editable. We argued that this extends direct manipulation instead of leaving it, at two levels. The object of interest is the sound itself, so continuous playback is its continuous representation. And words can create instruments that the hands then use. The open problems are about evaluation: knowing which direction made which sound, and where agents will act next. These problems grow as people work through agents. The broader promise is twofold: more people could produce audio, and people who already do could do more than their hands allow.

---

## Notes for the author (not part of the report)

- **The professor's warning about AI-written text.** The rubric says he will notice AI phrasing and will ignore what he can't read. This version uses short sentences and plain words, but it is still Claude's writing. Rewrite it in your own words before submitting; that is the safest way to meet the clarity criterion and his request.
- **Length:** about 4,700 words with the table; probably 7–8 pages with three figures. Cut first: 3.5, the "Showing" paragraph in Section 4, and the second paragraph of 4.1.
- **Checks before submitting:** the TODOs; the "(check page)" citations; the numbers (0.1 s, 15.8 s vs 75 s, 136 → ~170 BPM, 21 styles, 30 s+); Table 1's product rows (from vendor pages).
- **Terms to keep fixed:** producer, direction, card, control (slider, knob, switch, choice, button), agents, project.
- **Interview decisions (2026-12-14)** still apply: two-level core claim; the platform idea as a Discussion subsection (4.1); direct manipulation deep, others brief; 3.5 short; three-condition study; Perform walkthrough.
- **Also due with the grade:** a video demo (max 5 min) and the in-class demo, each graded out of 10.
