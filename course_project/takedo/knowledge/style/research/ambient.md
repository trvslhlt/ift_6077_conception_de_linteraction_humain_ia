# Ambient (Eno, Harold Budd, Stars of the Lid)

## Defining traits
- **Rhythm de-emphasised**: often beatless; at most a "barely-there rhythmic undercurrent" under pads; slow tempos (roughly 60-80 BPM or free). https://blog.landr.com/how-to-make-ambient-music , https://www.native-instruments.com/blogs/blog/7-ways-to-amp-up-the-atmosphere
- **Drone** as the harmonic anchor: a single note or chord held for a long time; bass optional, often absent. https://splice.com/blog/how-to-make-ambient-music/ , LANDR
- **Pads** with long attacks and slow, subtle movement (filter/tuning drift) so they don't sit static. https://www.musicradar.com/tuition/tech/26-essential-ambient-production-tips , LANDR
- **Harmony**: mellow/melancholic, slow changes; I-V-IV, I-V-vi-IV, I-IV-vi most common in an ambient corpus; extended colours (maj7, add9) and clusters. knowledge/pattern/prog-ambient-*.json, LANDR
- **Melody**: optional, sparse, repeating motifs that change slowly; reverbed piano is a classic source (Eno's Music for Airports 1/1); arpeggios are a staple. https://splice.com/blog/how-to-make-ambient-music/ , LANDR
- **Space**: high wet levels, long decays, damped distant reverb, delay before reverb; watch low-mid build-up. MusicRadar 26 tips, LANDR

## What the template captures
- New pattern/ambient-pulse (4 bars: soft kick on bars 1 and 3, faint off-beat hats, two woodblock taps) on the CR-78 at -20 dB, low-passed at 2.5 kHz; no backbeat.
- Drone: TB-BASS 2 held, low-passed at 350 Hz, -15 dB.
- Pad chords (Curved Air, held) on an 8-bar progression of two-bar chords: Iadd9 IVmaj7 vi9 IVadd9 (minor: i9 VImaj7 iv9 VImaj7); chorus-drift delay and a 120 Hz cut for the low mids.
- Lead: soft Grand Piano (velocity 0.3) in a long dark 3/8 echo, 8-bar phrase (was Celeste); Bowed Glass pad and a two-notes-a-bar harp kept.
- Space: decay 0.93, damping 0.6, 40 ms pre-delay; 3/8 echo.

## What the engine can't express
- Truly beatless: a template can't remove the song's drums, so it replaces them with the faint pulse (leave out drums by asking).
- Slow pad movement over minutes (filter sweeps, tape-loop phasing of different lengths), field recordings, reverse/granular textures.
- The lead writer phrases a call/answer every bar; real ambient melody is sparser.
