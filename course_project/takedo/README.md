# TakeDo

The integrated prototype: AI team members that turn a producer's directions into openDAW edits during playback.
Architecture B of [`../project_plan/ARCHITECTURE.md`](../project_plan/ARCHITECTURE.md): the page is an adapter, and
coordination lives in a backend process. The contracts between them are the TakeDoAPI
([`../project_plan/TAKEDO_API.md`](../project_plan/TAKEDO_API.md)).

The POCs in `../poc/` are frozen references and benches. Code is copied from them, never imported.

## Usage

```sh
make up       # build and start the studio and the backend (page/, shared/, backend/src/ live): the captain and its workers
make open     # open http://localhost:8080, then New Project, then the floating robot button
make test     # smoke test in headless Chromium, against the captain and its workers
make scenario # play scenarios/lofi.json (SCENARIO=<name>) headless against the backend as `make up` starts it; report in scenarios/runs/
make logs     # follow the studio's and the backend's output
make catalog  # regenerate catalog/generated.json from openDAW (after bumping the openDAW pin)
make check    # type-check the backend and shared code (run `npm ci` in backend/ once first)
make knowledge         # check the knowledge base offline (every entry against the catalog, expansion)
make knowledge-import  # rewrite its imported entries (knowledge/README.md: datasets)
make types    # editor types for page/ (copies openDAW's tree into .opendaw/)
make down     # stop and remove the containers and network
make clean    # remove everything TakeDo created in Docker (not the shared builder)
```

The port is part of the origin that owns openDAW's saved projects (see the repo's CLAUDE.md), so TakeDo uses 8080
like the POCs. Stop any POC holding 8080 first, or run `PORT=8081 make up` (an empty studio on that origin).

API keys go in `.env` (git-ignored, and never in a build context): `TYPESAFE_API_KEY` (Jev, the fast path) and
`ANTHROPIC_API_KEY` (Claude, the Team Lead). The backend reads it at run time.

## How it fits together

```
 browser: http://localhost:8080                          compose project "takedo"
 ┌──────────────────────────────┐   /takedo (WebSocket)   ┌───────────────┐            ┌───────────────┐
 │ openDAW studio + page/       │ ──────────────────────▶ │ studio (Vite) │ ── proxy ─▶│ backend (Node)│
 │ (overlay, connection, ...)   │      same origin        │ :8080         │            │ :8787         │
 └──────────────────────────────┘                         └───────────────┘            └───────────────┘
```

- **The page reaches the backend through Vite's proxy at `/takedo`**, so the socket is same-origin and the
  studio's cross-origin isolation doesn't get in the way. The backend isn't published to the host.
- **Code is live.** `page/` and `shared/` are mounted into the studio's source tree, and Vite hot-swaps the
  overlay without reloading the page. `backend/src/` is mounted into the backend, which restarts on change
  (`node --watch`). The page reconnects on its own.
