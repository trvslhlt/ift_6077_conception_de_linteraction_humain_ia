# Notes

## Checklist
- [x] write a demo
- [x] make a video of the demo 
- [] write presentation
- [] restart docker
- [] restart chrome

## Outline

- INTRO
    - a system for composing and performing music
    - core idea: a request becomes a live, reversible change to the producer's own project, with its own controls
        - no feature list: one general move that works on anything the DAW can do, so the uses are open-ended
    - why that's general
        - reach: agents edit the producer's whole project (tracks, notes, effects, automation, tempo), not content made to the side (instrument swap, crusher, tempo glide)
        - ownership: each change belongs to its request; ✓ keeps it, ✗ takes it back, even halfway; safe to try things, which is where new uses come from ("now jazz" then ✗)
        - controls per request: the system builds the handle your intent needs (DnB dial, level dial, crusher panel); the interface grows to fit the use (DnB slider)
        - time, both ways: changes land on bars and glide during playback, never stopping the listening; your hands are input too, a gesture becomes automation ("vary the crunch like I did")
    - the pairing: reach without reversibility is risky; reversibility without reach is a toy
    - spoken version: "Most AI music tools generate content through a narrow set of features. This one gives agents the producer's own instrument, the whole DAW, while it plays. Every request becomes changes it owns, can take back, and gets controls for. Since a request can be anything the DAW can do, so can the uses."
- DEMO
    - team analyzes project
        - show controls
    - what is the point?
        - full range of expression from casual to formal/technical 
    - how to improve
        - more control variety
        - additional ways to refer
        - technical
            - agent's able to monitor results
        - additional input modalities
        - analysis: learning concretely about how you work, your style
- CONCLUSION
    - The approach applies to any rich tool a person works in: agents with the tool's full reach, changes owned by the request that made them, and controls built for each intent. Music is the hardest case because it never stops playing.
    - enablements
        - communal creation
            - distributed DJ at an event
            - live stream chat driving the content
        - remove accessibility barriers (e.g. by addint voice to text)
        - dynamic macro controls
    - domain transfer
        - video 
        - game development (even player as last-leg game developer, or game play as development)


## Script (from session fa9b8dd5, 2026-12-07, reordered)

Steps marked *new* weren't in that session; timings are from that session and later runs.

1. **Open.** The team analyzes the project; the cards show starter controls (composer's tempo, arranger's parked parts, sound designer's EQ).
2. **Bring in a parked part.** The arranger's switch brings in the walking bass at once.
3. **"half-time main melody".** At once, by code: from the next bar the melody plays at half speed, same notes. Do it before the style change, while the original melody is the one playing (after a restyle it goes to a worker, 30 s or more). "return to the original" at the end brings the melody back at full speed (fixed 2026-12-08: it used to go silent).
4. **"make it dnb".** By code: the reply and the first change at once (0.1 s); 808/909 drums, a 303 bass, a Rhodes come in one at a time, the tempo climbs from 136 to about 170 over 4 bars, and the DnB slider appears.
5. **DnB slider.** Move it to the middle, then back up: a blend between the song before and DnB, by code, at once.
6. *New.* **"switch the vibraphone to a new instrument".** A new sound in about 5 s; a choice of other sounds appears on the sound designer's card, and each pick switches at the next beat.
7. **"add voice pads".** By code: playing in about 4 s, fading in from the next bar; other pad sounds on the composer's card.
8. **Change your mind: "now jazz", then ✗ on its card while it's still coming in.** Within a couple of bars the song glides back to the DnB version: the jazz parts fade out and park, the DnB parts come back as they were, and the jazz controls clear. Nothing dips to silence.
9. **"add a bit crusher".** No part named, so it goes on the master, by code, at once; its panel (crunch, bits, mix, on) on the sound designer's card. Ride the crunch by hand for a few seconds: it changes as you move it.
10. **"vary the crunch like I did".** The Team Lead turns your gesture into automation by code in about 3 s: your range and pace, its order varied, so similar rather than a replay. With the loop off it keeps going (an 8-bar pass repeating) until you stop it.
11. **"return to the original".** Back to how the song opened in 4 bars, no dip in level: the DnB parts fade out, the crusher switches off (its automation with it), and the walking bass parks again, as it was at the start. About 3 s (session 7c52f42f).

Audio held up: a few dropouts of 100 to 200 ms while styles landed.
