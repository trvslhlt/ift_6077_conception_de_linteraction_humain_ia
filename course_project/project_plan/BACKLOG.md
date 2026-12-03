# Backlog

Work not started yet, for the producer to review and prioritize. Unordered until then. Each item says where it came
from and what's known; the design docs (FEATURES.md, INTERACTION.md) hold the decided behaviour.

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
2. `modulate` takes a drawn curve: points over a cycle of a few bars, each a step or a glide, looping as now.
3. The member is told to match the demonstration's character (range, density and speed of moves, steps vs glides,
   irregularity) in its own way, neither copying it nor substituting a regular wave.
4. A "how wide" dial scales the member's curve around its middle instead of starting a new wave.
5. A scenario: an irregular, steppy hand ride on the crush, then "something similar"; the result has a similar range
   and rate of change, isn't a smooth regular wave, and isn't a copy.

**Open.** FEATURES.md's version refines the gesture itself ("keep the producer's gesture recognizable"); the
producer's 2026-12-03 words ask for something similar instead. Which reading applies when, or whether FEATURES.md
should change. Also its other open points: what counts as a burst, and whether the team offers to turn one into
something.

## The producer's hand on a parameter that a modulation is playing

**From.** 2026-12-03, `modulate` (commit 732a6fe), not tested. A card's direct dial (the starter Crunch dial) can be
bound to a parameter that a modulation is now playing on its automation lane. In openDAW, grabbing a knob that has a
lane switches the lane off until stop (FEATURES.md, "Requests by demonstration"; OPENDAW.md, check 3). What the
producer hears, and what the team should say or do, isn't known yet.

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
