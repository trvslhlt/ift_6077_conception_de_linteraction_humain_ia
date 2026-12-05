# Rock: research notes

## Defining traits
- **Tempo**: mostly 110-140 BPM, classic rock around 120; below about 90 is a ballad, above about 160 is punk. Sources: https://violetrecording.com/how-to-make-rock-music/, https://beatkey.pages.dev/how-to-make-garage-rock-music
- **Drums**: a straight backbeat. Kick on 1 and 3 (often with an extra 8th), snare on 2 and 4, even 8ths on the hats or ride, on a big live kit. Sources: https://www.drumeo.com/beat/a-drummers-guide-to-rock/, https://blog.zzounds.com/2017/10/06/foundational-beats-rock-drums/, https://www.soundbrenner.com/blogs/articles/rock-beat
- **Bass**: locks tight with the kick and mostly plays the chord's root, often as driving 8ths. Sources: https://violetrecording.com/how-to-make-rock-music/, https://emastered.com/blog/how-to-write-a-rock-song
- **Harmony**: power chords (root and fifth) in guitar keys (E, A, D). The Mixolydian I-bVII-IV ("A-G-D") is the classic-rock sound; minor-key rock uses i-bVI-bVII. Sources: https://www.native-instruments.com/blogs/blog/rock-chord-progressions, https://bennysutton.com/chords/the-1-flat7-4-1-chord-progression, https://musictheory.pugetsound.edu/mt21c/SubtonicVIIinPopMusic.html
- **Guitars**: distorted rhythm guitar, often double-tracked and panned wide, playing chugging 8ths. An overdriven lead guitar on top, and a Hammond organ in classic rock. Sources: https://www.dummies.com/article/academics-the-arts/music/instruments/guitar/guitar-rhythm-styles-149137, https://www.izotope.com/en/learn/6-tips-for-mixing-good-ol-fashioned-rock-and-roll
- **Mix**: loud and saturated, with strong low mids, a room sound on the drums, and bus compression. Source: https://www.izotope.com/en/learn/6-tips-for-mixing-good-ol-fashioned-rock-and-roll

## What the template captures
- Tempo 100-140 and key A major.
- The drum groove `gmd-rock-beat-1`, a human straight-8th backbeat, on the Power Kit.
- Finger Bass (KEPT, tagged "rock, real") striking root 8ths, replacing the Pick Bass (tagged "corny").
- Distortion Guitar chugging accented 8ths (`X.x.x.x.X.x.x.x.`), high-passed with a mid crunch.
- The progression I-bVII-IV-I, or i-bVI-bVII-i in minor.
- An overdriven guitar lead on 8-bar phrases.
- A Hammond pad and a clean-guitar arpeggio as layers.
- A room reverb, a quarter-note echo on the lead, and master glue plus a limiter.

## What the engine can't do
- True power chords: the engine voices full triads.
- The second, double-tracked rhythm guitar panned opposite: there is one chords role. The organ sits on the other side instead.
- Bass fills or a pick attack: the bass is the root only.
- Palm muting versus open strums.
