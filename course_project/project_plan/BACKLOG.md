# Backlog

Work not started yet, for the producer to review and prioritize. Unordered until then. Each item says where it came
from and what's known; the design docs (FEATURES.md, INTERACTION.md) hold the decided behaviour.

## Compose or Perform, picked before the chat opens

**From.** 2026-12-03, decided by the producer (INTERACTION.md, "Modes"), after the review of session 8805f711: the
808 parked while playing was muted only from bar 21 and kept playing under the new kit, the Team Lead's fix was
refused for its automation, and the acoustic kit couldn't go in before bar 8. Fixes both.

**Where the guess lives today** (to be replaced by the mode): `jamming` (backend/src/knowledge.ts), the loop-off
branches in takes.ts and members.ts, the prompt line on the producer's recording (utility.ts), and in the page
`Adapter.#jamming`, the take rule (the played-bars check in scripts), the lane refusals and the glides.

**Proposed.**
1. Built 2026-12-03: the picker in place of the chat, the mode in the session log and kept by the backend (and
   picked in the smoke test and the scenarios, `"mode"` in a scenario, perform if not set). Not yet: in the snapshot.
2. Built 2026-12-03: the page in Compose: every edit lands at once (no bar waited for), no played-bars check, no
   glide added, a plain set written to the setting for the whole song, clearing its automation (no refusal). The mode
   is in the snapshot. Still to come: automation asked for written into the lane at once (an automate operation).
3. The page in Perform: as today.
4. Built 2026-12-03: the backend: `jamming`, the plan slide and the takes' timeline check are off in Compose;
   members and the Team Lead get the mode and what it means with every job and turn.
5. Scenarios carry a mode. A compose scenario: playing with the loop off, swap the drum kit; the new kit plays from
   bar 1 and the old one is silent throughout.

## A member does something similar to the producer's demonstration

**From.** The 2026-12-03 session: the producer rode the drums' Crusher crush by hand for about 40 s (a dozen moves,
irregular, between about 0.45 and 0.83), then asked "can you add modulation to crushed, similar to what I was doing?".
The producer: "I am demonstrating a type of action and I wanted the member to do something similar": not a replay of
the moves, and not a regular wave. FEATURES.md, "Requests by demonstration", is the design; none of it is built in
TakeDo yet.

**What happened instead.** The sound designer wrote three ramps (0.4 → 0.9 → 0.4) that played once. The `modulate`
plan built since (sine or triangle, looping) is a regular wave, also not what was asked.

**Why it can't work today.**
- Members never see the demonstration: `Coordinator.handChanges` folds the producer's moves into one net change per
  parameter ("Crush 0 → 0.71, 40 s ago"), so the shape, rhythm and range of the gesture are lost.
- Members can write only ramps, or `modulate`'s sine and triangle, not a curve of their own.

**Proposed.**
1. A member sees the demonstration: the recent moves on the parameter, one by one (where in the bar, from → to, how
   long each took), plus a summary (range ridden, how often it moved, steps or glides, regular or not).
2. Built 2026-12-03 as its own operation, `automate`: points over the song's bars, each a step or a glide, written
   at once into the lane and replacing what's there (with the loop on, a span inside the loop plays every pass).
   Members still don't see the demonstration's moves (step 1).
3. The member is told to match the demonstration's character (range, density and speed of moves, steps vs glides,
   irregularity) in its own way, neither copying it nor substituting a regular wave.
4. A "how wide" dial scales the member's curve around its middle instead of starting a new wave.
5. A scenario: an irregular, steppy hand ride on the crush, then "something similar"; the result has a similar range
   and rate of change, isn't a smooth regular wave, and isn't a copy.

**Open.** FEATURES.md's version refines the gesture itself ("keep the producer's gesture recognizable"); the
producer's 2026-12-03 words ask for something similar instead. Which reading applies when, or whether FEATURES.md
should change. Also its other open points: what counts as a burst, and whether the team offers to turn one into
something.

## The producer's hand on a parameter that has automation (a demo overriding the agents' lane)

