# Funk: research notes

## Defining traits
- **The one and the drums**: everything lands on the one, the downbeat of the bar. Kick hard on 1 with syncopated 16th kicks. The backbeat is cracked on 2 and 4, with soft snare ghost notes on the "e"s and "a"s (never three in a row). One-handed 16th hats with alternating velocity, open-hat "barks". Sources: https://guitarworld.com/features/bootsy-collins-james-brown-said-son-just-slow-down-and-give-me-the-one, https://funkydrummer.com/school-of-funk/lesson-10, https://musicradar.com/how-to/how-to-program-a-funky-drummer-style-midi-break-in-your-daw, https://musicradar.com/tuition/tech/how-to-add-groove-and-pace-to-a-beat-using-ghost-notes-625526
- **Bass**: leads the band. Plays the one, then 8ths, a syncopated 16th figure and a rest on beat 3. Root-octave leaps highlight the syncopations; short, percussive (finger or slap). Sources: https://www.guitarworld.com/features/bootsy-collins-on-parliaments-pfunk, https://www.muzines.co.uk/articles/touching-bass/5564?theme=1, https://musicradar.com/tuition/bass/the-basics-of-funk-bass-595034
- **Harmony**: few changes. A static one-chord vamp, or two chords alternating (minor 7th to a dominant: a Dorian i7-IV9). Dominant 9ths (Jimmy Nolen), small 2-3-note voicings. Sources: https://en.wikipedia.org/wiki/Funk, https://pianowithjonny.com/piano-lessons/funk-chords-the-complete-guide/, https://www.musicradar.com/how-to/develop-funk-rhythm-guitar-grooves-with-these-classic-chord-vamps
- **Comping**: rhythm guitar "chank" (muted 16th scratching). The clavinet plays like a rhythm guitar: short stabs with rests between. Sources: https://www.musicradar.com/how-to/how-to-funk-up-your-keyboard-parts-in-5-easy-steps, https://www.premierguitar.com/articles/Kick_Out_the_Jams_Pick_Up_the_Pieces_Funk_Guitar_101
- **Horns**: short ensemble stabs and hits on top. Source: https://splice.com/blog/what-is-funk-music/
- **Tempo**: about 95-120 BPM; tutorials set grooves at 96-120. Sources: https://www.muzines.co.uk/articles/touching-bass/5564?theme=1, https://musicradar.com/how-to/how-to-program-a-funky-drummer-style-midi-break-in-your-daw

## What the template captures
- A new drum pattern, `pattern/funk-on-the-one`: kick on the one plus 16th syncopations, accented backbeat, ghosts on e/a, 16th hats, an open-hat bark. It replaces `gmd-funk-beat-1`, which has no kick on the one.
- Finger Bass (KEPT, "sounds like slap") on `X.x..x.o....x.ox`: the one accented, a syncopated figure, an octave pop, a beat-3 rest, staccato 0.2 beats.
- Clavinet stabbing off-beat 16ths (`..X..x.x..X..x.x`, 0.2 beats).
- The vamp I9-IV9, or the Dorian i7-IV9 in E minor.
- A muted guitar scratching chord tones on 16ths, as a layer.
- Brass Section stabs/lead on 4-bar phrases.
- A dry, short room.

## What the engine can't do
- A real bass line with 3rds, 7ths or chromatic approach notes: roots and octaves only.
- Slap articulation.
- Horn stabs as rhythmic hits: the lead is a call/answer melody, not a stab pattern.
- Small 2-3-note voicings: full chords are voiced.
- Swing/shuffle feel on the 16ths: the grid is straight.