- **The backend runs TypeScript directly** (Node's type stripping), so `backend/` and `shared/` use only erasable
  syntax: no enums, no parameter properties, imports with `.ts`.
- **Session records** will go to `sessions/` (git-ignored, mounted into the backend).

## What the patch touches (4 files)

| File | Change |
|---|---|
| `ui/App.tsx` | mounts `@/takedo/TakeDoHost` |
| `vite.config.ts` | pre-bundles `markdown-it` (as in team_view); proxies `/takedo` to the backend, WebSocket included (`TAKEDO_BACKEND`, default `http://localhost:8787`) |
| `ui/wrapper/RelativeUnitValueDragging.tsx` (knobs), `ui/components/VolumeSlider.tsx` (faders) | the hold signal from edit_bench: a bubbling `parameter-hold` DOM event with `{parameter, held}` on pointer-down and when the drag ends (+9 lines) |

## Files

- `page/`: the page's code, mounted at `src/takedo/` in the studio tree
  - `TakeDoHost.tsx`, `TakeDoOverlay.tsx`: the floating robot button and the view beside it (from team_view)
  - `TakeDoPanel.tsx`: the team view's content: connection line, the Team Lead's overview (with a live playback line
    and a refresh button once the project has changed), member cards, chat. Tells the backend when the view opens.
    Owns one `Adapter` per open project. `window.takedo` = `{connection, adapter, service, debug}`;
    `debug.addSynth(name, notes?)` makes a named track, with a bar of notes if given
  - `Adapter.ts`: the page half of the bus: the ref map (`t1`, `t1.mix.volume`, `t1.fx1`, `t1.fx1.decay`, `r1`,
    `master`), applying ramps, sets, added and removed effects, landing on a beat, bar or given bar (in a loop, a
    passed bar waits for the next pass; one outside the loop is refused), snapshot queries
    (`outline`: tracks, devices, effects, regions, mix, playback; `full` adds notes; Playfield pads by name), the
    hold signal, applying plans (stale and hold checks, landing on the next beat or bar ≥ 200 ms ahead, read-back,
    status replies), and change events (a gesture folded into one, tagged user or agent)
  - `Guard.ts`: keeps scripts' writes inside openDAW's declared ranges (it declares them but doesn't enforce them):
    checked inside the script's edit, out-of-range values brought in, NaN restored, each correction in the result.
    `Adapter.ts` also undoes an agent's latest script or added effect when openDAW restarts the engine after a crash
  - `Catalog.ts`: generates the catalog's openDAW half by creating, reading and deleting every device in the open
    project (from poc/edit_bench); `window.takedo.debug.catalog()`
  - `Scripting.ts`: the open path's environment: what a script or look gets as `takedo` (the project, openDAW's
    libraries, refs, bar arithmetic, the snapshot), also as plain names; results serialized for the model
  - `Mentions.tsx`: @mentions: the autocomplete list (opens on "@", from the backend's team roster; arrows, Tab or
    Enter, Escape), and mentions styled in chat lines and in the input while typing (a mirror under transparent text)
  - `Connection.ts`: the page's end of the socket: hello, ping, reconnects with backoff
- `shared/protocol.ts`: the messages between the page and the backend, and the TakeDoAPI types built so far;
  mounted at `src/takedo_shared/` in the studio
- `backend/src/`
  - `main.ts`: the socket server and `/health`; one session (coordinator + log) per page connection
  - `coordinator.ts`: the backend half of the bus: every chat message to the captain (`captain.ts`), claims (locks), requests to the
    adapter (refused outside the agent's area), snapshot queries, cards, the team roster for the page; asks
    for the overview when the view is open on a project that has none
  - `templateReview.ts`: a producer's edits to a style's song against the team's version (`make template-review`)
  - `styleExamples.ts`: the producer's kept songs in a style, part by part, read by the Team Lead and workers with `style_example` (`make style-example`)
  - `jobs.ts`: the Team Lead's pieces of work (`Jobs`): each to a fresh worker running at once, its timed edits sent
    from the direction's anchor, its report and later failures told to the Team Lead together
  - `styling.ts`: a style change by its template (`Styling`): the parts by code, the style's controls, its space and
    effects once the parts are in, each new part's strip, the starter controls
  - `controls.ts`: the controls on the members' cards (`ControlDeck`): offered, moved, ✓ or ✗, kept in the notebook,
    dimmed while their part is out; the coordinator hands it the producer's moves
  - `context.ts`: what each part may use of the coordinator (`EditContext` for `performStep`, `WorkerContext` for a
    worker, `TeamLeadContext` for the captain)
  - `agentSession.ts`: what the captain's and the workers' Agent SDK sessions share: the inbox, reading a turn to its
    result (logged as a model call), the folder they run in
  - `styleBook.ts`: the style templates (`knowledge/style/`, one per style in the protocol's `Genres`) and the
    producer's rules (`knowledge/rules.json`) as the team reads and learns them; `restyle.ts` turns a template into
    moves, `mixProfiles.ts` applies a template's `space` (pans, sends, the shared reverb and delay) and `effects`
    (each role's chain on its strip and added devices, and the master's) by code once a style's parts are in
  - `soundTab.ts`: the Sounds tab's side: the producer's sound library, verdicts, tuning, auditions
  - `router.ts`: Jev's knowledge route (`pickKnowledge`), not wired into the studio since the team path was retired
    (2026-11-23); the knowledge bench uses it, and it comes back with Jev. Jev judges what
    kind of change a message asks for and picks a shortlisted knowledge entry. When both agree and the pick is sure
    enough, the backend applies the entry with no model turn (`Utility.applyEntry`); otherwise the utility gets
    the candidates. `router.test.ts`: offline checks with Jev stubbed (`make knowledge`)
  - `members.ts`: the fixed operations workers borrow, from three former members: the mix engineer (volume and pan),
    the arranger (mutes at bars) and the effect designer (adds, removes, sets and ramps audio effects, chosen from the
    catalog); `performStep` claims, slides a passed plan later and requests. The members no longer act on their own
    (the ROSTER=team path, retired 2026-11-23); they come back as workers one at a time
  - `utility.ts`: the utility, the open path (STRATEGY.md, "Keep the open path"): whatever no member has an operation
    for, done with JavaScript in the page in a look-and-try loop (read-only looks, scripts as one undoable edit each,
    results or errors fed back, up to 80 tool calls per message). Runs as a Claude Agent SDK session (Claude Code's loop as a library, `@anthropic-ai/claude-agent-sdk`), one per page, open across messages and summarized by the SDK when it grows; our tools are an in-process MCP server, and it reads openDAW's source with Claude Code's Read, Grep and Glob, its working directory being `.opendaw/` (made by `make types`, which `make up` runs if it's missing, mounted read-only). The producer never sees it by name: the page shows its lines and card
    as the Team Lead's (the backend's team roster sends the alias and leaves it out of @mentions). Has every member's fixed operations as tools (for timing, ramps
    and checks), opened to any ref so the list never changes during a session
  - `teamLead.ts`: the overview (one Claude call on the full snapshot plus the analysis and catalog)
  - `notebook.ts`: the agent's notebook, per project in `sessions/notebooks/`: notes, plans, clips, sounds, scripts,
    and the project's starting state; listed with every message, recalled by key, so what matters survives the
    session being summarized or restarted
  - `knowledge.ts`: the knowledge base (`knowledge/`, project_plan/KNOWLEDGE.md): loads and validates every entry
    against the catalog at startup (ranges included), lists them for the model compactly (families on one line),
    and expands an entry into edits: fixed operations, and scripts built from `knowledge/scripts/kb.js` with the
    music worked out here (drum roles to the kit's pads by name, DX7 voices to bytes; keys and chord numerals are
    `compose.ts`'s, the one engine for both, with tonal). The utility's tools `knowledge`, `apply_knowledge` and `learn` (drafts) use it; a chord pattern without
    a key gets the project's, estimated by `analysis.ts`. `knowledge.test.ts`: offline checks (`make knowledge`); `knowledge.bench.ts`: which messages it serves (`make knowledge-bench`)
  - `catalog.ts`: loads both halves of `catalog/` and gives a model each device in a project as openDAW's
    name and descriptions plus the hand-written notes; parameters by lookup
  - `analysis.ts`: what models are bad at, in code: key (Krumhansl–Kessler, durations as weights), each part's
    register, velocities and off-grid notes, drum hits by pad name
  - `gateway.ts`: every model call, by job, per `config/models.json` (TypeSafe for judgments, Anthropic for text);
    logs each one with its latency and tokens. The utility's session takes its model and effort from here and logs
    each turn itself (tokens, turns, the session's running cost)
  - `sessionLog.ts`: `sessions/<time>_<id>/log.jsonl` and `session.json`
- `live/eval.mjs`: runs JavaScript in the open TakeDo tab over the DevTools protocol, with the utility's script
  environment and `apply(plan, when)` for timed edits through the bus, so Claude Code can work live as the utility
  does (`live/README.md`)
- `config/models.json`: which provider and model does each job (mounted into the backend)
- `catalog/`: the device catalog, two files keyed alike by device type as the snapshot names it, mounted into the
  backend, which refuses to start if they disagree about which devices exist
  - `generated.json`: from openDAW itself (`make catalog`, `page/Catalog.ts` via `test/catalog.mjs`): each of the 41
    device types' name, descriptions, manual page, whether agents may add it (33 may), its automatable parameters
    (path, name, range, default, steps) and other settings. Stamped with the openDAW commit; don't edit by hand
  - `devices.json`: hand-written notes for choosing and describing them: sound, roles, genres, the classic gear it
    evokes, the words producers use for it, its limits; `opaque` for scripts and plugins, whose sound we can't know
- `knowledge/`: the knowledge base, mounted read-write (agents' drafts go to `knowledge/drafts/`): ~400 entries
  (genres, production styles, sounds, effect chains, drum and chord patterns, openDAW notes), openDAW's bundled DX7
  cartridges, the page-side script helpers, and the imports that wrote the generated entries (`knowledge/README.md`)
- `make regress`: the regression set, nine scenarios covering what sessions fixed, each report's ✅ and ❌ summed in
  `scenarios/runs/regress-*.txt` to compare before and after a change (each costs a model session)
- `make archive`: packs session records older than `BEFORE` (default two days ago) into `sessions/archive/*.tar.gz`;
  agent transcripts a project still resumes stay where they are
- `make template-review`: tuning a style template by hand. Ask the team for a song in a style (compose mode: "make
  this shoegaze"); when its space and effects have landed the backend keeps the team's version. Edit the song in openDAW
  (sounds, levels, pans, sends, effects, tempo, parts; say why in the chat if you like), then run this with the page
  still open: it keeps your version and writes the session's `template-review.md`, your edits by the template's roles
  beside what the template says, with the chat between. The template is then changed from it a change at a time
  (`backend/src/templateReview.ts`; `SESSION=` reviews another session). Only what you explicitly changed moves the
  template; what your song merely lacks stays in it.
- `make style-example`: keep your version from the newest reviewed session (or `SESSION=`) as an example of its style,
  in `knowledge/style/examples/<style>.json` (three kept, newest first). The agents read it when the template doesn't
  say enough ("the way I phrased mine"), and write something similar fitted to the song at hand
- `test/smoke.mjs`: page loads cross-origin isolated, two parts with notes, the team view opens, the backend
  welcomes the page, the overview (three labelled lines naming both tracks, Keys described from the catalog, the live playback line, refresh after a
  third track is added), ping round trip, reconnecting after a dropped socket; then, during playback: "the drums are too loud" through the
  captain and a worker, and the page's guarantees with edits sent straight to it (one undo per ramp, a held fader
  dropping an edit and undoing a script, recording as automation, add_effect, a scripted track faded in, loop
  timing). Calls Claude Haiku for real (overviews, one captain turn and a worker: cents), so it needs the key in `.env`.
  Failed requests to other origins (openDAW's own `api.opendaw.studio`) are ignored. Also: out-of-range values in a
  script corrected by the guard, and last, a deliberate engine crash (guard off) undone on restart
- `Dockerfile` (studio; its build stage is hello_world's, so openDAW comes from the shared cache), `backend/Dockerfile`,
  `compose.yaml`, `Makefile`, `tsconfig.json` (editor types for `page/`), `backend/tsconfig.json`

## Status

- 2026-11-06: page and backend talk over the socket. Smoke test passes: median round trip 0.7 ms through the proxy,
  headless. In a real browser during playback of a simple project, the worst of ~10 pings was 11.8 ms.
- 2026-11-06: one message through B works end to end, headless. Chat → Jev (0.1–0.25 s) → mix engineer → claim →
  plan → adapter → ramp on the next beat → reply, about 1–1.5 s in all at 120 BPM, most of it the wait for the beat
  and the one-beat ramp. No language model involved.

- 2026-11-06: the overview. Opening the team view on a project gets the Team Lead's three lines (Music, Style,
  Tracks) from Claude Haiku 5.5 at low effort in 5–8 s, about 1,500 tokens in and 1,000 out (most of it thinking).
  On the test's one-bar sketch it read A minor, Am → F, four on the floor, "house sketch", and named every track.

- 2026-11-06: three members and the Team Lead, during playback, in the smoke test: `@arranger drop the keys out at
  the next bar and bring them back two bars later` (mute, then unmute two bars on), `@effect_designer give the keys
  a big lush reverb` (Dattorro Reverb), and `@team_lead bring the drums down a bit and put an echo on the keys`
  (split to the mix engineer and the effect designer: drums -3 dB, a Delay on the keys). Each Claude call is Haiku,
  1–3 s; the effect designer reads ~8k tokens (the catalog's effects with their parameters), the others ~1–1.5k.
  Direction to edit is 4–7 s, so "the next bar" usually lands a bar or two later than the model chose.

- 2026-11-06: the open path. `@team_lead extend all the clips so they run for 16 bars` went to the utility (and was
  logged as work done by hand); on Haiku it looked at the regions, set their lengths in one script, checked and
  reported, in 9 s. A script that set the volume of a fader the producer was holding was undone, and it said why.
  Script plus fixed operation: "add a track called Lead at -30 dB, then fade it up over 8 beats" made the track in
  a script and faded it with the volume tool the next round, in about 20 s.

- 2026-11-07: the utility on Opus 5.5, then Claude Code live, on "slowly evolve this into a lofi girl beat"
  (project_plan/EXPERIMENTS.md, G). The utility needed more rounds, memory across messages and edits that don't
  block; with them, Opus did the whole transformation in one reply for ~$0.50. Claude Code still did better by
  reading openDAW's source. One of its scripts crashed the audio engine with an out-of-range value; scripts are now
  guarded (`page/Guard.ts`, tested in the smoke test with the value that crashed it), and an engine restart after a
  crash undoes the agent's latest edit first (tested with a real crash, headless). Nothing is the producer's by
  default any more: tempo and transport are the agents' too. The utility got a notebook and openDAW's source; on
  Sonnet 5.5 it was 8× cheaper and much faster than Opus but less ambitious, and didn't use either. A ramp that a
  later ramp on the same control takes over now reports "handed over" instead of failing.

Known gaps in what's built:

- **Crash safety has limits.** Values in range can still crash a device in combination; the undo on engine restart
  only acts when the agent's edit is still the latest undo step. Tested on a real crash in the smoke test (guard off,
  resonance 0): undone on restart, the producer told, no second crash.
- **The utility can read openDAW's source and keep a notebook, but doesn't reach for either yet** (Sonnet, 2026-11-07).
- **A staged plan sent while the transport is stopped lands all at once,** without a word to the producer.
- **The headless engine stalled once** in the smoke test (2026-11-07): the playhead froze mid-run while the engine
  reported playing, so a fade waiting for a bar never landed. A rerun passed; not seen in a real browser.
- **The utility's conversation is cleared, not summarized,** once past ~60k tokens; what carries over is the notebook
  and the last 12 chat lines.

- **Ramps are value writes every 10 ms, not automation**, applied the way a knob drag is (one undo step). So a
  parameter that already has an automation lane is refused (writing it would switch the lane off until stop), and
  landing is accurate to about 10 ms. Whether this or automation is right depends on looping vs. non-looping
  sessions, which is deferred.
- **Landing and ramps are timed by a Web Worker clock (`page/Clock.ts`), not animation frames** (2026-11-06).
  Chrome stops animation frames for a hidden page (another tab, a minimized window, on macOS a fully covered
  window) while playback continues, so edits used to freeze mid-ramp or never land. A dedicated worker's timers
  aren't throttled that way. Headless Chrome never hides a tab, so the smoke test reports this check as SKIP.
  Verified in a real browser (2026-11-06): the drums were heard getting quieter while another tab was in front, and
  the reply appeared in the chat on switching back (the page doesn't repaint while hidden).
- **Undo shows as the producer's gesture**, not `user`/`undo`: wrapping undo and redo isn't built.
- **Three members' fast lanes.** Volume, pan, mutes and audio effects are fast operations; everything else (notes,
  chords, drum patterns, instruments, MIDI effects, clip lengths) is done by the Team Lead's hands (the utility),
  with scripts, in seconds to tens of seconds. Jev still scores all nine roles; a message for an unfilled one goes
  to the Team Lead. How well Haiku writes musical scripts (reharmonizing, swing) isn't measured yet.
- **The captain and its workers** (2026-11-22, ARCHITECTURE.md "The team's structure"): every message goes to the
  captain, shown as the Team Lead, which hands pieces to workers (fresh utility sessions, in parallel). The full
  team (`ROSTER=team`: Jev routing, the lead's split, members acting on their own) was retired on 2026-11-23; the
  members' fixed operations stay as the workers' tools, and roles come back as workers one at a time. Jev's
  knowledge route (`router.ts`, `pickKnowledge`) isn't wired in for now; on the bench, a message it is sure an entry serves is applied in
  about 150 ms without a model turn (66 of 123 such messages on the bench, none wrong), and it hands the utility its
  candidates otherwise. Not yet run in the studio. It sees the last 12 chat
  lines, so "go on" or "do all of it" refers back. An edit for a later bar answers "scheduled" at once and lands on
  its own, so a staged plan is timed from one playhead instead of waiting out each ramp; a later failure is fed back
  to it, or said to the producer after its reply. On Opus 5.5 (an experiment, config/models.json) it did a real
  lofi transformation but stopped after each 8 rounds; now 30 rounds per message, one conversation with the model
  across the session (cached, so a round pays full price only for what's new), one message at a time.
- **Landing in a loop** (2026-11-07): a bar inside the loop lands the next time the playhead reaches it (the loop's
  start included: it used to wait forever, since the playhead only reaches it by wrapping); a bar past the loop's end
  counts bars of playing, as if the loop were unrolled, so a plan's later steps keep their spacing. Each card lists
  its edits live (waits for a bar, under way, done, not done and why), so a wait or a refusal isn't silent.
- **Planning delay shows as lateness:** a plan made for "the next bar" slides by the bars that passed while it was
  planned, and the reply says so. Preparing ahead (STRATEGY.md) isn't built.
- **Scripts are reported as one opaque edit:** the change stream carries their value changes, not regions or notes
  they add or move. They're only as safe as their checks: rolled back if they throw, undone if they touched a held
  control, values kept in range; nothing stops a script from deleting a track if the model decides to (the prompt
  forbids it).
- **Added and removed effects aren't change events yet** (only value changes are), and their undo is per step.
- **Changes reach the backend and the log, but no member reacts to them yet** (triggers, `diff`).
- **The overview describes a device by its catalog notes, not by its settings:** it says what a Tubular typically
  is (FM, DX7-style), not what this patch sounds like, and it can lean on a typical role (it called a Tubular
  playing chords "an FM electric piano"). Presets aren't read yet. Nothing reads the overview back yet: members work
  from the snapshot.
- **The refresh button appears after any box graph update,** UI state such as selection included, not only edits.
- **The custodian (noted 2026-11-25, not built):** the page's guards (`page/Adapter.ts`: overlaps, played bars,
  automation lanes, ceilings, limiter, the producer's transport) are TakeDo's custodian: code, not an agent, so
  musical agents never implement openDAW's constraints. Most guards refuse with an explanation, costing the agent a
  turn; where the fix is unambiguous they should repair and say so instead: end the earlier of two overlapping regions
  where the later starts; with the loop on, write a laned control's change into its lane rather than refusing.
  Deferred: in 534 logged sessions real refusals are rare (most of the 260 failures are the smoke test triggering each
  guard on purpose). Later, an export-prep pass (tidy the many small automation regions, label parked parts, check the
  arrangement end to end) could use judgment, off the live path.
- **Jev in front of the workers (tried 2026-11-25, reverted):** before a worker's first turn, Jev picked the knowledge
  entry best fitting its piece from its shortlist, given to the worker in full so it needn't read it. In jam-norec it
  changed nothing measurable: workers read the knowledge base in 2 of 6 jobs with or without the pick, and the run took
  as long (90 s of worker time against 80 and 98 s). A worker's time goes into writing notes, which Jev can't do; Jev
  pays off in front of the Team Lead (the mix and effect paths, `fastpath.ts`), where a whole model turn is skipped.
