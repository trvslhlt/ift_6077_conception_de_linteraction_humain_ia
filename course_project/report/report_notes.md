# Notes for the report

Points the producer wants the final report to make, with the project's evidence for each. Dated when noted.

## From generating to judging: the producer's taste becomes a cheap generation engine (2026-12-07)

**The claim, in the producer's words:** "this type of system can help turn a generative creative task into an analytic
one. like how i saw the style compositions then critiqued and customized them. the results of that analytical process
are where the user's sensibilities are captured (and time) then turned into a low-cost generation engine."

**How the producer worked:**
1. TakeDo generated a full version of each style: its parts, sounds, grooves, effects and mix.
2. The producer listened and critiqued it ("the keys are too bright", "less distortion", "no pad").
3. They customized it: kept or rejected sounds in the library, tuned levels and effect chains, overrode parts of
   style templates.
4. Their time went into judging and refining what was offered, not into writing the music.

**Where their sensibilities ended up:**
- **Style templates** (`takedo/knowledge/style/*.json`).
  - Each holds a style's sounds, grooves, registers, effects and mix.
  - A template changes only through the producer's explicit overrides.
  - Lofi, reggae and dub were tuned by the producer from their reviews.
- **The sound library** (`takedo/knowledge/sound-library.json`).
  - A verdict on each sound: kept or rejected.
  - The producer's tuning of each kept sound: level, register, tone and effect chain.
  - Kept sounds rank first wherever TakeDo offers alternatives.
- **Rules** (`takedo/knowledge/rules.json`).
  - Rules are learned only from the producer's corrections, never from exploring, for example "Distortion stays
    light across the song" (from "less distortion").

**Why the generation is then cheap:**
- **Code, not a model.** Once the judgment is stored, applying a style is code reading the templates, with no model
  call to compose the music.
  - A style change's parts, effects and mix are written and scheduled by code.
  - "add a jazz bass line" takes 15.8 s with the bass line written by code from the song's chords, against 75 s
    when a model wrote it note by note.
  - A sound choice on a card switches the instrument at the next beat, with no model call.
- **The models' remaining job.** Models interpret what the producer means and handle requests the stored knowledge
  doesn't cover.

**For the discussion section:**
- **A different role for the user.** Producers are faster and more reliable judges than composers of what they want;
  critiquing a concrete proposal is easier than specifying one.
  - The system's job is to give them something concrete to react to, early.
  - Each reaction is then stored as reusable knowledge, so it doesn't evaporate in a chat log.
- **Cost moves to the start.** It shifts from each generation (model calls on every request) to the analytic pass
  (the producer's time reviewing). It can be amortized across every later use of that style.
- **Open question.** Does the captured taste carry over to songs, keys and tempos the producer didn't review? So far
  it has been tried mostly on demo_bach.

### A more advanced version: a richer knowledge base, queried and combined (2026-12-07)

**The claim, in the producer's words:** "in a more advanced version of this idea, the knowledge base would be much
richer and well defined. 3 types of knowledge jump out 1) personal taste, understanding, language 2) concrete facts
about genres, styles, movements 3) facts about instruments and effects. Also, querying and synthesis of the knowledge
would be much more involved. these changes would make application to new scenarios much more feasible"

**What the prototype has of each kind, and where (December 2026):**

| Kind | What exists now | Where |
|---|---|---|
| 1. The producer's taste, understanding and language | verdicts on 204 sounds (118 kept), with their tuning; 17 rules from corrections; their overrides in the style templates; team aliases for their words | `knowledge/sound-library.json`, `knowledge/rules.json`, `knowledge/style/*.json` |
| 2. Facts about genres, styles and movements | 21 style templates, each with a research note and its sources; 31 genre entries; 375 patterns | `knowledge/style/`, `knowledge/style/research/`, `knowledge/genre/`, `knowledge/pattern/` |
| 3. Facts about instruments and effects | 41 openDAW devices described (sound, roles, genres, limits) and their parameters; 21 effect chains; 39 DX7 voices | `catalog/devices.json`, `catalog/generated.json`, `knowledge/chain/`, `knowledge/dx7/` |

**How the prototype queries and combines them:**
- **Today: lookup.** A style direction takes that style's template, filters it through the producer's rules and
  verdicts, and applies it.
- **The three kinds stay mostly separate.**
  - A template already mixes all three, but they're baked together by hand when it's written.
  - Nothing derives a new style from them, or explains a choice by pointing back to the facts behind it.
- **Today's limit.** A request outside the 21 templates ("something like Burial", "a 70s Ethiopian jazz feel") falls
  back to the models working from scratch. That's slower and costlier, and it doesn't use the producer's taste in
  any structured way.

**What the richer version would add:**
- **Each kind well defined, with explicit links.**
  - The producer's words map to facts: "warm" means a low-passed top, tape saturation and a slower attack.
  - Movements link to the instruments and techniques that define them.
  - Each device states which of those techniques it can produce.
- **Synthesis instead of lookup.** A new scenario is answered by combining the three kinds:
  - what defines the movement (kind 2);
  - which of the available instruments and effects can produce it (kind 3);
  - how this producer likes it voiced, mixed and named (kind 1).
  The result is a new template, generated by query, ready for the producer to critique like any other.
- **Feeds the loop of the first point.** Each critique of a synthesized template is stored as more kind-1 knowledge,
  so the engine improves on the producer's terms even for styles it has never seen.
- **For the discussion.** This is also where the open question above gets its answer: richer, linked knowledge is
  what would make the captured taste carry over to new songs and styles.
