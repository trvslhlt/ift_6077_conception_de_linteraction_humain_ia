# Indie (indie rock / indie pop): research notes

## Defining traits
- **Drums**: simple and consistent. Kick on 1 and 3, snare on 2 and 4, fills busier. Played or programmed to sound live and humanized, punchy and "dirty". Sources: https://www.ujam.com/tutorials/the-ultimate-guide-to-indie-rock/, https://mixdownmag.com.au/features/10-essential-indie-rock-music-production-techniques/
- **Bass**: plays the root of each chord, often in repeated 8ths alongside a steady floor-tom rhythm, kept simple. Source: https://www.ujam.com/tutorials/the-ultimate-guide-to-indie-rock/
- **Guitars**: jangly clean guitars (Rickenbacker 12-string / Telecaster / Jazzmaster lineage: the Byrds, the Smiths, R.E.M.). A clean rhythm guitar is paired with a crunchy one. Sources: https://www.premierguitar.com/lessons/rhythm/jangly-guitar-lesson, https://www.riffhard.com/how-to-write-indie-rock-guitar/, https://mixdownmag.com.au/features/10-essential-indie-rock-music-production-techniques/
- **Harmony**: diatonic major-key loops such as I-vi-IV-V and its rotation vi-IV-I-V. Major 7th colour on I or IV. Sources: https://emastered.com/blog/indie-chord-progressions, https://online.berklee.edu/takenote/common-chord-progressions-and-how-to-make-them-your-own/, https://dandipiero.substack.com/p/the-big-feelings-chords-progression
- **Character**: raw and gritty but clear. Mid-forward guitars, lighter compression than louder genres, rooms with character, quirky melodies and odd extra instruments (glockenspiel in indie pop). Don't hard-pan every guitar and empty the middle. Sources: https://www.izotope.com/en/learn/3-tips-for-mastering-indie-rock, https://mixdownmag.com.au/features/10-essential-indie-rock-music-production-techniques/
- **Tempo**: no source pinned it down. The template keeps about 100-140 BPM (typical of indie rock songs).

## What the template captures
- A new drum pattern, `pattern/indie-floor-tom`: kick 1 and 3, snare 2 and 4, loose humanized 8th hats, and a soft floor-tom pulse.
- Finger Bass on root 8ths, replacing the Pick Bass (tagged "corny"; rejected for shoegaze as corny).
- Clean Guitar strumming an 8th pattern with 16th pickups, through the existing chorus.
- The progression I-vi-IVmaj7-V, or i-VI-III-VII in minor.
- A 12-String Guitar arpeggio layer for the jangle, replacing the strings pad.
- An Overdrive Guitar pad layer, low, for the crunch underneath.
- Glockenspiel hook lead on 8-bar phrases.
- Guitars spread but not hard-panned.

## What the engine can't do
- Drum fills.
- Bass movement beyond roots.
- Quirky, non-chord-tone melodies: the lead is written by fixed code from chord tones.
- Guitar tone details like a Jazzmaster's twang, only approximated by the soundfont presets.
- The 12-String Guitar and Overdrive Guitar sounds are unauditioned (unmarked).
