# EDM (festival big room / progressive house): research note

## Defining traits
- **Tempo** 126-128 (NI progressive house), packs 128-130. [NI progressive house](https://www.native-instruments.com/blogs/blog/progressive-house), [Loopmasters big room](https://www.loopmasters.com/products/1079-Monomade-Presents-Big-Room-Progressive-House)
- **Drums** kick on every beat, 909 claps on 2 and 4 layered with a low snare, closed+open hats on the off-beats, a shaker in accented 16ths (vel 68/94/85/97), 16th snare rolls in builds. [NI progressive house](https://www.native-instruments.com/blogs/blog/progressive-house), [Splice: Spinnin' big room](https://splice.com/blog/spinnin-records-big-room-house/), [Attack big room house](https://www.attackmagazine.com/technique/beat-dissected/big-room-house/)
- **Bass** one-note clubby rhythm following the kick, sidechained for the pump. [NI progressive house](https://www.native-instruments.com/blogs/blog/progressive-house), [Splice](https://splice.com/blog/spinnin-records-big-room-house/)
- **Harmony** short minor four-chord loops: i-VI-III-VII (Am-F-C-G), i-III-VII-VI ("Levels"), i-VI-VII; major vi-IV-I-V. [NI EDM chord progressions](https://www.native-instruments.com/blogs/blog/edm-chord-progressions), [LANDR EDM progressions](https://blog.landr.com/edm-chord-progression)
- **Chords/lead** supersaw chords as sustained pumping pads or off-beat stabs; bright detuned supersaw lead, semi-plucked, hook high; 1/16 up-down arp; dotted-8th delay, big hall. [NI progressive house](https://www.native-instruments.com/blogs/blog/progressive-house), [Splice](https://splice.com/blog/spinnin-records-big-room-house/)
- **Mix** everything ducking under the kick, wide, bright, limited hard.

## What the template captures
- New groove `pattern/edm-bigroom` (4 bars: clap+snare on 2/4, off-beat hats, accented shaker, snare roll at the end); shaker pad added to the kit.
- Bass Synth Bass 1 rolling on the 16ths between kicks `.xxx.xxx.xxx.xxx`.
- Polysynth chords as off-beat stabs `..x...x...x...x.` 0.45 beats long (an off-beat stab that stops at the next kick, the sidechain shape) plus the Tidal pump; progressions `i VI III VII` / `vi IV I V`.
- Stoned supersaw-ish lead high, 8-bar phrase; Sweep pad and 16th pluck arp kept.

## What it can't
- No true supersaw (no unison/detune control on the soundfont/preset sounds) and no real sidechain compressor (Tidal approximates).
- No build/drop arrangement (risers, chords dropping out in the drop): the template is one loop.
