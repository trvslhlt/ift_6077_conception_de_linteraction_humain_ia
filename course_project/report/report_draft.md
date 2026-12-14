# Report Draft

## Draft

### Heading

- Title: TakeDo
- Subtitle: Continuous Music Composition and Performance via AI Control of Editable Artifacts.
- Author: Travis Holt, travis.holt@umontreal.ca
- Course: IFT6077 Fall 2026

### Abstract

### Introduction

- [INTRO AND PROBLEM] A digital audio workstation (DAW) is a software application used to produce audio. DAWs allow users to record, process, mix, render, and much more (add a [wikipedia](https://en.wikipedia.org/wiki/Digital_audio_workstation) reference here). This broad set of affordances DAWs offer come at a cost. Navigating and controlling the workstation is a modest barrier to entry for novice users. They must learn core metaphors and technical things (TODO: wording) before being able translate their goals into actions. Other challenges using DAWs affect experienced users. (TODO: wording) 3rd party extensions offer unstandardized inferfaces, coordinating changes is limited by the user's physical and mental capabilities, defining macros takes time and limits flexibility, etc. Another implicit challenge facing users of all experience levels is choosing what role to assume while using a DAW: musician, sound designer, etc. Each role has it's own considerations and tools. 

- [EXISTING APPROACHES]
Some DAWs help novice users by offering a limited set of functionality (TODO: what functionality). Apple's GarageBand does this. Many tutorials are available online for propular DAWs. Each DAW has documentation. DAWs are packaged with instruments, effects, and presets. When trying to realize a specific idea users are still limited by their technical understanding of digital audio production and their understanding of the abstractions employed by the DAW. Expert users can make use of all the same resources. Their gaps to idea realization center around time expenditure: learning domain specific laguages (both graphical and textual), defining macros (parameters controlling other parameters), and programming automations (parameter value changes over time).

- [THESIS]
We close the gaps for all users by providing an natural language intent expression layer to DAWs. 


Contributions


 They take a lot of time to learn because their capabilities are so extensive. They don't solve the problem of needing additional expertise beyond controlling the software, like understanding music theory and knowing how to mix and master audio.

## Outline

- Abstract
  - context + problem
    - Digital audio workstations are software applications that allow people to make music. They solve many problems, but introduce others. They take a lot of time to learn because their capabilities are so extensive. They don't solve the problem of needing additional expertise beyond controlling the software, like understanding music theory and knowing how to mix and master audio.
  - approach + method
    - TakeDo aims to address these problems by simulating a production team via chat interface and control panel. The use of the production team metaphor is an attempt to recorver some of the strengths of pre-DAW workflows.
  - key findings + results
    - The system was implemented successfully. The experience of using it feels substantially different from a standard DAW and generative AI audio tools.
  - contributions + implications
    - the system: AI editing during playback
      - changes are reversible, all decisions are auditable and editable. 
      - novelty
    - tiered routing: code, JEV, LLM
    - living knowledge base
    - directions surface or create controls
    - (fit into any workflow. enlarges both who can use a DAW and what you can do with it) 
- Introduction
  - the gap
    - skills needed to work in a daw
    - specialized skills required even when familiar with DAWs
    - broad and varied control surface of the DAW, along with plugin system make learning and navigating labor intensive. lots of memorization and trial and error
  - shortcomings of current approaches
    - preAI: 
      - project templates
      - plugins
      - codeable components
      - presets
  - thesis
    - allow users to express their intent in the way that comes naturally to them. use AI, general knowledge, collected personal knowledge to translate that intent into concrete project changes
    - make music production more accessible
    - make music production more efficient
  - contributions list
    - elaborate on the contributions above
- Related Work
  - language plus direct manipulation
    - the use of language is not DM, but it can be used to summon controls that can be used for DM
  - steering during the process
    - controls show alternatives agents considered and let users adjust decisions made
  - music generation and semantic audio
  - production systems
- System / Solution
  - case walkthrough
    - click to turn on the walking bass
      - the system analyzes the project to orient its work and suggest actions
    - "half-time main melody"
      - musical direction
    - "evolve into dnb"
      - smooth style transition and preservation of musical characteristics
    - adjust style slider
      - large changes can be partially applied
    - "add a warm background"
      - non-expert direction
    - lower the background
    - "now go to jazz"
    - click "x" on jazz direction
      - directions are reversible
    - "return to the original"
      - another level of reversability
    - "add a bit crusher on master"
      - technical production direction
    - "and a delay"
      - aware of conversational context
    - perform manipulation on control, then "play crunch like i did"
      - demonstrational interaction
      - the capability would work just as well by plugging in a midi keyboard, sketching a musical figure, then asking the composer to elaborate on it
      - system accommodates "show don't tell"
    - (not demonstrated)
      - in process knowledge base updates
      - entire performance recorded and editable
  - mechanics
    - implementation
      - high level
        - frontend: built on openDAW
        - backend
          - node server managing agents
          - knowledge base
        - external services
          - claude: haiku LLM
          - JAV: system one / decision model
      - critical aspects
        - host environment (DAW)
          - programmatic DAW API
          - observable change bus
        - tiered, prioritized direction execution
          - instant: code
          - quick: decision model
          - slow: thinking LLM model
  - theory deep dive: gulfs, semantic and articulatory distance, direct engagement, schneiderman's principles
    - interaction theories?
      - demonstrational interaction
      - mixed initiative
      - DM
      - maleable interfaces
    - gulfs
      - envisioning
      - execution
      - evaluation
    - 
- Limitations
  - there is no good way to explore the capabilities of the system
  - direction reuse is low
    - but how much does this matter?
  - knowledge base speed ups and quality of output
  - gulf of evaluation when multiple changes land at the same time
  - metaphor breakdown
  - only works with openDAW
  - "The theory's own limits: an agent is an intermediary, and Hutchins et al. warn against interfaces that only do what we already can"
    - #ASK this is only doing "what we already can" in a narrow sense. We cannot make changes as fast sa the agents make them. The fact that each individual change can be made without this system is besides the point. Further, we can't already delegate decisions about what action to take. That's part of the core contribution claim here. The system can translate intent/desire into actions. For some user the desired actions are unknown, for others the translation of intent into action takes time.
- Future Work
  - planned evaluation
  - other work
    - additional inputs and controls
    - shared/distributed control
    - digetic direction (?) / in project direction
      - agents reacting to the musical output
      - getting direction from unintentional inputs
    - knowledge base
      - artists releasing their own knowledge base
        - bridges gap between plugins/instruments/sample packs and stems
        - similarly artists can expand what a released work is. from a closed artifact to an open generative one
- Conclusion
  - abstract contributions offered by the system
    - add a mechanism for analytical creativity, that supports generative creativity
    - 

## TODO

### find a home for these
- use cases
  - communal creation
  - dynmic DAW use when hands aren't available (playing a guitar. verbally give directions)

## Notes

## broad related work
Related work outside HCI and outside DAWs (2026-12-11). Citations are from memory: check each before using it.
**How to use it:** Related Work stays mostly HCI and music; the strongest of these (live coding, adaptive game
music, commander's intent with grounding, supervisory control) make one short paragraph or go in the discussion,
to show the ideas have roots outside HCI without turning Related Work into a survey.

### From my list
- **Vibe coding: strong.** The closest parallel outside music: an agent edits an editable artifact (code) from
  intent, and the human judges the result instead of writing it. Karpathy coined the term (February 2025);
  Coding2Anything is the scholarly anchor. Contrast: vibe coding is turn by turn; TakeDo edits while the "program"
  runs.
- **Live coding: very strong, maybe the best.** Hot-swapping synthesis code without breaking the audio is the same
  problem as next-bar scheduling. Anchors: Collins et al. 2003, "Live Coding in Laptop Performance" (*Organised
  Sound*); TidalCycles, Strudel, Sonic Pi. The NIME 2026 Strudel agents paper connects it to AI.
- **Commander's intent, "what, not how": strong.** Mission command (*Auftragstaktik*): give the goal and the reason,
  leave the method to the people doing it. The organisational version of small semantic distance, and theory behind
  the producer metaphor.
- **Teams adapting as they learn about each other: strong.** Transactive memory (Wegner 1987), shared mental models
  (Cannon-Bowers & Salas 1993); closer to HCI, Clark & Brennan 1991, "Grounding in Communication". Fits the
  knowledge base learning the producer's taste, and the producer learning which notes work.
- **Building presets, sample packs, instruments: good.** An existing culture of packaging taste for reuse; supports
  "releasing an artist's sensibility". Amorph and Synplant bridge it to AI.
- **Max/MSP: moderate.** Patching is direct manipulation of signal flow, and precedent for users building their own
  controls. Anchor: Puckette 2002, "Max at Seventeen" (*Computer Music Journal*). Contrast: in Max you build the
  patch; in TakeDo the agents build it for each request.
- **Spotify prompt playlists: weak.** Curation, not production, and the result is closed. At most one sentence:
  language-to-media has gone mainstream.

### Additions
- **Adaptive game music: very strong.** LucasArts' iMUSE (1991); horizontal re-sequencing and vertical layering.
  Music changes at bar boundaries in response to events, without stopping: next-bar changes 35 years earlier, minus
  the language input.
- **Supervisory control and levels of automation: strong, for the theory.** Sheridan 1992 (*Telerobotics,
  Automation, and Human Supervisory Control*); Parasuraman, Sheridan & Wickens 2000. The human sets goals, the
  automation acts, the human monitors and can override: a better vocabulary for the delegation story than the
  agent-interface debate.
- **Concurrent editing (operational transformation, CRDTs): good.** Ellis & Gibbs 1989 started operational
  transformation. Technical precedent for many changes in flight and for a distributed control surface.
- **Version control: good.** Per-request revert works like `git revert` on one commit. In HCI terms, selective
  undo (Berlage 1994).
- **How studios talk: good.** Porcello 2004, "Speaking of Sound" (*Social Studies of Science*): how engineers and
  musicians put sound into words. Evidence for the producer metaphor and the vocabulary gap.
- **DJing: moderate.** Transitions planned on phrase boundaries; a performance that's live but reversible in feel.
- **Crowd control (Twitch Plays Pokémon, 2014): moderate.** A crowd steering one artifact; for the distributed
  control surface in Future Work.
- **The artist's studio: one vision, many skilled hands: strong** (the producer's idea, 2026-12-11). The artist
  holds the vision and directs experts who do the making. Better references than Koons alone:
  - **Sol LeWitt's wall drawings: the best fit.** LeWitt wrote instructions; draftspeople carried them out, and each
    execution differs. "The idea becomes a machine that makes the art" ("Paragraphs on Conceptual Art", *Artforum*,
    1967). A note to TakeDo is an instruction whose realisation varies, like "do something similar", not a replay.
  - **Becker, *Art Worlds* (1982): the theory.** A sociology of art as collective work: the named artist depends on
    "support personnel" whose skills shape the result. Gives the producer metaphor a scholarly frame beyond the
    studio.
  - **Examples:** Rubens's and the Renaissance workshops (the master designs, assistants paint, the master
    finishes); Warhol's Factory; Koons, Hirst (spot paintings made by assistants) and Olafur Eliasson's studio of
    about a hundred people today.
  - **In music:** Duke Ellington wrote for his particular players' sounds, which ties to "teams adapting as they
    learn about each other"; record producers like Quincy Jones direct session players by intent.
  - **What it adds for the report:** authorship and credit. When others execute, who is the author? This bears on
    ownership and sense of agency (VRCopilot) and on the claim that the producer stays in control. Also a
    contrast: studio assistants bring judgment and push back; TakeDo's agents mostly comply (weakness 4).

## related work in products
- amorph
  - https://artistsindsp.gumroad.com/l/amorph
  - free AI plugin builder
- 

### Claude's research (2026-12-11)
Two web searches by agents. **Sources:** mostly vendor pages and press, not tried hands-on. Where a source says nothing
about playback, undo or concurrency, that's "not stated", not "doesn't". Check any claim before it goes in the report.

#### The gap, in one line
No product or paper found edits the producer's *existing* DAW project *while it plays* (changes landing on the next
bar), with several requests in flight, each kept or reverted on its own, and controls built for each request.
- **Editable but not live:** the DAW agents (DAWZY, monody, Chorus, Logic Pro 13, Gopher) are turn by turn; none
  documents edits during playback.
