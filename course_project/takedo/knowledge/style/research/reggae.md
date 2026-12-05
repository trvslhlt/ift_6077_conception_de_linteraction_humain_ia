# Reggae / dub (roots, King Tubby, Augustus Pablo, Lee Perry)

## Defining traits
- **Tempo** 60-90 BPM (riddims 50-100, one-drop roots usually 70-80). https://www.wayneandwax.com/org/lessons/roots-riddim-tutorial.html
- **Drums: the one drop** — nothing on beat 1, kick and snare/rim together on 3, steady hats; rockers and steppers are the other two grooves; turnarounds only every few bars. https://www.soundonsound.com/techniques/dub-mixing , https://en.wikipedia.org/wiki/One_drop_rhythm , https://splice.com/blog/reggae-chord-progressions/
- **Bass** is the lead instrument of dub: loud, deep, treble and mids rolled off, melodic but spaced, often resting on beat 1 (Aston Barrett "drops the 1"), repeated roots and fifths, accents off the main beats. https://reverb.com/news/learn-to-play-the-bass-techniques-of-bob-marley-and-the-wailers-aston-barrett , https://www.wayneandwax.com/org/lessons/roots-riddim-tutorial.html , https://www.soundonsound.com/techniques/dub-mixing
- **Harmony**: I-IV, I-V, I-ii, I-bVII vamps of two to four chords, mostly major in a dub corpus (dub: I-IV-V, I-V-IV most common); Pablo's own "Far East" is minor, but the producer's rule keeps this template major. https://splice.com/blog/reggae-chord-progressions/ , knowledge/pattern/prog-dub-common-*.json, https://www.encyclopedia.com/education/news-wires-white-papers-and-books/pablo-augustus
- **Skank**: short muted guitar/piano chop on every off-beat eighth ("and"); **organ bubble**: a double-time shuffled organ on the 16ths around the off-beats. https://www.soundonsound.com/techniques/dub-mixing , https://splice.com/blog/reggae-chord-progressions/
- **Lead**: melodica (reedy, plaintive, "vaguely Middle Eastern"), horns, bluesy lines, brought in and out by the mix. https://trouserpress.com/reviews/augustus-pablo/ , SOS dub-mixing
- **Space**: tape echo with long feedback (repeats heard 4-5 times, high end filtered on the return), spring reverb "shots" on single snare/chop hits, filters, drop-outs, the mix desk played as an instrument. SOS dub-mixing, https://en.wikipedia.org/wiki/King_Tubby

## What the template captures
- One drop: kept the producer's own pattern/dub-one-drop and Room Kit; tempo 65-85.
- Bass: now a Fretless Bass (round, warm) low-passed at 600 Hz, -7 dB (the loudest part), on a 2-bar rest-on-the-one rhythm `..X.x...X..x......X.x...X...x.x.` (silent on 1, accent on 3 with the kick drop). Finger Bass removed: the library notes say it sounds like slap.
- Skank: kept "..x...x...x...x." at 0.25 beats (the producer's), moved higher (57-72), thinner (HPF 300, presence bump) with a spring-like short reverb.
- Harmony: major I-IV-I-V (F major key kept); minor fallback i-iv-i-v.
- Harmonica lead kept (the producer's melodica stand-in), 8-bar phrase, dark 3/16 tape echo.
- Organ held soft underneath; marimba off-beat arp kept (named in the producer's rule).
- Space: 3/16 echo, feedback 0.6, dark filter; short damped reverb; bass and kick dry.

## What the engine can't express
- The organ bubble (double-time chord shuffle): layers hold or arpeggiate single tones, so the organ is held as a pad.
- Bass lines are roots only: no fifths below, no melodic runs (dub bass is melodic).
- Dub mixing moves: drop-outs, echo throws on single hits, spring "shots", feedback swells, high-pass sweeps — none are automated by a template.
- Rim-only echo: sends are per role, so the whole kit shares the drum echo send.
