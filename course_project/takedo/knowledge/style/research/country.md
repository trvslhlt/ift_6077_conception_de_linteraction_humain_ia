# Country (modern Nashville): research notes

## Defining traits
- **Drums**: two classic grooves. The train beat (steady 8ths on the snare, accents on 2 and 4, quarter-note kick; "Folsom Prison Blues"). The two-beat / boom-chick (kick "boom" on 1 and 3, snare "chick" on 2 and 4), suited to dance tempos. Country waltz and shuffle also appear. Sources: https://drumeo.com/beat/?p=18125, https://pas.org/pas-blog/country-music-grooves-variations-on-the-classics/, https://www.guitarworld.com/lessons/how-to-play-over-a-country-train-beat
- **Bass**: alternates the chord's root and fifth on the strong beats (boom-chick), sometimes doubled in 8ths. Sources: https://www.dummies.com/art-center/music/bass-guitar/how-to-play-country-rock-style-grooves-on-the-bass-guitar/, https://www.notreble.com/?p=113011
- **Harmony**: I-IV-V is the backbone, and I-IV-I-V is the honky-tonk variant. Pop-country uses I-V-vi-IV, and the secondary dominant II7 is common. Major keys G, D, A, E; G is the most common. Sources: https://musicproductionwiki.com/articles/how-to-make-country-music, https://emastered.com/blog/country-chord-progressions, https://musiversal.com/blog/learn-country-chord-progressions
- **Instruments**: the strummed acoustic guitar is the foundation. Pedal steel is "one of the most identifiable" sounds, with fiddle, banjo, Telecaster twang and honky-tonk piano around it. Sources: https://violetrecording.com/how-to-make-country-music/, https://www.premierguitar.com/artists/pedal-to-the-metal-a-short-history-of-the-pedal-steel-guitar?page=2
- **Mix**: clean, warm and organic. Vocal and acoustic guitar up front, acoustic instruments given room, minimal synthetic processing. Sources: https://violetrecording.com/how-to-make-country-music/, https://beatkey.pages.dev/how-to-make-country-music
- **Tempo**: about 80-140 BPM (sources vary). Source: https://violetrecording.com/how-to-make-country-music/

## What the template captures
- A new drum pattern, `pattern/country-two-step` (boom-chick). The train beat stays available as `gmd-country-beat-1`.
- Bass on the root on 1 and 3, with a round tone: the "boom".
- Steel-string acoustic strumming D D-U U-D-U with accents on 2 and 4 (`x...X.x...x.X.x.`).
- The progression I-IV-I-V7 in G major.
- Hawaiian Guitar (lap steel) as the pedal-steel lead.
- A Honky-Tonk Piano pad layer (KEPT, tagged "country") replacing the organ.
- The kept banjo arp, unchanged.
- Bass switched from Pick Bass (tagged "corny") to Finger Bass.
- Tempo 80-130.

## What the engine can't do
- The root-fifth alternation: the bass is root only. Root on 1 and 3 is the closest.
- Pedal-steel bends and swells.
- Fiddle fills (no second lead).
- Chicken-pickin' Telecaster licks.
- The bass-note-then-strum of a guitar boom-chick: the chords strike whole.
