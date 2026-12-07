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
