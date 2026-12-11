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

## Could a faster inference provider (Groq) have made the agents faster? (2026-12-09)

**The question, in the producer's words:** "could groq have made this faster?"

**Where the time goes now (evidence: `takedo/config/models.json` and its notes):**
- Every agent runs on Haiku 5.5. The workers (utility) run at low effort.
- One lofi run measured a worker's median at about 31 s, and the slowest at about 46 s.
- About 85% of a worker's output was thinking.
- A worker isn't one model call. It's a Claude Agent SDK session that goes through many turns: it reads source and
  the notebook, runs code in the page, waits for the result, then runs more code.

**What Groq would give (an estimate, not measured):**
- **Faster token generation.** Groq serves open models (Llama, Qwen, GPT-OSS, Kimi) at several hundred to over a
  thousand tokens per second, a few times Haiku's speed.
- **How much faster a worker gets.** Since generation, mostly thinking, is a large share of a worker's time, a 30 s
  worker might drop to roughly 10–20 s.
- **What doesn't get faster.** The round trips to the page.
- **The single-call jobs** (overview, captain) would also respond sooner.

**What it would cost:**
- **Leaving the Agent SDK, which only runs Claude.**
  - The worker loop (tool calls, sessions, crash handling) would need rebuilding by hand.
  - The model gateway (`backend/src/gateway.ts`) already treats the model as a setting, so the single-call jobs would
    move easily.
  - The workers, the slow part, are the hard part to move.
- **Quality risk.**
  - Workers write live code against openDAW's API, which isn't well documented.
  - Open models tend to be weaker at long multi-step tool use and at code against an unfamiliar API.
  - Failed edits and retries would cancel out the gain.
  - The model bench (`poc/llm_bench`) compared Claude models only, so this is untested for this task.
- **Predictability and cost.** Haiku was chosen as "predictable and cheap over fast or clever"
  (the producer's call, 2026-11-22).

**For the discussion:**
- A faster provider is a lever on the generation part of the time. The larger lever is structural:
  - send more requests through the fast path (TypeSafe/Jev) and the fixed operations, which skip the agent loop;
  - give workers fewer turns per edit, with better-targeted tools and less exploration.

## The HCI theories the project draws on (2026-12-10)

The proposal (`project_proposal/final_proposal/main.tex`, section on theory and related work) names three theories
seen in class, plus two further ideas.

**The three theories:**
- **Interface metaphor** (Neale & Carroll 1997, `neale1997metaphors`). The producer directing a session team is a
  familiar model for directing many performers and operators at once.
- **Direct manipulation.**
  - **Semantic and articulatory distance** (Hutchins, Hollan & Norman 1985, `hutchins1985direct`). Notes in musical
    language keep semantic distance small, because the producer states the intent and not the parameters. They keep
    articulatory distance small, because producers already give notes this way to engineers and players.
  - **Delegation without losing direct manipulation** (Shneiderman 1983, `shneiderman1983direct`). Every agent
    action is visible, incremental and reversible, and the producer can take over any control during playback.
- **Mixed-initiative interaction** (Horvitz 1999, `horvitz1999principles`). Confident interpretations are carried out
  at once, and uncertain ones wait for confirmation from later input.

**Further ideas:**
- **Demonstrational interfaces** (Myers 1992, `myers1992demonstrational`). The agents watch the producer's direct
  edits and treat them as demonstrations of intent.
- **Related systems that combine language with direct manipulation.** DirectGPT (`masson2024directgpt`), Stylette
  (`kim2022stylette`) and AI-Instruments (`riche2025aiinstruments`). For music, DAWZY (`elkins2025dawzy`) and
  Mathews' Conductor Program (`mathews1991radio`).

## Related work: Coding2Anything, code as an interface for generation (2026-12-11)

**The paper:** Wang et al. 2026, "Coding2Anything: Code as an Interface for Generation", arXiv 2612.11844 (v1 6 Dec,
v2 10 Dec 2026), bib key `wang2026coding2anything` in `final_report/references.bib`. A survey (cs.CL, cs.SE), not
an HCI study: coding agents spreading past software into seven domains (audio and video among them) by using code
to generate and control results instead of producing them directly.

**How it was read:** the PDF is over 10 MB and couldn't be fetched. The HTML version
(https://arxiv.org/html/2612.11844v2) was read only in part: §1.1–1.3, most of §4.2–4.5, §5.1–5.4.4. Not read:
§2, §3, §1.4, the rest of §5.4 onward, §6 (including "6.2 From Generating Artifacts to Generating Production
Processes"), §7. **Check every quote below against the paper before citing it.**

**Where it supports TakeDo:**
- **Controlling the tools that make sound, not generating the sound.** §5.4.3, "Editing an existing project": "A
  digital audio workstation stores track identities, routing, effects, and automation." It treats DAWZY as code
  acting on a DAW project (REAPER), the same move as TakeDo's workers scripting openDAW.
- **Keeping the artifact editable.** §1.3, claim 2: "Editable programs can improve performance across revisions."
  §4.4.4 faults code routes that "reconstruct the source instead of receiving the original editable artifact."
- **Opening up who can produce.** §5 introduction: "Nearly every application in this chapter already has tools for
  producing its outputs. What changes with a coding agent is who can compose those tools into a procedure."
- **Hearing the result.** §5.4.2: "Changing the graph also changes how later effects interact, so the author must
  hear the result of the new routing."

**Where TakeDo goes beyond it:**
- **Time.** In the parts read, nothing on real-time, concurrent or non-blocking interaction; "interactive worlds
  that evolve during use" is only in the abstract's outlook. TakeDo's live, overlapping changes during playback are
  the gap.
- **The human's role.** People are reviewers and approvers (§5.2.2: "resolve an ambiguous record or authorize a
  consequential action"), not co-creators steering while the work plays.
- **No HCI theory** in the parts read: no direct manipulation, gulfs or mixed initiative.

**A possible Related Work sentence:** Recent surveys frame code as an interface through which agents edit existing
artifacts, including DAW projects~\cite{wang2026coding2anything}; TakeDo takes this into live performance, where the
code runs while the work plays and the user directs it continuously.
