# Synthwave (retrowave, outrun)

## Defining traits
- **Tempo** 80-118 BPM, many tracks 100-110; faster for darker styles. https://www.ujam.com/tutorials/how-to-synthwave-drum-patterns/ , https://www.native-instruments.com/blogs/blog/synthwave
- **Drums**: 80s machines (LinnDrum, TR-707/808); kick 1 and 3 (plus the and of 2), snare 2 and 4 with gated reverb (reverb cut short by a gate or sidechain), 16th hats quiet and dropped under the snare; some tracks four on the floor. UJAM, NI, https://www.edmprod.com/how-to-make-synthwave/ , https://emastered.com/blog/how-to-make-synthwave
- **Bass**: synth bass following the chord roots in driving 8th notes (or off-8ths against the kick). https://www.native-instruments.com/blogs/blog/synthwave , emastered
- **Harmony**: four minor chords looped (i-VI-VII, i-VI-III-VII, i-v-VI-VII); major I-V-vi-IV also common. emastered, knowledge/pattern/prog-synthwave-common-*.json
- **Chords/pads**: saw pads and analog synth strings, held; pumping by sidechain from the kick. edmprod, NI
- **Lead/arp**: bright simple, catchy lead (square or brassy), 16th-note pluck arpeggios mixed low; chorus, delay, big reverb. edmprod, NI

## What the template captures
- New pattern/synthwave-drive (2 bars, LinnDrum): kick 1, 3 + pushes, snare+clap on 2 and 4, 16th hats skipping the backbeats, open hat at the turnaround.
- Gated reverb: the drum chain is now a Dattorro reverb into a Gate (hold 120 ms) then a compressor.
- Bass: Square Bass on straight eighths `X.x.x.x.X.x.x.x.` on the roots.
- Chords: Synth Strings held, i-VI-III-VII in A minor (major I-V-vi-IV), chorus plus a Tidal pump; Polysynth pad pumping too.
- Lead: Retro Square, 8-bar phrase, dotted-eighth echo. Arp: Retro Pluck 16ths, high-passed with an eighth echo.

## What the engine can't express
- True kick-keyed sidechain: Tidal fakes it with a quarter-note volume pump.
- The gate acts on the whole kit's reverb, not the snare alone.
- Lead glide/portamento, vocoder, filter sweeps; octave-jumping or syncopated bass lines beyond root hits.