- **Live but not the project:** Lyria RealTime generates its own audio stream; the Strudel agents edit code.

#### Closest to TakeDo (ranked)
1. **Chorus** (https://askchorus.io): a Mac agent inside Ableton Live 12, Logic Pro 12 and FL Studio. Reads the whole
   project; proposes changes to notes, mix, devices and arrangement, each auditioned and applied or undone from a
   history, with note diffs in colour. The closest to TakeDo's ✓/✗ review, but one proposal per turn, no generated
   controls, nothing on playback. Free beta.
2. **monody** (https://monody.ai): a desktop DAW whose assistant adds tracks, writes notes, turns knobs, draws
   automation, routes effects and changes tempo; edits, never generates audio. Each request becomes labelled undo
   steps with a before/after compare; Claude or Codex can also drive it over MCP. Almost TakeDo's operations, but
   turn by turn, a linear undo stack, no generated controls.
3. **DAWZY** (Elkins et al., arXiv 2512.03289; `elkins2025dawzy`): text, voice or humming to reversible ReaScript
   edits in REAPER; MCP tools for state and effect parameters. User study (n=21): all scores above neutral, control
   lowest (3.81). The closest paper; one request at a time.
4. **Jamu** (https://www.jamu.ai, March 2026): text commands for Ableton Live (routing, clips, MIDI, devices,
   automation). Poorly received on Reddit, per Resident Advisor.
5. **MCP servers for Claude and other agents:** ableton-mcp (https://github.com/ahujasid/ableton-mcp; undo not
   documented, "save your work before extensive experimentation"), Producer Pal (Max for Live chat + MCP), REAPER
   Daemon (each change in a REAPER undo block), Bitwig and Logic servers. They can start playback and fire clips, so
   live edits are possible in principle, but nothing schedules edits musically.
6. **AI DAWs with a built-in agent** (all turn by turn):
   - **Veena CoProducer** (https://www.veena.studio, browser, June 2025): builds or changes a song, three options per
     part, checks its own work and reports what it skipped; undo, redo and rewind kept across reloads.
   - **Suno Studio 2.0 "Studio Chat"** (August 2026): edits MIDI and audio, organises the project, builds effect
     plugins; its core is generated audio.
   - **Greysound Pro CoProducer** (November 2026), **Splice Create / Rheo** (Mac beta, November 2026; writes MIDI,
     searches samples, never generates sound), **Soundverse "Agent One"** (edits under an AI avatar; can't change
     tempo), **Mozart AI** (NeurIPS 2025 demo; chat "Vibe Sessions").
7. **Assistants in established DAWs:**
   - **Logic Pro 13 assistant** (Apple, beta November 2026): chat creates tracks, opens plugins, sets levels,
     "refines an active project". CDM's reviewer: it "gets in the way far more than it helps."
   - **FL Studio 2026 Gopher** (July 2026): changes levels, plugin parameters, mixer layout; "early, experimental";
     can't write melodies or chords.
   - **Tracktion Waveform 14.1 Assistant** (November 2026): reads the session, writes MIDI, analyses the mix, builds
     plugins.
   - **No agent:** Ableton Live 12–13 (rule-based MIDI generators; Live 13 adds no AI), Cubase 16 and Pro Tools
     (stem separation only).
8. **Live coding with LLM agents, the closest on liveness:**
   - **Multi-Agent Swarm Syntax** (Hollowell, Bennett & Marshall, NIME 2026; https://nime.org/proc/nime2026_171/):
     LLM agents as visible co-performers in Strudel, each with its own cursor, editing alongside the human while the
     music runs. Finding: the performer shifts from creating to curating. **The closest prior work on several edits
     in flight during playback**, but on code, not a DAW project. Worth a paper citation.
   - **Apfelstrudel** (https://github.com/rcarmo/apfelstrudel): agent chat edits Strudel patterns and tempo live,
     applied with one click.
9. **Amorph** (Artists in DSP; public beta Feb 2026, 1.0 beta Sep 2026;
   https://www.synthtopia.com/content/2026/09/22/free-tool-amorph-builds-custom-plugin-instruments-effects-based-on-your-description/):
   a prompt becomes Cmajor DSP code compiled to a VST3/AU plugin with generated knobs. Builds devices, doesn't edit
   the project. Related to TakeDo's controls built for each request, as are Suno's and Waveform's plugin builders;
   but those are standalone plugins, not a handle on a request.

#### The range of AI in audio production
Output: **(a)** finished audio · **(b)** editable material in the user's project (MIDI, parameters, automation) ·
**(c)** a suggestion the user applies.

| Kind | Examples | Output |
|---|---|---|
| Full-song generation | Suno, Udio (both settled with labels in late 2025; licensed models due 2026), ElevenLabs Eleven Music, Stable Audio 2.5, MusicGen | (a) |
| Stem separation | Moises (also inside Ableton Live 12.3), Logic Stem Splitter, Suno Studio, iZotope RX | (a) |
| Notes and composition | Logic Session Players and Chord ID, Hookpad Aria (infill; 74k of 318k suggestions accepted, arXiv 2502.08122), Scaler 3, Orb Producer | (b), (c) |
| Mixing and mastering | iZotope Ozone 12 / Neutron assistants, LANDR, Sonible smart:EQ, RoEx Automix | (b); RoEx (a) |
| Sound design | Synplant 2 Genopatch, Neutone (RAVE), Splice sound search, Amorph | (b), (a) |
| Vocals | ACE Studio 2.0, Synthesizer V 2, Kits.ai | (b) then (a) |
| Natural-language DAW control | the list above | (b) |
| Live and real-time | Lyria RealTime / Magenta RT (steerable stream, ~2 s control latency; Infinite Crate plugin), ReaLJam (CHI EA 2025, AI plays chords live), Strudel agents | (a), or code |
| Text to effects | Text2FX (`chu2025text2fx`, offline, ~3 min), LLM2Fx and LLM2Fx-Tools (`doh2025llm`), Audealize | (b) |

**Where the effort goes:**
1. Most of the industry's AI renders finished audio (generation, separation); 2025–26 news there was licensing,
   not new interaction.
2. Inside DAWs, the established pattern is a one-shot "analyse, then propose settings" assistant on a stopped or
   looped project (Ozone, LANDR, smart:EQ, Session Players).
3. Agents that take language arrived only in late 2025–26, all framed as operating the studio between listens.
4. Live systems generate their own stream or edit code.

#### For the report
- **Related Work:** DAWZY (have it), Multi-Agent Swarm Syntax (NIME 2026, add), ReaLJam (CHI EA 2025, add), Lyria
  RealTime / "Live Music Models" (arXiv 2508.04651, add), Hookpad Aria (arXiv 2502.08122, optional), LLM2Fx-Tools
  (arXiv 2512.01559, optional). Products in a sentence or footnotes: Logic Pro 13, Gopher, monody, Chorus.
- **The positioning sentence:** commercial AI either renders audio or operates a DAW one request at a time between
  listens; live systems generate their own stream or edit code. TakeDo edits the producer's own project while it
  plays.
- **Not verified:** Captain Plugins, Magenta Studio, XLN XO, Arturia, LALAL.AI, BandLab, Soundtrap, Native
  Instruments; nothing found for Bitwig or Studio One natively (one search, not proof).

## The heart of the project

The last mile of the system we built (the team metaphor and the chat UI) are not the core of what i am proposing here.

### My take

Some thinks that are closer to the heart of what the contributions or themes are (at least what i think is compelling):
- Using genAI to control the tools that synthesize sound is much more powerful, flexible, specifc, and empowering than using gen AI for synthesis alone
- routing user actions through 1) code (very fast), 2) decision AI (quick), 3) LLM agent slow paths with that order of preferrence produces a much more responsive system.
    - if done effectively it can change the type of the interaction from a broken turn-taking iteration to a continuous process
- reserving the ability to modify every aspect or an artifact instead of only having a fully rendered opaque one (like existing audio gen AI)
- creating a control surface that can be distributed
    - the API developed here allows us to split the controls across multiple views, applications, machines, locations, and users. Each of those specific interfaces could have their own types of interactions and input modalities. for example:
        - one person has a mood board that they add and remove images from to drive the vibe of a composition
        - controls could be divided amongst a community listening to the project as a stream so that tons of people are producing the composition
        - speech input would allow people with vision or motor impairments to verbally direct the project
        - a play's text/direction could be provided ahead of time to create a fluid composition that can be queued to move from section to section. A video analysis model could watch the play when it is performed to synchronize the playback with the action. So actors would still be able to use their own discretion on pacing, etc.
- who is this for?
    - it feels like everyone
        - musicians, non-producers: quickly sketch ideas, import ideas, modify compositions without having to learn the DSL of a software environment
        - producers, non-musicians: this is me. i can edit but can't generate musical ideas. this is a highly iterative process to making it quick helps immensely
        - children: using whatever language they can muster
        - musician producers: save lots of time navigating menus and building controls/macros. the demonstration interaction could really help here
- allowing creativity to be more asynchronous
    - critiquing and shaping the knowledge base so that later generations reflect their tastes
    - an artist could even release their own 'sensibility' (as a knowledge base) and then fans could explore by creating pieces using that knowledge base. contrast this dynamic with the artist creating a fixed body of work and the listeners having to comb through it, finding aspects that they like divided amongst many songs
- continuous experience of the audio during development
    - this ties to one of the goals of direct manipulation

That's all that comes to mind ATM. I shold have written more down when it occurred to me.

### Claude's take

#### The core idea
**AI should play the instrument, not replace the recording.** A request becomes a live, reversible change to the
producer's own open project, made while it plays. It is not a new, closed piece of audio.

Three of the points in "My take" are this one idea:
- controlling the tools that make sound, rather than generating the sound;
- keeping every part of the artifact editable;
- hearing the audio continuously while working on it.

The code → decision AI → agent routing is what makes it practical. Without it, "live" turns back into turn-taking.
The routing is the main technical idea; the openness of the artifact is the main interaction idea.

#### Missing from "My take": controls built for each request
It's in the demo notes ("the system builds the handle your intent needs"), not in "My take". It's the strongest
link to the theory:
- Language is the opposite of direct manipulation: indirect, with no continuous view of the object.
- In TakeDo, language *makes* a direct-manipulation handle (the DnB slider, a level dial, the crusher panel), which
  you then ride by hand.
- So language narrows the gulf of execution for intents that are hard to put into words, and the control it creates
  keeps tuning continuous, incremental and reversible, as Shneiderman's principles ask.
- Hand gestures going back in as demonstrations close the loop the other way.

That's deep engagement with one theory, which the assignment asks for, rather than a mention of four.

#### Who it's for: opening up who can produce, and enlarging what DAW users can do (revised after the producer's pushback, 2026-12-10)
My first take said to pick one user. Wrong for this project: widening who can produce audio with digital tools is
the point, so it belongs in the thesis, not in Future Work. And it's two claims, not one: more people can produce,
and people who already use DAWs can do more. Keep both, and make them claims the report argues and the evaluation
tests.
- **Why the design serves many users at once, not a lowest common denominator:**
  - **One input across the whole range of language,** from casual to technical: "make it sadder", "push the bass
    into the chorus" and "high-pass the keys at 200 Hz" all go through the same notes. Each user works at their own
    semantic distance: a novice states the intent, an expert states the parameters.
  - **The generated controls meet each user at their level.** A novice gets a "Lofi" dial; an expert asks for "a
    knob for the reverb" or a macro across several parameters.
  - **Nothing hides the DAW.** openDAW stays underneath, every change is ordinary editable project data, so an
    expert never hits a ceiling and a novice can grow into the tool.
  - **This is direct manipulation's own promise.** Shneiderman claimed it serves novices and experts alike. TakeDo
    adds language in front to lower the floor (the gulf of execution for someone who doesn't know the DAW's terms)
    and keeps direct manipulation underneath so the ceiling stays high.
- **Enlarging what DAW users can already accomplish** (the higher ceiling, not only the lower floor):
  - **Beyond two hands.** One idea ("let the bass breathe in the verse, push it in the chorus") is coordinated edits
    across many tracks and values. An expert can make them, but not while the track plays. TakeDo makes them live, and
    several at once (many changes in flight).
  - **Controls that don't exist until asked for.** A dial for "how far toward DnB" blends whole arrangements; a
    macro across several parameters is built on request instead of by menu work.
  - **Moves that are impractical by hand:** a style change across parts, sounds, grooves, effects and mix in
    seconds, gliding in during playback; trying "now jazz" and taking it back halfway with ✗.
  - **Their gestures become reusable direction:** "vary the crunch like I did" turns a hand move into a kind of
    action the agents can repeat in similar ways.
  - **Theory:** direct manipulation acts on one object at a time, at the speed of the hands. Delegation extends the
    reach past that while keeping each change open to direct manipulation afterward.
- **The groups from "My take", each with what they get:** musicians who aren't producers (sketch and shape ideas
  without learning the software's vocabulary); producers who aren't musicians (generate the musical material they
  can judge but can't write); musician-producers (skip menus and macro building; demonstrations help most here);
  children and newcomers (whatever language they have); people with vision or motor impairments (speech instead of
  mouse and screen).
- **Be honest about the evidence:** the prototype has been used by one of these groups (a producer who isn't a
  musician). The breadth is argued from the design and tested in Planned Evaluation, not shown yet.
- **For Planned Evaluation:** recruit across the groups and compare. Do novices and experts both reach their
  intent? Where does each land on the range of language? Does the floor drop without the ceiling dropping? For
  experienced DAW users, also test the gain: tasks they can't do live by hand (coordinated multi-track changes during
  playback), with and without TakeDo.

#### Strengths
- **Reversibility changes the mixed-initiative trade-off.** Horvitz weighs the cost of acting on a wrong guess.
  Because ✗ undoes a change cleanly even halfway through, TakeDo can act at lower confidence. That's why "now jazz,
  then ✗" feels safe.
- **Judging instead of generating** (report notes, 2026-12-07), with evidence: the templates, the sound verdicts and
  the rules learned from corrections. It fits a producer who isn't a musician.
- **The latency numbers make the case concretely:** a jazz bass line in 15.8 s written by code against 75 s written
  by a model; a style change's first edit in 0.1 s.
- **Not turn-based: many changes in flight at once.** Distinct from latency (not waiting on a slow request): nothing
  waits on anything else.
  - The Team Lead hands pieces to workers that run in parallel (`takedo/README.md`, "The captain and its workers").
  - An edit for a later bar replies "scheduled" right away and lands on its own, so a staged plan doesn't wait out
    each ramp.
  - Each request has its own card; ✗ on one reverts only that request while the others keep landing ("now jazz, then
    ✗" in the demo).
  - The producer keeps typing, riding dials and pressing switches throughout; the music never stops.
  - **The UI is non-blocking.** The producer is almost never locked out while waiting for generation. A card whose
    work is still coming shows it (dashed border, italic state) but locks nothing. The only times the chat input
    is disabled (`takedo/page/TakeDoPanel.tsx`): until the session's way of working is picked at the start, and while
    the connection to the backend is down. Contrast chat assistants, where the next message waits for the current
    reply.
  - **Caveat:** the Team Lead's own planning turns are queued one at a time (`takedo/backend/src/captain.ts`, its
    turn queue). The work overlaps; the planning of each request doesn't.
  - **Theory:** Norman's action cycle assumes one action, its evaluation, then the next. TakeDo runs several cycles
    over each other, which gives the gulf of evaluation a new problem: which change made the sound you just heard?
    Cards that each own their changes are the system's answer, an incomplete one (weakness 2).
  - **Metaphor:** a real producer talks over a band that's still playing; they don't wait for each player to finish.
- **It doesn't prescribe a workflow.** TakeDo can come in at any point of an existing way of working, and at several
  points in the same one. (The producer's point, 2026-12-10: missing from many of the papers reviewed in the course.)
  - **Any stage of a song.** It works on whatever openDAW project is open: a near-empty sketch, an imported piece
    (`demo_bach.odb`), a finished arrangement to remix or mix. The session's mode (Compose or Perform, picked at the
    start) changes how it acts, not which stage it serves: writing in the studio, or performing live.
  - **In and out at will.** openDAW stays fully usable underneath. The producer can edit by hand, ask TakeDo, then
    go back to the hand, in any order, in one session. Nothing has to be done "in TakeDo" first.
  - **Its output is the tool's own data.** Every change is ordinary openDAW project data, so what comes out goes on
    through the producer's usual steps (keep editing, export the `.odb`) without a hand-off from a separate tool.
  - **Contrast with the readings.** Many of the systems reviewed are standalone environments built for one stage
    of a task, with their own representation: Luminate (ideation, through generated dimensions), Sensecape
    (exploring and making sense, on a canvas), VISAR (planning argumentative writing), TaleBrush (story generation
    with a sketched curve). They work well for their stage, but the user has to adopt their workflow to get the
    benefit. (Check each one's framing before writing this up; some may say they plug into existing tools.)
  - **Closer precedents:** DirectGPT and Stylette act on an existing artifact (text, code, vector images; a web
    page's CSS). Maes (Shneiderman & Maes 1997): an agent isn't a substitute for a good interface, and "users still
    need to be able to bypass the agent". Textoshop borrows a familiar workflow by analogy ("rethink existing
    workflows, while capitalizing on familiar features"), but is still a new tool.
  - **Theory:** this is what keeping direct manipulation underneath buys beyond control: the agents are an
    *addition* to the producer's instrument, not a replacement for it, so adoption costs nothing up front.
  - **Caveat:** it is tied to one DAW, openDAW. The approach should carry over to any tool with a scriptable
    project model, but a producer working in another DAW today can't use it.

#### Weaknesses to state honestly
1. **"Continuous" only holds for requests the system already covers.** The fast paths are fast because templates
   and code were written ahead of time. A request outside them goes to a worker and takes 30 s or more: back to
   turn-taking. The gulf of execution is narrow only for familiar requests. An insightful limitation, not an
   obvious one.
2. **The gulf of evaluation is underdeveloped.** Cards show what was asked, but the agents can't hear what they did.
   Dials that do nothing and members failing without saying so have been the top bugs: an evaluation-gulf problem.
   Overlapping requests make it harder: with several changes landing at once, it's hard to tell which one made a
   sound, and cards only say what each request asked for.
3. **All the evidence comes from one person, who is also the designer.** Fine for this report, but it should drive
   Planned Evaluation, which should test the claim about breadth across user groups. Whether the stored taste
   carries over beyond demo_bach is untested.
4. **The team metaphor has limits.** Not the core, but it does work: it says who to address and who owns each
   change. Its limit: real session players push back and suggest ideas; these agents only comply.

#### Move to Future Work
- **The distributed control surface** (mood board, crowds on a stream, a play cued by video). The API makes it
  plausible, but it's untested, and it raises a problem the change bus doesn't solve yet: whose intent wins when
  several *humans* hold controls?
- **Releasing an artist's sensibility as a knowledge base.** A striking idea for the conclusion's broader impact,
  not a claim.

#### A possible thesis
> Generative AI is most useful in creative tools when it acts on an open, editable artifact during the work, not when it produces a closed one. Routing each request through code, then a fast model, then an agent keeps the loop continuous. Turning each request into a reversible change with its own controls keeps the user in direct control. Together they open producing to people who can describe what they want but can't operate the tool, and let those who can operate it do more than their hands allow.
