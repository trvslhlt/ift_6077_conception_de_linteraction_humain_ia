# References for the final report

Every reference the report might use, grouped by the point it supports, with the passages worth reading.

**Where this comes from:**
- `references.bib` (43 entries: the proposal's, plus Coding2Anything). The bib key is given for each one; entries
  marked **not in bib** need an entry before they're cited.
- `../class_readings.md`: the course readings mapped to TakeDo, with quotes **checked word for word** against each
  paper's full text (arXiv or author copy). Its links to open copies are at the end of that file.
- `../report_notes.md` and `../outline.md`: where each point is argued.
- `../../project_proposal/outline.md`: how the proposal used the music references.

**Quote status:** "checked" means checked word for word (in `class_readings.md`). "unchecked" means read by an agent
from a partial copy; check against the paper before quoting. Entries with no quote have none collected yet.

---

## 1. The interaction theories (the report's backbone)

The assignment wants deep engagement with one theory, more than passing mention of several. Direct manipulation
and the gulfs are the strongest fit (see "Missing from My take" in `../outline.md`).

### Direct manipulation and the gulfs

**Hutchins, Hollan & Norman 1985, "Direct Manipulation Interfaces"** · `hutchins1985direct`
- The source for semantic and articulatory distance, and for the gulfs of execution and evaluation.
- **Look at:** the two distances (TakeDo: notes keep semantic distance small, because they state the intent, and
  articulatory distance small, because producers already talk this way); the claim that direct engagement
  needs the feeling of acting on the objects themselves, which language weakens and generated controls restore.
- No quotes collected: take them from your copy.

**Shneiderman 1983, "Direct Manipulation: A Step Beyond Programming Languages"** · `shneiderman1983direct`
- **Checked:** "Rapid, incremental, reversible operations whose impact on the object of interest is immediately
  visible."
- **Use:** argue each principle against the system: reversible (✗ on a card, undo), visible (edits are ordinary
  project data, cards), incremental (per bar, ahead of the playhead), rapid (code first, then Jev, then agents).
- **Also look at:** his claim that direct manipulation serves novices and experts alike. It backs the "opening up
  who can produce, and enlarging what DAW users can do" section.

**Norman, the seven stages of action** · **not in bib**
- The outline uses Norman's action cycle (one action, its evaluation, then the next) to discuss many changes in
  flight. Cite Norman 1986, "Cognitive Engineering" (in *User Centered System Design*), or *The Design of Everyday
  Things* (2013). Get the reference and a quote.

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
- **Look at:** acting on uncertain inferences by weighing the cost of a wrong action against the benefit; the
  principles on dialogue to resolve uncertainty and on easy invocation and dismissal.
- **Use:** reversibility (✗ even halfway) lowers the cost of a wrong guess, so TakeDo can act at lower
  confidence. If "mixed-initiative" goes in the subtitle, this needs real engagement (and an account of what the
  agents do on their own initiative).

**Amershi et al. 2019, "Guidelines for Human-AI Interaction"** · `amershi2019guidelines`
- 18 guidelines. **Look at:** "support efficient dismissal", "support efficient correction", "make clear what the
  system can do", "learn from user behavior", "show contextually relevant information". A compact checklist for
  the System or Limitations section.

### Interface metaphor

**Neale & Carroll 1997, "The Role of Metaphors in User Interface Design"** · `neale1997metaphors`
- Cited in the proposal for the producer and session team. No quotes collected (course PDF only).
- **Look at:** mismatches between metaphor and system, and how they mislead. TakeDo's: real session players push
  back and suggest ideas; the agents mostly comply.

**Carroll, Mack & Kellogg 1988, "Interface Metaphors and User Interface Design"** · `carroll1988metaphors`
- The earlier version; the proposal outline cited it for the conductor metaphor. Use one of the two.

**Masson et al. 2025, Textoshop** · **not in bib** (arXiv 2409.17088)
- **Checked:** "our work highlights the potential of interaction analogies to rethink existing workflows, while
  capitalizing on familiar features."
- **Checked:** "we aim to (1) capitalize on solutions that have been proven to work well and (2) offer solutions
  most users are already familiar with."
- **Use:** a companion citation for the metaphor (Université de Montréal co-author), and a contrast for workflow
  fit: it borrows a familiar workflow but is still a new tool.

**Shen et al. 2026, Texterial** · **not in bib** (arXiv 2603.00452)
- **Checked:** "material metaphors shift mental models and bridge gulfs of envisioning, execution, and evaluation
  in LLM-mediated writing."
- **Use:** a metaphor changes what users expect the system can do; ties the metaphor to the gulfs.

### Demonstration

**Myers 1992, "Demonstrational Interfaces: A Step Beyond Direct Manipulation"** · `myers1992demonstrational`
- Cited in the proposal for direct edits as demonstrations. No open copy found; take quotes from your copy.

**Cypher (ed.) 1993, *Watch What I Do: Programming by Demonstration*** · `cypher1993watch`
- The book context for Myers. Optional.

**Chung & Kreminski 2024, Patchview** · **not in bib** (arXiv 2408.04112)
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

**Vaithilingam et al. 2024, DynaVis** · **not in bib** (arXiv 2401.10880)
- **Checked:** "As the user describes an editing task in natural language, DynaVis performs the edit and
  synthesizes a persistent widget that the user can interact with to make further modifications. Study
  participants (n=24) preferred DynaVis over the NLI-only interface citing ease of further edits and editing
  confidence due to immediate visual feedback."
- **Use:** evidence that a request turned into a lasting control beats chat alone; a study design to borrow.

**Zhang et al. 2026, From Words to Widgets (Malleable Prompting)** · **not in bib** (arXiv 2604.10925)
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

**Li et al. 2026, Spatula** · **not in bib** (arXiv 2607.10405)
- **Checked:** "a system for generating on-demand, in-situ attribute control interfaces for motion graphics …
  along four dimensions : (a) discoverability via context-aware in-situ hints, (b) scope control for semantically
  coordinated manipulation, (c) multi-resolution adjustment for varying precision, and (d) proactive attribute
  space expansion."
- **Use:** the nearest precedent in a time-based medium; its four dimensions are a checklist for TakeDo's controls.

**Angert et al. 2023, Spellburst** · **not in bib** (arXiv 2308.03921)
- **Checked:** "When producing digital artwork, artists usually begin with a high-level semantic construct such as
  a 'stained glass filter' and programmatically implement it by varying code parameters such as shape, color,
  lines, and opacity to produce visually appealing results. Based on interviews with artists, it can be effortful
  to translate semantic constructs to program syntax"
- **Use:** the same gap in creative coding; it switches "seamlessly … between semantic and syntactic exploration".

**Shi et al. 2025, Brickify** · **not in bib** (arXiv 2502.21219)
- **Checked:** "Expressing design intent using natural language prompts requires designers to verbalize the
  ambiguous visual details concisely, which can be challenging or even impossible."

**Chung & Adar 2023, PromptPaint** · **not in bib** (arXiv 2308.05184)
- **Checked:** "For concepts that are difficult to describe through language, users may struggle to create
  prompts."
- **Use (with Brickify):** language alone isn't enough for perceptual qualities; sound is one. The case for
  controls, hand gestures and direct edits alongside the notes.

**Bourgault et al. 2025, Narrative Motion Blocks** · **not in bib**, no open copy
- "clip-like components located on a timeline" combining text and manual input (Adobe Research listing). Likely
  the closest analogue in the syllabus (a timeline medium, language plus direct manipulation). Get it from the
  ACM Digital Library.

---

## 3. Steering during the process, not between turns

The heart of "continuous", "many changes in flight" and "the UI never blocks".

**Chung et al. 2022, TaleBrush** · **not in bib** (author PDF)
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

**Wang et al. 2025, Script2Screen** · **not in bib** (arXiv 2504.14776)
- **Checked:** "This real-time adjustment feature empowers writers to experiment with different delivery styles
  and immediately hear how those changes affect the performance."

**Tilekbay et al. 2024, ExpressEdit** · **not in bib** (arXiv 2403.17693)
- **Checked:** "extracting three types of references from the multimodal edit command: (1) temporal location
  (e.g., 'whenever a display appears'), (2) spatial location within the frame (e.g., 'towards the display'), and
  (3) references to edit operations and their parameters (e.g., 'slow zoom in')"
- **Use:** a scheme for producer notes in a time-based medium (where in the song, which part, what operation).

**Suh et al. 2023, Sensecape** · **not in bib** (arXiv 2305.11483)
- **Checked:** "current interfaces for interacting with LLMs are generally linear to support conversational
  interaction."
- **Use:** against chat as the only view; also a contrast for workflow fit (a standalone canvas for one stage).
  The assignment names Sensecape as a model for using screenshots.

**Zhang et al. 2023, VISAR** · **not in bib** (arXiv 2304.07810)
- **Checked:** "this approach often neglects implicit writing context and user intent, lacks support for user
  control and autonomy"

**Peng et al. 2025, FusAIn** · **not in bib**, no open copy
- The authors' 2026 follow-up (arXiv 2603.03074) argues that "alignment is a dynamic negotiation, with AI adopting
  proactive or reactive roles". Relevant if mixed initiative becomes a main theory.

---

## 4. AI that acts on the tool and an editable artifact, not on a closed output

**Wang et al. 2026, Coding2Anything: Code as an Interface for Generation** · `wang2026coding2anything`
- A survey (arXiv 2612.11844). Full notes in `../report_notes.md`. All quotes **unchecked** (partial HTML read).
- §5.4.3 "Editing an existing project": "A digital audio workstation stores track identities, routing, effects,
  and automation."
- §1.3: "Editable programs can improve performance across revisions."
- §5 introduction: "What changes with a coding agent is who can compose those tools into a procedure."
- **Not read yet, worth reading:** §6.2 "From Generating Artifacts to Generating Production Processes".
- **Use:** recent backing for controlling the tools; TakeDo adds time (live, concurrent) and the human as a
  co-creator, not only an approver.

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

**Zamfirescu-Pereira et al. 2023, Why Johnny Can't Prompt** · **not in bib** (author PDF)
- **Checked:** "Expectations stemming from human-to-human instructional experiences, and a tendency to
  overgeneralize, were barriers to effective prompt design."
- **Checked:** "A number of participants made assumptions about the kinds of instructions LLMs respond well to
  after just one attempt with a particular prompt design, once again overgeneralizing from a single (typically
  negative) example. Very few participants attempted rephrasing of statements, as participants seemed inclined to
  infer a lack of ability"
- **Use:** the producer and session team metaphor invites exactly these human-to-human expectations. For the study:
  log whether people rephrase after a failure.

**Subramonyam et al. 2024, Bridging the Gulf of Envisioning** · **not in bib** (arXiv 2309.14459)
- **Checked:** "three misalignments on not knowing: (1) what the task should be, (2) how to instruct the LLM to do
  the task, and (3) what to expect for the LLM's output in meeting the goal."
- **Use:** extends the gulfs to LLMs; (3) is hearing on the next bar what "looser" did.

**Liu et al. 2023, "What It Wants Me To Say"** · **not in bib** (arXiv 2304.06597)
- **Checked:** "only a small portion of the infinite space of naturalistic utterances is effective at guiding code
  generation. For non-expert end-user programmers, learning this is the challenge of abstraction matching."
- **Use:** requests outside the fast paths fall back to slow agents; the remedy is replies that say what was done in
  the system's own terms.

**Kim et al. 2024, Users' Dissatisfaction with ChatGPT Responses** · **not in bib** (arXiv 2311.07434)
- **Checked:** "users most frequently experience dissatisfaction when ChatGPT fails to grasp their intentions …
  even when using tactics, 72% of dissatisfaction remained unresolved. Moreover, we found that users with low
  knowledge of LLMs tend to face more dissatisfaction on accuracy while they often put minimal effort in
  addressing dissatisfaction."
- **Use:** a risk for the breadth claim: newcomers may not correct a misread note, and corrections are what teach
  the system.

**Zhang et al. 2024, VRCopilot** · **not in bib** (arXiv 2408.09382)
- **Checked:** "We found that scaffolded creation using wireframes enhanced the user agency compared to automatic
  creation. We also found that manual creation via multimodal specification offers the highest sense of creativity
  and agency."
- **Use:** the most automatic path (a whole style applied by code) may cost the most agency; a variable to measure.

**Suh et al. 2024, Luminate** · **not in bib** (arXiv 2310.12953)
- **Checked:** "current interaction paradigms fall short, guiding users towards rapid convergence on a limited set
  of ideas"
- **Checked (Fig. 1):** "users' prompt triggers (c1) generation of dimensions and subsequently the (c2) generation
  of responses using the dimensions from the previous step."

**Lin et al. 2025, Inkspire** · **not in bib** (arXiv 2501.18588)
- **Checked:** "It is difficult to directly build on generated designs—they appear 'too complete', potentially
  leading to fixation."
- **Use (with Luminate):** style templates risk stock, "too complete" results; the reason a style change comes
  with controls, not only an apply.

**Yen et al. 2025, Code Shaping** · **not in bib** (arXiv 2502.03719)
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

**Aghel Manesh et al. 2024, How People Prompt Generative AI to Create Interactive VR Scenes** · **not in bib**
(arXiv 2402.10525)
- **Checked:** "(1) they should have an embodied knowledge of the environment; (2) they should understand embodied
  prompts by users; (3) they should recall previous states of the scene and the conversation, and that (4) they
  should have a commonsense understanding of objects in the scene."

**He et al. 2026, Reference-Based Manipulation** · **not in bib** (arXiv 2608.04798)
- **Checked:** "we formalize a framework that decomposes spatial references into three core components—Source,
  Anchor, and Frame"
- **Use:** producers make temporal references the same way ("the bar before the drop").

**Lin et al. 2024, Rambler** · **not in bib** (arXiv 2401.10838)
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

## 11. To get

- **Norman** (the action cycle; gulfs): a reference and quotes.
- **Neale & Carroll 1997**, **Myers 1992**, **Hutchins et al. 1985**: quotes from your copies.
- **Narrative Motion Blocks** (Bourgault et al. 2025): from the ACM Digital Library.
- **Coding2Anything** §6 and §7: not read yet; check all its quotes.
- **BibTeX entries** for every reference marked **not in bib** that the report cites.
