# Jazz (small-combo swing): research notes

## Defining traits
- **Drums**: the swung "spang-a-lang" ride: quarter notes with a triplet skip into beats 2 and 4. Hi-hat foot on 2 and 4 as the backbeat. Bass drum feathered on all four beats, felt more than heard. Snare comping "chatter". Sources: https://percussion.byu.edu/jazz-style, https://www.marshall.edu/music/files/Rhythm-Section-Roles-in-standard-swing.pdf, https://moderndrummer.com/2012/01/jazz-drummers-workshop-swing-hi-hat/, https://en.wikipedia.org/wiki/Ride_cymbal
- **Bass**: upright bass walking quarter notes (four to the bar), or a two-feel on ballads and heads. Source: https://www.marshall.edu/music/files/Rhythm-Section-Roles-in-standard-swing.pdf
- **Harmony**: ii-V-I in major and minor (iim7b5-V7-i). 7th chords throughout, with 9th/13th extensions in rootless voicings since the bassist plays the root. I-VI7-ii-V turnarounds. Sources: https://pianowithjonny.com/piano-lessons/rootless-voicings/, https://hub.yamaha.com/keyboards/k-how-to/the-well-rounded-keyboardist-jazz-voicings-part-2/, https://mcgill.ca/study/2024-2025/courses/mujz-170
- **Comping**: rhythm matters more than the voicings. The Charleston (beat 1 and the "and" of 2) and its reverse (the "and" of 1 and beat 3) are the core comping figures, varied. Sources: https://pianowithjonny.com/piano-lessons/jazz-piano-comping-guide-beginner-to-pro/, https://www.learnjazzstandards.com/blog/what-is-jazz-comping/, https://jazz-library.com/articles/comping/
- **Swing feel**: 8ths are played long-short (triplet-based). Source: https://viva.pressbooks.pub/openmusictheory/chapter/swing-rhythms/
- **Sound**: warm, natural room; full dynamics, light compression at most. Horn keys (Bb, F, Eb) are typical.

## What the template captures
- A new drum pattern, `pattern/jazz-swing-ride`: spang-a-lang ride with the skips on the true triplet, hat foot on 2 and 4, feathered kick, soft snare chatter. It replaces `gmd-jazz-beat-1`, which has only a sparse, irregular ride.
- Acoustic (upright) bass four to the bar on the root, with an octave on beat 4 as a stand-in for walking.
- Grand Piano comping a Charleston then a reverse Charleston over 2 bars.
- The progression ii7-V9-Imaj7-VI7 (a ii-V-I with a turnaround) in Bb major; iim7b5-V7-i7 in minor.
- Vibraphone melody on 8-bar phrases.
- A soft quarter-note jazz-guitar arpeggio layer.
- A quiet sax-section background pad (Baritone Sax, KEPT soft attack). It replaces the string pad, which isn't small-combo jazz.
- Tempo 100-180.

## What the engine can't do
- A walking bass line (scale and chromatic approach tones): root and octave only.
- Swung comping and bass: rhythm strings are a straight 16th grid, so the Charleston's "and of 2" lands straight. Only the drum pattern swings.
- Rootless voicings: chords are voiced with roots.
- Brushes versus sticks.
- Improvised, bebop-like lines: the lead is fixed call/answer code.
