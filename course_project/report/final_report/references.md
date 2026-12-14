# References for the final report

Every reference the report might use, grouped by the point it supports, with the passages worth reading.

**Where this comes from:**
- `references.bib` (72 entries: the proposal's 42, Coding2Anything, and 29 added on 2026-12-11 from Crossref and
  arXiv metadata). Every reference below has its bib key.
- `../class_readings.md`: the course readings mapped to TakeDo, with quotes **checked word for word** against each
  paper's full text (arXiv or author copy). Its links to open copies are at the end of that file.
- `../report_notes.md` and `../outline.md`: where each point is argued.
- `../../project_proposal/outline.md`: how the proposal used the music references.

**Quote status:** "checked" means checked word for word against the paper's text (in `class_readings.md`, or here
on 2026-12-11). "OCR" means read from a scan by OCR: the words are right, but check punctuation and hyphenation
before quoting. "Book version" means a different edition of the text from the one cited. Entries with no quote
have none collected yet.

---

## 1. The interaction theories (the report's backbone)

The assignment wants deep engagement with one theory, more than passing mention of several. Direct manipulation
and the gulfs are the strongest fit (see "Missing from My take" in `../outline.md`).

### Direct manipulation and the gulfs

**Hutchins, Hollan & Norman 1985, "Direct Manipulation Interfaces"** · `hutchins1985direct`
- The source for semantic and articulatory distance, and for the gulfs of execution and evaluation.
- *Human-Computer Interaction* 1(4), pp. 311–338. Quotes are **OCR** of the course scan
  (https://perso.lisn.upsaclay.fr/mbl/ENS/FONDIHM/2013/papers/Hutchins-HCI-85.pdf); pages are the journal's.
- **The gulfs (p. 318):** "The gulf of execution is bridged by making the commands and mechanisms of the system
  match the thoughts and goals of the user. The gulf of evaluation is bridged by making the output displays present
  a good conceptual model of the system that is readily perceived, interpreted, and evaluated. The goal in both
  cases is to minimize cognitive effort."
- **Directness (p. 318):** "the feeling of directness is inversely proportional to the amount of cognitive effort
  it takes to manipulate and evaluate a system"
- **Direct engagement (p. 318):** "the qualitative feeling that one is directly engaged with control of the
  objects— not with the programs, not with the computer, but with the semantic objects of our goals and
  intentions."
- **Direct engagement (p. 332):** "Here there is a feeling of involvement directly with a world of objects rather
  than of communication with an intermediary."
  - **Use:** the central tension: an agent team *is* an intermediary. The report's answer: the agents act on the
    project itself, and the controls they build give the engagement back.
- **The two distances (p. 322):** "Semantic distance reflects the relationship between the user intentions and the
  meaning of expressions in the interface languages both for input and output. Articulatory distance reflects the
  relationship between the physical form of an expression in the interaction language and its meaning, again,
  both for input and output."
- **Semantic distance (p. 321):** "(1) Is it possible to say what one wants to say in this language? That is, does
  the language support the user's conception of the task domain? … (2) Can the things of interest be said
  concisely?"
- **Expertise is not directness (p. 327):** "Automatization does not reduce the semantic distance that must be
  spanned; the gulfs between a user's intentions and the interface must still be bridged by the user."
  - **Use:** an expert's fluency with a DAW hides the distance; a newcomer faces all of it. Backs the breadth claim.
- **A musical example, on virtuosity (pp. 328–329):** "A piano's keyboard is more semantically direct than the
  violin's strings and bow for the simple task of producing notes. … However, when the task is playing a musical
  piece well rather than simply producing notes, the directness of the interfaces can change." And: "an analysis
  of the nature of the task being performed is essential in determining the semantic directness of an interface."
  - **Use:** directness depends on the task. For "make the chorus lift", a DAW's faders are the piano: direct for one
    value, indirect for the musical intent. A strong, on-topic opening for the theory section.
- **Problems with direct manipulation (pp. 335–336):** "not all things should be done directly. For example, a
  repetitive operation is probably best done via a script, that is, through a symbolic description of the tasks
  that are to be accomplished."
  - **Use:** the theory's own authors make room for TakeDo's scripts and code paths.
- **(p. 336):** "Direct manipulation interfaces have problems with accuracy, for the notion of mimetic action puts
  the responsibility on the user to control actions with precision, a responsibility that is sometimes best
  handled through the intelligence of the system and sometimes best communicated symbolically."
- **(p. 336), the deepest limit:** "if we restrict ourselves to only building an interface that allows us to do
  things we can already do and to think in ways we already think, we will miss the most exciting potential of new
  technology: to provide new ways to think of and to interact with a domain."
  - **Use:** for "enlarging what DAW users can do", and for the limits of the theory, which the assignment asks for.
- **(p. 336):** "There are surely instances when one might wisely trade off directness for generality, or for more
  facile ways of saying abstract things."
- **(p. 336):** "It is important not to equate directness with ease of use."

**Shneiderman 1983, "Direct Manipulation: A Step Beyond Programming Languages"** · `shneiderman1983direct`
- *IEEE Computer* 16(8), pp. 57–69. **Checked** against the PDF in `../referenced_papers/` (2026-12-14). The three
  principles and the benefits are listed together, around p. 64 (check the page in the PDF):
  - "Continuous representation of the object of interest."
  - "Physical actions (movement and selection by mouse, joystick, touch screen, etc.) or labeled button presses
    instead of complex syntax."
  - "Rapid, incremental, reversible operations whose impact on the object of interest is immediately visible."
  - Benefits: "Novices can learn basic functionality quickly, usually through a demonstration by a more experienced
    user." "Experts can work extremely rapidly to carry out a wide range of tasks, even defining new functions and
    features."
- **Checked (on display editors, p. 58, check):** "This easy reversibility reduces user anxiety about making mistakes
  or destroying a file."
- **Use:** argue each principle against the system: reversible (✗ on a card, undo), visible (edits are ordinary
  project data, cards), incremental (per bar, ahead of the playhead), rapid (code first, then Jev, then agents).
- **Also look at:** his claim that direct manipulation serves novices and experts alike. It backs the "opening up
  who can produce, and enlarging what DAW users can do" section.

**Norman 1986, "Cognitive Engineering"** · `norman1986cognitive`
- In Norman & Draper (eds.), *User Centered System Design*, pp. 31–61: the source of the seven stages of action. The
  outline uses the action cycle (one action, its evaluation, then the next) to discuss many changes in flight.
- **Checked** against the PDF in `../referenced_papers/` (2026-12-14). Pages are the book's; check the exact page.
- **The seven stages (Fig. 3.3):** establishing the goal; forming the intention; specifying the action sequence;
  executing the action; perceiving the system state; interpreting the state; evaluating the system state with
  respect to the goals.
- **Bridging the gulf of evaluation (pp. 40–41):** "Evaluation requires comparing the interpretation of system state
  with the original goals and intentions."
- **Delay (p. 41):** "if the change in system state does not occur immediately following the execution of the action
  sequence, the resulting delay can severely impede the process of evaluation, for the user may no longer remember
  the details of the intentions or the action sequence."
  - **Use:** the continuity argument: a turn-based assistant delays evaluation on every request.
- **Not a strict sequence (pp. 41–42):** "Real activity does not progress as a simple sequence of stages. Stages
  appear out of order, some may be skipped, some repeated." And on monitoring "a complex, ongoing operation", the
  person works reactively, "responding to events, as opposed to starting with goals and intentions."
  - **Use:** Norman anticipated overlap; what he didn't name is attribution: which of several agents' changes made
    what you hear.

### Delegation and direct manipulation together

**Shneiderman & Maes 1997, "Direct Manipulation vs. Interface Agents"** · `shneiderman1997direct`
- **Checked (Maes):** "agents are not an alternative for direct manipulation. A lot of conferences and magazines
  pitch agents against direct manipulation. They are actually complementary metaphors. Whenever you have an agent
  interface, typically you also need a very good application interface because an agent is not a substitute for an
  interface."
- **Checked (Maes):** "Users still need to be able to bypass the agent if they want to do that."
- **Checked (Shneiderman, the counter-position):** "Our goal is to create environments where users comprehend the
  display, where they feel in control, where the system is predictable, and where they are willing to take
  responsibility for their actions. To me, responsibility will be the central issues in this debate."
- **Use:** Maes for the agents on top of an unchanged openDAW and for workflow fit; Shneiderman for Limitations
  (predictability of agents editing ahead of the playhead; his criticism of the "anthropomorphic vision" of agents
  bears on the team members presented as people).

**Beaudouin-Lafon 2000, "Instrumental Interaction"** · `beaudouinlafon2000instrumental`
- **Checked:** "an interaction instrument is the reification of one or more commands. For example, a scrollbar is
  the reification of the command that scrolls a document."
- **Checked:** "The temporal offset is the time difference between the physical action on the instrument and the
  response of the object."
- **Use:** a control built for a request is an instrument that reifies a direction. *Temporal offset* names the
  three speeds (code at once, Jev on the next bar, an agent in a phrase or more) and predicts that a longer offset
  means more indirection.

### Mixed initiative

**Horvitz 1999, "Principles of Mixed-Initiative User Interfaces"** · `horvitz1999principles`
- **Checked** against the PDF in `../referenced_papers/` (2026-12-14); the principles span pp. 159–160.
- (4) "Inferring ideal action in light of costs, benefits, and uncertainties."
- (6) "providing efficient means by which users can directly invoke or terminate the automated services."
- (7) "Designs for services and alerts should be undertaken with an eye to minimizing the cost of poor guesses,
  including appropriate timing out and natural gestures for rejecting attempts at service."
- (8) "A preference for "doing less" but doing it correctly under uncertainty can provide user's with a valuable
  advance towards a solution and minimize the need for costly undoing or backtracking."
- (1) "It is important to provide automated services that provide genuine value over solutions attainable with
  direct manipulation."
- **Use:** TakeDo follows (6) and (7) (✗ as one gesture; changes timed to the bar) and departs from (8): it acts at
  once, because its undo is cheap (✗ glides back without stopping the music).
- **Use:** reversibility (✗ even halfway) lowers the cost of a wrong guess, so TakeDo can act at lower
  confidence. If "mixed-initiative" goes in the subtitle, this needs real engagement (and an account of what the
  agents do on their own initiative).

**Amershi et al. 2019, "Guidelines for Human-AI Interaction"** · `amershi2019guidelines`
- 18 guidelines. **Look at:** "support efficient dismissal", "support efficient correction", "make clear what the
  system can do", "learn from user behavior", "show contextually relevant information". A compact checklist for
  the System or Limitations section.

### Interface metaphor

**Neale & Carroll 1997, "The Role of Metaphors in User Interface Design"** · `neale1997metaphors`
- Cited in the proposal for the producer and session team. No open copy found (course PDF only); quote it from your
  copy.
- **Look at:** mismatches between metaphor and system, and how they mislead. TakeDo's: real session players push
  back and suggest ideas; the agents mostly comply.

**Carroll, Mack & Kellogg 1988, "Interface Metaphors and User Interface Design"** · `carroll1988metaphors`
- The earlier version; the proposal outline cited it for the conductor metaphor. Use one of the two.

**Masson et al. 2025, Textoshop** (CHI '25) · `masson2025textoshop`
- **Checked:** "our work highlights the potential of interaction analogies to rethink existing workflows, while
  capitalizing on familiar features."
- **Checked:** "we aim to (1) capitalize on solutions that have been proven to work well and (2) offer solutions
  most users are already familiar with."
- **Use:** a companion citation for the metaphor (Université de Montréal co-author), and a contrast for workflow
  fit: it borrows a familiar workflow but is still a new tool.

**Shen et al. 2026, Texterial** (CHI '26) · `shen2026texterial`
- **Checked:** "material metaphors shift mental models and bridge gulfs of envisioning, execution, and evaluation
  in LLM-mediated writing."
- **Use:** a metaphor changes what users expect the system can do; ties the metaphor to the gulfs.

### Demonstration

**Myers 1992, "Demonstrational Interfaces: A Step Beyond Direct Manipulation"** · `myers1992demonstrational`
- *IEEE Computer* 25(8), pp. 61–73. Cited in the proposal for direct edits as demonstrations. No open copy of the
  article found. The quotes below are the **book version**: chapter 26 of *Watch What I Do* (`cypher1993watch`,
  pp. 485–512), https://acypher.com/wwid/Chapters/26Demonstrational.html, read by an agent (no page numbers in the
  HTML). Cite the chapter, or check them against the article.
- **Definition (Introduction):** "Demonstrational interfaces allow the user to perform actions on concrete example
  objects" (continues "…while constructing an abstract program").
- **Inference (Definitions):** "the system guesses the generalization from the examples using heuristics"
- **Feedback (Feedback in Demonstrational Interfaces):** "how to inform the users of the inferences made by the
  system, so they can verify and correct the inferences"
- **Problems (Problems with Demonstrational Interfaces):** "any system that guesses will sometimes be wrong"; "the
  system must provide appropriate feedback to the user about what it is doing"; "Third, users may be uncomfortable
  with an interface that may occasionally do the wrong thing."
- **Human factors (on Eager):** "users were nervous to let the system go ahead and do the rest of the iterations"
- **Use:** "vary the crunch like I did" is a demonstration, and TakeDo does something similar rather than a replay.
  Myers's problems (wrong guesses, feedback on what was inferred) are TakeDo's too; the card's reply is the
  feedback.

**Cypher (ed.) 1993, *Watch What I Do: Programming by Demonstration*** · `cypher1993watch`
- The book context for Myers. Optional.

**Chung & Kreminski 2024, Patchview** (UIST '24) · `chung2024patchview`
- **Checked:** "When the user disagrees with the LLM's visualization and generation, they can correct those by
  repositioning the element. These corrections can be used to align the LLM's future behaviors to the user's
  perception."
- **Use:** a recent, verifiable example of corrections as demonstrations; also fits "learn from corrections only"
  and the judging-instead-of-generating point.

---

## 2. Language plus direct manipulation (Related Work)

**Masson et al. 2024, DirectGPT** · `masson2024directgpt`
- **Checked:** "continuous representation of generated objects of interest; reuse of prompt syntax in a toolbar of
  commands; manipulable outputs to compose or control the effect of prompts; and undo mechanisms."
- **Checked:** "A study shows participants were 50% faster and relied on 50% fewer and 72% shorter prompts to edit
  text, code, and vector images compared to baseline ChatGPT."
- **Use:** the nearest precedent for applying direct manipulation principles to an LLM; a model for the Planned
  Evaluation (task time, prompt count and length against a chat baseline).

**Kim et al. 2022, Stylette** · `kim2022stylette`
- **Checked:** "end-users lack the knowledge needed to translate high-level styling goals into low-level code
  edits."
- **Checked (a warning):** "As participants acquired more knowledge with Stylette, however, natural language
  interaction limited their productivity as they could not apply this knowledge to directly make changes
  themselves. These insights suggest a need for a hybrid approach"
- **Use:** the gap TakeDo addresses; and for Limitations and Planned Evaluation, language may cost experts effort,
  so record DAW experience.

**Riche et al. 2025, AI-Instruments** · `riche2025aiinstruments`
- **Checked:** "(1) Reification of user-intent as reusable direct-manipulation instruments; (2) Reflection of
  multiple interpretations of ambiguous user-intents (Reflection-in-intent) as well as the range of AI-model
  responses (Reflection-in-response) to inform design "moves" towards a desired result; and (3) Grounding to
  instantiate an instrument from an example, result, or extrapolation directly from another instrument."
- **Use:** the closest precedent for controls built for each request; grounding from an example matches
  demonstrations.

**Vaithilingam et al. 2024, DynaVis** (CHI '24) · `vaithilingam2024dynavis`
- **Checked:** "As the user describes an editing task in natural language, DynaVis performs the edit and
  synthesizes a persistent widget that the user can interact with to make further modifications. Study
  participants (n=24) preferred DynaVis over the NLI-only interface citing ease of further edits and editing
  confidence due to immediate visual feedback."
- **Use:** evidence that a request turned into a lasting control beats chat alone; a study design to borrow.

**Zhang et al. 2026, From Words to Widgets (Malleable Prompting)** (UIST '26) · `zhang2026widgets`
- **Checked:** "It reifies preference expressions in natural language prompts into GUI widgets (e.g., sliders,
  dropdowns, and toggles) that users can directly configure to steer generation … Malleable Prompting helps
  participants achieve target preferences more precisely and is perceived as more controllable and transparent
  than natural language prompting alone."
- **Checked:** "Even when users do have a preference, it is still difficult for them to align model output with
  their expectations for the degree to which that preference is expressed, relying on vague modifiers ('more
  concise,' 'not that concise') to communicate subtle adjustments."
- **Checked:** "as specified preferences accumulate across turns, the linear chat history grows long and unwieldy
  to navigate."
- **Use:** dials for degree ("a bit more jazzy"); cards that last instead of a chat log.

**Li et al. 2026, Spatula** (UIST '26) · `li2026spatula`
- **Checked:** "a system for generating on-demand, in-situ attribute control interfaces for motion graphics …
  along four dimensions : (a) discoverability via context-aware in-situ hints, (b) scope control for semantically
  coordinated manipulation, (c) multi-resolution adjustment for varying precision, and (d) proactive attribute
  space expansion."
- **Use:** the nearest precedent in a time-based medium; its four dimensions are a checklist for TakeDo's controls.

**Angert et al. 2023, Spellburst** (UIST '23) · `angert2023spellburst`
- **Checked:** "When producing digital artwork, artists usually begin with a high-level semantic construct such as
  a 'stained glass filter' and programmatically implement it by varying code parameters such as shape, color,
  lines, and opacity to produce visually appealing results. Based on interviews with artists, it can be effortful
  to translate semantic constructs to program syntax"
- **Use:** the same gap in creative coding; it switches "seamlessly … between semantic and syntactic exploration".

**Shi et al. 2025, Brickify** (CHI '25) · `shi2025brickify`
- **Checked:** "Expressing design intent using natural language prompts requires designers to verbalize the
  ambiguous visual details concisely, which can be challenging or even impossible."

**Chung & Adar 2023, PromptPaint** (UIST '23) · `chung2023promptpaint`
- **Checked:** "For concepts that are difficult to describe through language, users may struggle to create
  prompts."
- **Use (with Brickify):** language alone isn't enough for perceptual qualities; sound is one. The case for
  controls, hand gestures and direct edits alongside the notes.

**Bourgault, Wei, Jacobs & Kazi 2025, "Narrative Motion Blocks: Combining Direct Manipulation and Natural Language
Interactions for Animation Creation"** (DIS '25, pp. 1366–1386) · `bourgault2025motionblocks`
- **Checked** against the PDF in `../referenced_papers/` (2026-12-14). The system is AniMate.
- **Abstract:** narrative motion blocks are "clip-like components located on a timeline that let animators specify
  animated behaviors with a combination of textual and manual input." "focusing on intermediate-level actions
  provides a common representation for animators to work across both interaction modalities."
- **How it works (Fig. 1):** a block plus a phrase ("roll tomato") yields generated sliders; dragging an object
  along a path creates a block (a demonstration); more language adds more controls.
- **Discussion (§7.2):** "identifying one or multiple dimensions that can be represented and controlled manually to
  constrain the LLM's outcome could help designers integrate natural language as an interaction modality in other
  contexts."
- **Evaluation:** three professional animators; the per-block parameters were "effective for focusing on one action
  at a time", but needed explanations and better organisation.
- **Use:** the closest design in the syllabus. Difference: blocks are authored with the animation stopped; TakeDo's
  directions are created, steered and reverted during playback, several at once.

---

## 3. Steering during the process, not between turns

The heart of "continuous", "many changes in flight" and "the UI never blocks".

**Chung et al. 2022, TaleBrush** (CHI '22) · `chung2022talebrush`
- **Checked:** "Existing systems often leverage simple turn-taking between the writer and the AI in story
  development. However, writers remain unsupported in intuitively understanding the AI's actions or steering the
  iterative generation."
- **Checked (Fig. 1):** "The 𝑥 position of the sketched line indicates the chronological position in the story …
  The 𝑦 position shows how good or bad the protagonist's fortune should be … The width of the line indicates the
  possible variance"
- **Checked (a warning):** "when there is a series of granular controls (e.g., sliders), specifying them can be
  cumbersome (e.g., inputting multiple numerical control values)."
- **Use:** the turn-taking critique in another medium; a drawn intent curve over the song as future work; a
  caution against cards full of sliders.

**Chung & Adar 2023, PromptPaint** (above)
- **Checked:** "PromptPaint also allows for gradual shaping of the artifact by allowing 1) changing of prompts
  during generation … not many approaches have looked at how to allow users to intervene during generation."

**Wang et al. 2026, Script2Screen** (IUI '26; arXiv 2025) · `wang2026script2screen`
- **Checked:** "This real-time adjustment feature empowers writers to experiment with different delivery styles
  and immediately hear how those changes affect the performance."

**Tilekbay et al. 2024, ExpressEdit** (IUI '24) · `tilekbay2024expressedit`
- **Checked:** "extracting three types of references from the multimodal edit command: (1) temporal location
  (e.g., 'whenever a display appears'), (2) spatial location within the frame (e.g., 'towards the display'), and
  (3) references to edit operations and their parameters (e.g., 'slow zoom in')"
- **Use:** a scheme for producer notes in a time-based medium (where in the song, which part, what operation).

**Suh et al. 2023, Sensecape** (UIST '23) · `suh2023sensecape`
- **Checked:** "current interfaces for interacting with LLMs are generally linear to support conversational
  interaction."
- **Use:** against chat as the only view; also a contrast for workflow fit (a standalone canvas for one stage).
  The assignment names Sensecape as a model for using screenshots.

**Zhang et al. 2023, VISAR** (UIST '23) · `zhang2023visar`
- **Checked:** "this approach often neglects implicit writing context and user intent, lacks support for user
  control and autonomy"

**Peng, Koch & Mackay 2025, FusAIn** (CHI '25) · `peng2025fusain`
- Pen-based composition of generative AI visual prompts. Not read (no open copy).
- The authors' 2026 follow-up, `peng2026practitioners` (arXiv 2603.03074, a CHI 2026 workshop paper), argues that
  "alignment is a dynamic negotiation, with AI adopting proactive or reactive roles". Relevant if mixed initiative
  becomes a main theory.

---

## 4. AI that acts on the tool and an editable artifact, not on a closed output

**Wang et al. 2026, Coding2Anything: Code as an Interface for Generation** · `wang2026coding2anything`
- A survey (arXiv 2612.11844). Notes in `../report_notes.md`. Quotes **checked** against the PDF (v2) on
  2026-12-11.
- §5.4.3 "Editing an existing project": "A digital audio workstation stores track identities, routing, effects,
  and automation."
- §1.3, claim 2: "Editable programs can improve performance across revisions. When a program records the
  dependencies affected by an edit, the agent can change the relevant part and rerun the checks that still
  matter."
- §5 introduction: "Nearly every application in this chapter already has tools for producing its outputs. What
  changes with a coding agent is who can compose those tools into a procedure."
- §5.4.2: "Changing the graph also changes how later effects interact, so the author must hear the result of the
  new routing."
- §6.2 "From Generating Artifacts to Generating Production Processes": "When code specifies how an artifact is
  made, one generation can yield a workflow for subsequent tasks." And: "As more production steps can be organized
  through code, the speed at which models generate and revise usable code may become a bottleneck for overall
  productivity."
- §6.4: "A model writes or revises high-level logic when needed, while an engine, controller, renderer, or
  scientific tool executes it at the appropriate timescale." Its game example: "a coding agent could extend local
  rules during play while the engine continues to handle real-time interaction and physics."
- §7: "In each case, the model writes and revises the logic, while the downstream tools execute it at their own
  timescales."
- **Use:** recent backing for controlling the tools, and for the split of timescales that TakeDo's three speeds
  make concrete (models plan; code and openDAW run it in time). Where TakeDo goes further: it already runs during
  playback, with the human steering continuously rather than approving. The survey names this only as a future
  direction.

**Elkins et al. 2025, DAWZY** · `elkins2025dawzy`
- Text and voice requests become reversible edits in a DAW (REAPER). The closest system; the proposal's contrast:
  "each request becomes an isolated edit made between playbacks."
- **Look at:** how a request is handled (one at a time, in chat), its undo, its evaluation.

**Zhang et al. 2023, Loop Copilot** · `zhang2023loopcopilot`
- An LLM "conducting" an ensemble of AI models for music generation and iterative editing. **Contrast:** its
  ensemble generates audio rather than acting on an existing project; turn-based.

**Michelle 2026, openDAW** · `michelle2026opendaw`
- The DAW TakeDo runs on: open source, web-based, project state scriptable from the page.

---

## 5. Music: the gap and the field

### Expressive intent versus technical parameters

**Porcello 2004, "Speaking of Sound"** · `porcello2004speaking` · *checked against the PDF*
- Engineers are trained to translate musicians' words into technical moves. p. 739: "If, for example, a guitarist
  tells an engineer that her sound is too 'thin', the engineer must be able to translate that spatial metaphor …
  Take away some 800–1100s (Hz), add some 150–300s, and retranslate into a spatial metaphor: the guitar now sounds
  more 'full'." p. 747: codified terms, "'boxy' referring quite specifically to an overabundance of sounds around
  250–500 Hz". pp. 746–747: five strategies for talking about sound: singing/vocables, lexical onomatopoeia, pure
  metaphor, association (citing other recordings), evaluation. **Use:** Introduction (studio talk); association
  and singing are precedents for directions by reference and by demonstration.

**Cartwright & Pardo 2013, Social-EQ** · `cartwright2013socialeq`
**Stables et al. 2014, SAFE** · `stables2014safe`
**Seetharaman & Pardo 2016, Audealize** · `seetharaman2016audealize`
- Crowdsourced maps from descriptive words ("warm", "bright") to effect settings. **Use:** evidence that
  producers think in perceptual words; precedent for TakeDo's word-to-settings knowledge (the knowledge base's
  kind 1, "the producer's words map to facts"). Each does one kind of adjustment, outside playback.

**Chu et al. 2025, Text2FX** · `chu2025text2fx`
**Doh et al. 2025, "Can LLMs Predict Audio Effects Parameters from Natural Language?"** · `doh2025llm`
- Text to effect parameters (CLAP embeddings; LLMs). **Look at:** Text2FX's listener evaluation (the proposal
  planned to follow it for checking that a recipe sounds like its word).

**De Man, Reiss & Stables 2017, "Ten Years of Automatic Mixing"** · `deman2017ten`
**De Man, Stables & Reiss 2019, *Intelligent Music Production*** · `deman2019intelligent`
- Automatic mixing sets levels across tracks; one kind of adjustment, no direction from the user during playback.

**Apple 2024, Logic Pro AI features** · `apple2024logic`
- Commercial context (session players, stem splitting). Use in the Introduction if you want an industry example.

### Text-to-music generation (the closed-artifact contrast)

**Copet et al. 2023, MusicGen** · `copet2023musicgen`
- Representative controllable text-to-music model; output is audio. Suno is a footnote in the proposal.

**Hammad et al. 2025, "It's More of a Vibe I'm Going For"** · `hammad2025vibe`
- Designing text-to-music interfaces for video creators. **Look at:** how users describe music ("vibe") and what
  they can't adjust after generation. Supports the breadth claim (non-musicians want music) and the closed-artifact
  critique.

**Yakura & Goto 2023, IteraTTA** · `yakura2023iteratta`
- Exploring prompts and audio priors in text-to-audio music generation; iteration over generations, not edits to
  a project.

**Louie et al. 2020, Novice-AI Music Co-Creation via AI-Steering Tools** · `louie2020novice`
- Steering tools for a generative model help novices feel ownership and agency. **Use:** breadth of users
  (novices), and steering versus one-shot generation. The proposal outline cited it for non-technical musicians
  lacking the vocabulary.

### Real-time control, conducting and mapping

**Mathews 1991, Radio Baton and Conductor Program** · `mathews1991radio`
- Shaping tempo and dynamics of a stored score as it plays, through fixed mappings. Cited in the proposal.

**Borchers et al. 2004, Personal Orchestra** · `borchers2004personal`
**Marrin & Picard 1998, Conductor's Jacket** · `marrin1998conductor`
**Micallef Grimaud & Eerola, EmoteControl** · `micallef2021emotecontrol`
- Real-time expressive control of music (conducting; emotion). Precedents for "live" direction; fixed mappings.

**Hunt, Wanderley & Paradis 2003, "The Importance of Parameter Mapping"** · `hunt2003mapping`
- One-to-one versus many-to-many mappings. **Use:** a control built for a request is a many-to-many mapping chosen
  by the model (the DnB dial moves parts, sounds, tempo).

**Wessel & Wright 2001, "Intimate Musical Control of Computers"** · `wessel2001intimate`
- About 10 ms for an audible response to a gesture. **Use:** why a model can't sit in the hand's loop, so the
  generated controls run in code (the three speeds).

**Fiebrink 2011, Wekinator thesis** · `fiebrink2011realtime`
- Mappings learned from examples, fixed during performance. Contrast with demonstrations that change the agents'
  behaviour during the session.

**Cavez et al. 2025, EuterPen** · `cavez2025euterpen`
- Pen-based score writing (CHI 2025). A music HCI system for composition; a contrast in input modality.

### Gesture (only if hand control or future gesture input is discussed)

**Godøy & Leman (eds.) 2010, *Musical Gestures*** · `godoy2010musical`
**Zhang et al. 2020, MediaPipe Hands** · `zhang2020mediapipe`
**Bolt 1980, "Put-That-There"** · `bolt1980put`
- Bolt is also the classic citation for combining speech with pointing: useful for future work on multimodal
  direction ("make *this* part like *that*").

---

## 6. Fast and slow paths (the three speeds)

**Kahneman 2011, *Thinking, Fast and Slow*** · `kahneman2011thinking`
**Figure AI 2025, Helix** · `figure2025helix`
- The proposal's analogy for a slow planner paired with a fast policy. Optional; the report can argue the three
  speeds from Wessel & Wright and Beaudouin-Lafon's temporal offset instead.

**TypeSafe 2026, System One and Jev** · `typesafe2026systemone`
- The fast model behind the knowledge route and the fast path. Cite where the System section describes Jev.

---

## 7. Readings that challenge the design (for Limitations and Planned Evaluation)

**Zamfirescu-Pereira et al. 2023, Why Johnny Can't Prompt** (CHI '23) · `zamfirescupereira2023johnny`
- **Checked:** "Expectations stemming from human-to-human instructional experiences, and a tendency to
  overgeneralize, were barriers to effective prompt design."
- **Checked:** "A number of participants made assumptions about the kinds of instructions LLMs respond well to
  after just one attempt with a particular prompt design, once again overgeneralizing from a single (typically
  negative) example. Very few participants attempted rephrasing of statements, as participants seemed inclined to
  infer a lack of ability"
- **Use:** the producer and session team metaphor invites exactly these human-to-human expectations. For the study:
  log whether people rephrase after a failure.

**Subramonyam et al. 2024, Bridging the Gulf of Envisioning** (CHI '24) · `subramonyam2024envisioning`
- **Checked:** "three misalignments on not knowing: (1) what the task should be, (2) how to instruct the LLM to do
  the task, and (3) what to expect for the LLM's output in meeting the goal."
- **Use:** extends the gulfs to LLMs; (3) is hearing on the next bar what "looser" did.

**Liu et al. 2023, "What It Wants Me To Say"** (CHI '23) · `liu2023wants`
- **Checked:** "only a small portion of the infinite space of naturalistic utterances is effective at guiding code
  generation. For non-expert end-user programmers, learning this is the challenge of abstraction matching."
- **Use:** requests outside the fast paths fall back to slow agents; the remedy is replies that say what was done in
  the system's own terms.

**Kim et al. 2024, Users' Dissatisfaction with ChatGPT Responses** (IUI '24) · `kim2024dissatisfaction`
- **Checked:** "users most frequently experience dissatisfaction when ChatGPT fails to grasp their intentions …
  even when using tactics, 72% of dissatisfaction remained unresolved. Moreover, we found that users with low
  knowledge of LLMs tend to face more dissatisfaction on accuracy while they often put minimal effort in
  addressing dissatisfaction."
- **Use:** a risk for the breadth claim: newcomers may not correct a misread note, and corrections are what teach
  the system.

**Zhang et al. 2024, VRCopilot** (UIST '24) · `zhang2024vrcopilot`
- **Checked:** "We found that scaffolded creation using wireframes enhanced the user agency compared to automatic
  creation. We also found that manual creation via multimodal specification offers the highest sense of creativity
  and agency."
- **Use:** the most automatic path (a whole style applied by code) may cost the most agency; a variable to measure.

**Suh et al. 2024, Luminate** (CHI '24) · `suh2024luminate`
- **Checked:** "current interaction paradigms fall short, guiding users towards rapid convergence on a limited set
  of ideas"
- **Checked (Fig. 1):** "users' prompt triggers (c1) generation of dimensions and subsequently the (c2) generation
  of responses using the dimensions from the previous step."

**Lin et al. 2025, Inkspire** (CHI '25) · `lin2025inkspire`
- **Checked:** "It is difficult to directly build on generated designs—they appear 'too complete', potentially
  leading to fixation."
- **Use (with Luminate):** style templates risk stock, "too complete" results; the reason a style change comes
  with controls, not only an apply.

**Yen et al. 2025, Code Shaping** (CHI '25) · `yen2025codeshaping`
- **Checked (§4.4.4):** "The primary challenge was the ambiguity of participants' sketches. For example, arrows
  were used inconsistently, sometimes indicating context [P1] and other times denoting targets of changes [P4]"
- **Use:** producer vocabulary is just as ambiguous ("space" can mean reverb, fewer parts or panning).

---

## 8. Workflow fit (contrasts)

For "It doesn't prescribe a workflow" in `../outline.md`. The standalone systems below are each built for one stage
with their own representation. **Before writing this up, check each paper's own framing**; some may say they fit
into existing tools.
- Luminate (ideation, generated dimensions), Sensecape (exploration and sensemaking on a canvas), VISAR (planning
  argumentative writing), TaleBrush (story generation with a sketched curve): all above.
- Closer precedents that act on an existing artifact: DirectGPT, Stylette, DAWZY, Coding2Anything (above).
- Maes's "bypass the agent" (above) as the principle.

---

## 9. Breadth of users and speech input

- Louie et al. 2020 (novices), Hammad et al. 2025 (video creators), Seetharaman & Pardo 2016: above.
- Kim et al. 2024 and Why Johnny Can't Prompt: the risk for newcomers, above.

**Aghel Manesh et al. 2024, How People Prompt to Create Interactive VR Scenes** (DIS '24) · `aghelmanesh2024vrprompt`
- **Checked:** "(1) they should have an embodied knowledge of the environment; (2) they should understand embodied
  prompts by users; (3) they should recall previous states of the scene and the conversation, and that (4) they
  should have a commonsense understanding of objects in the scene."

**He et al. 2026, Reference-Based Manipulation** (UIST '26) · `he2026reference`
- **Checked:** "we formalize a framework that decomposes spatial references into three core components—Source,
  Anchor, and Frame"
- **Use:** producers make temporal references the same way ("the bar before the drop").

**Lin et al. 2024, Rambler** (CHI '24) · `lin2024rambler`
- **Checked:** "writing with speech can produce disfluent, wordy, and incoherent text and thus requires heavy
  post-processing."
- **Use:** future work on speech input (accessibility): keep spoken notes short and acknowledged.

---

## 10. Models for the Planned Evaluation

- **DirectGPT:** task time, number and length of prompts, against a chat baseline.
- **DynaVis:** n=24, preference between widget plus language and language only.
- **From Words to Widgets:** precision in reaching a target preference; perceived control and transparency.
- **VRCopilot:** agency and creativity across levels of automation.
- **Stylette:** effect of expertise (record DAW experience).
- **Why Johnny Can't Prompt:** whether people rephrase after a failure.
- **Text2FX:** listener judgments (does the result sound like the word asked for?).

---

## 11. Still to get (needs your library access)

Filled on 2026-12-11: BibTeX for every reference here; Hutchins et al. quotes (OCR of the course scan);
Coding2Anything checked against the PDF, with §6 and §7; Myers quotes from the book version.

- **Neale & Carroll 1997:** no open copy. Quotes on mismatches between metaphor and system.
- **Myers 1992:** check the book-version quotes against the IEEE article, or cite the chapter.
- **Hutchins et al.:** check the OCR quotes' punctuation against the scan.

## 12. Added 2026-12-14

**Cao, Hollan & Xia 2026, "Exploring Fairy Cursor as a Form of AI Agent for In-the-Flow Assistance"** (DIS '26) ·
`cao2026fairycursor`
- Suggested by the professor. **Checked** against the PDF in `../referenced_papers/`.
- **Abstract:** an assistant at the cursor "promises lightweight, continuous, in-the-flow help, but also introduces
  unique risks of intrusion"; findings on "how users tolerate presence, interpret initiatives, and balance assistance
  with ongoing engagement."
- **Introduction:** "Chat-based agents are powerful for explicit requests, but pull users out of their workflow."
  "Autonomous agents can perform complex procedures, but often take over the interface, leaving little room for
  shared control or in-the-moment adjustment."
- **Findings:** critical factors include "temporally appropriate intervention, clear communication of the
  assistant's state and intent, sensitivity to task context, and support for evolving personalization over time."
- **Use:** in-the-flow help in space (the cursor) versus TakeDo's in time (during playback); the agents' work shown in
  place as future work.

**Hollowell, Bennett & Marshall 2026, "Multi-Agent Swarm Syntax: An Approach to Live Coding with AI"** (NIME '26,
pp. 1355–1359) · `hollowell2026swarm`
- **Checked** against the abstract on nime.org. LLM agents in Strudel "edit code through distinct cursors",
  concurrent human and agent edits through a CRDT; "visible machine participation shifts the performer from direct
  creation toward curation, while preserving the performative "liveness" of live coding."
- **Use:** the closest prior work on agents editing during a performance; its object is code, not a DAW project.