**From.** 2026-12-03, `modulate` (commit 732a6fe), not tested. A card's direct dial (the starter Crunch dial) can be
bound to a parameter that a modulation, or any agent's automation, is playing on its lane. In openDAW, grabbing a
knob that has a lane switches the lane off until stop (FEATURES.md, "Requests by demonstration"; OPENDAW.md, check
3), so a demonstration ends the agents' control of that parameter for the rest of the take. What the producer hears,
and what the team should say or do, isn't known yet.

**How openDAW does it** (`studio/core/src/project/AutomationSuspension.ts`, read 2026-12-03). Any write through the
parameter adapter while playing (hand, MIDI, our code) suspends that lane's automation; runtime only, nothing in the
project; dropped on pause, stop and stopRecording. There is `engine.suspendAutomation(uuid)` but no resume. The
suspension is per lane: a new device's or track's lanes aren't suspended.

**The producer's idea: duplicates, agents resuming on the new one.** After a demo, a copy of what the hand overrode,
and the agents' automation carries on there.
- Effects: copy (`api.copyEffects`), the copy gets the agents' lane, the original is parked. A device's lanes go
  with it; effect swaps were gapless (OPENDAW.md, check 7). The card dial rebinds to the copy; grabbing it again
  repeats the cycle. Cheapest case.
- Tracks: works (a new track was gapless, check 7) but doubles the instrument and its strip, and dropouts grew with
  devices and updates in the producer's sessions. Only for an instrument's own parameters.
- Takes: TakeDo snapshots, not openDAW components; suspension doesn't touch them (a recall is refused on a laned
  parameter with the loop on, a TakeDo rule).
- Watch for: the copy starting at the value playing (no jump); parked originals piling up (parked parts are never
  deleted); the team knowing a card dial now points at a different device.

**Cheaper for TakeDo's own card dials.**
1. Write the hand into the lane instead of the field, as the page already does for recorded loop-off gestures
   (`Adapter.#handDone`): no suspension, agents keep the lane. With the loop on, the lane repeats every pass, so the
   hand's move would need to stay in its pass.
2. A resume in openDAW (TakeDo already carries `opendaw.patch`): re-arm the lane when the hand lets go. The engine
   side, in openDAW's audio engine (likely the WASM core), isn't read yet.
Neither covers openDAW's own knobs in the studio; there, duplicates (or the resume patch) are the way.

**Suggested.** Card dials: hand into the lane, or resume on let-go. The studio's knobs: effect copies, track copies
as the fallback for instrument parameters.

## The offline test count

**From.** 2026-12-03. Recent commit messages report 165 offline tests; `make knowledge` runs 160 (161 after the
fast-path test added that day). Find out whether tests were dropped from the run or the earlier count was wrong.

## openDAW's own widgets on TakeDo's cards

**From.** 2026-12-03, the producer asked whether openDAW's UI widgets can be reused; maybe later. The card dials are
hand-made today (a range input under a drawn knob, page/TakeDoPanel.tsx).

**What's known.** The page is built inside the studio (compose mounts page/ at packages/app/studio/src/takedo), with
the same JSX, and already imports a studio component (`@/ui/components/Icon`), so `Knob`, `ParameterLabelKnob`,
`VolumeSlider`, `Checkbox`, `RadioGroup`, `PeakMeter`, `NumberInput` and `ControlBuilder.createKnob` are one import
away, styles included. Two catches:
- Direct dials: openDAW's knobs write the parameter themselves, past what `Adapter.setAsProducer` does (writing past
  the recorder while recording, the 10:54 crackle fix in 09118b5; one undo step and one reported change per gesture;
  macros over several parameters with their own ranges; lanes). They'd need their writes routed through it.
  `ControlBuilder.createKnob` would add openDAW's automation menu and MIDI learn.
- Intent dials: the drawn `Knob` can show a lib-std `DefaultParameter` holding the dial's position, but the dragging
  and labels live in `ParameterLabelKnob` and its helpers, which expect a real parameter with editing; TakeDo would
  keep its own "let go sends the direction".
- Studio components are openDAW internals, not an API: a bump of the pinned commit can break the imports (the page
  already leans on internals). Sizes and colours are set for device panels, to adjust for the cards' member colours.

**Suggested.** Reuse the visuals (`Knob`, `PeakMeter`, `Checkbox`) with TakeDo's own wiring; `createKnob` only where
openDAW's automation menu and MIDI learn are wanted on a card, with its writes routed through TakeDo.
