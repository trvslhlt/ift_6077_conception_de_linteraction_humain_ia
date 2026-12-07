import type {Snapshot} from "../../shared/protocol.ts"
import {hitOf, type Hit} from "./generate.ts"
import {isDrums} from "./analysis.ts"

// A bass line under the song as it is, written by code (2026-12-07, scenario card-working: "add a jazz bass line" took the
// composer 56 s of a model writing 35 bars of walking quarters by hand, reading the harp's notes bar by bar first). Each
// bar's chord is read from the parts playing it, then the line is written in the style asked, in the song's own bars
// (from bar 1, so whatever bar it lands on it sits under the right chord).

export type BassStyle = "walking" | "roots" | "root_fifth" | "octaves"
export const BassStyles: BassStyle[] = ["walking", "roots", "root_fifth", "octaves"]
export type Chord = { root: number, quality: "major" | "minor" | "dominant" | "diminished" | "minor7" }

const Templates: Record<Chord["quality"], number[]> = {major: [0, 4, 7], minor: [0, 3, 7], dominant: [0, 4, 7, 10], diminished: [0, 3, 6], minor7: [0, 3, 7, 10]}
// Where a bass line sits: openDAW numbers its notes an octave up from the usual (C3 = 60), so 36..55 is C1..G2 there.
const Low = 36, High = 55

// The chord of each bar, 1..bars (index 0 is bar 1), from the pitched parts playing then: each note weighted by how long
// it sounds, more when low and on the bar's downbeat. A bar with nothing playing keeps the chord before it.
export const barChords = (snapshot: Snapshot, skip: ReadonlyArray<string> = []): { chords: Chord[], bars: number } => {
    const beatsPerBar = snapshot.timeline.signature[0]
    const at = (pos: string) => hitOf([pos, 0, 0, 0], beatsPerBar)[0]
    const parts = snapshot.tracks.filter(track => track.kind === "notes" && !track.mix.mute && !isDrums(track) && !skip.includes(track.ref) && !skip.includes(track.name))
    const end = Math.max(0, ...parts.flatMap(track => track.regions.map(region => at(region.to))))
    const bars = Math.ceil(end / beatsPerBar)
    const weights = Array.from({length: bars}, () => new Array<number>(12).fill(0))
    const lowest = Array.from({length: bars}, () => ({pitch: Infinity, weight: 0, pc: -1}))
    for (const track of parts) {
        for (const region of track.regions) {
            if (region.kind !== "notes" || region.muted || region.notes === undefined) {continue}
            const from = at(region.from), to = at(region.to)
            const loop = region.loop !== null ? region.loop * beatsPerBar : to - from
            if (loop <= 0) {continue}
            const notes = region.notes.map(note => hitOf(note, beatsPerBar))
            for (let start = from; start < to; start += loop) {
                for (const [beat, pitch, length] of notes) {
                    const on = start + beat
                    if (beat >= loop || on >= to) {continue}
                    const bar = Math.floor(on / beatsPerBar)
                    if (bar < 0 || bar >= bars) {continue}
                    const downbeat = on - bar * beatsPerBar < 0.5 ? 1.5 : 1
                    const weight = Math.min(length, beatsPerBar) * (1 + Math.max(0, 72 - pitch) / 24) * downbeat
                    weights[bar][pitch % 12] += weight
                    if (pitch < lowest[bar].pitch) {lowest[bar] = {pitch, weight, pc: pitch % 12}}
                }
            }
        }
    }
    const chords: Chord[] = []
    weights.forEach((weight, bar) => {
        const total = weight.reduce((sum, value) => sum + value, 0)
        if (total === 0) {
            chords.push(chords.at(-1) ?? {root: 0, quality: "major"})
            return
        }
        let best: { chord: Chord, score: number } | null = null
        for (let root = 0; root < 12; root++) {
            for (const [quality, tones] of Object.entries(Templates) as Array<[Chord["quality"], number[]]>) {
                const inside = tones.reduce((sum, tone) => sum + weight[(root + tone) % 12], 0)
                // Every tone of the chord heard counts; a seventh chord's fourth tone must be there to beat its triad.
                const missing = tones.filter(tone => weight[(root + tone) % 12] === 0).length
                const score = inside - 0.6 * (total - inside) - missing * total * 0.15 + (lowest[bar].pc === root ? total * 0.2 : 0)
                if (best === null || score > best.score) {best = {chord: {root, quality}, score}}
            }
        }
        chords.push(best!.chord)
    })
    return {chords, bars}
}

// A chord's root in the bass register, nearest the last note played.
const placeRoot = (root: number, near: number): number => {
    let pitch = Low + ((root - Low) % 12 + 12) % 12
    while (pitch + 12 <= High && Math.abs(pitch + 12 - near) < Math.abs(pitch - near)) {pitch += 12}
    return pitch
}
const fit = (pitch: number): number => {
    let fitted = pitch
    while (fitted > High) {fitted -= 12}
    while (fitted < Low) {fitted += 12}
    return fitted
}

// The line over the song's bars, in beats from bar 1: notes as [beat, pitch, beats, velocity 0..1].
// scale: the key's pitch classes, when it's known: a walking line's step into the next root is a note of the key a half
// or whole step away, and a chromatic one only when there's none.
export const bassLine = (chords: ReadonlyArray<Chord>, style: BassStyle, beatsPerBar: number, scale: ReadonlySet<number> | null = null): Hit[] => {
    const hits: Hit[] = []
    let last = 43
    chords.forEach((chord, bar) => {
        const tones = Templates[chord.quality]
        const root = placeRoot(chord.root, last)
        const third = fit(root + tones[1]!), fifth = fit(root + tones[2]!)
        const at = bar * beatsPerBar
        if (style === "roots") {
            hits.push([at, root, beatsPerBar * 0.95, 0.85])
        } else if (style === "root_fifth") {
            const half = Math.max(1, Math.floor(beatsPerBar / 2))
            hits.push([at, root, half * 0.9, 0.85], [at + half, fifth, (beatsPerBar - half) * 0.9, 0.7])
        } else if (style === "octaves") {
            for (let step = 0; step < beatsPerBar * 2; step++) {
                hits.push([at + step / 2, step % 2 === 0 ? root : root + 12, 0.4, step % 2 === 0 ? 0.85 : 0.65])
            }
        } else {
            // Walking: the root on the one, chord tones between, and the last beat a half step into the next bar's root.
            const next = chords[bar + 1] ?? chord
            const target = placeRoot(next.root, root)
            const below = target - 1 >= Low && Math.abs(target - 1 - fifth) <= Math.abs(target + 1 - fifth)
            const steps = below ? [-1, 1, -2, 2] : [1, -1, 2, -2]
            const approach = fit(target + (scale === null ? steps[0]! : steps.find(step => scale.has(((target + step) % 12 + 12) % 12)) ?? steps[0]!))
            const middle = bar % 2 === 0 ? [third, fifth] : [fifth, fit(root + (tones[3] ?? 12))]
            const line = [root, ...middle, approach]
            for (let beat = 0; beat < beatsPerBar; beat++) {
                const pitch = beat === beatsPerBar - 1 && beatsPerBar > 1 ? approach : line[Math.min(beat, line.length - 2)]!
                hits.push([at + beat, pitch, 0.9, beat === 0 ? 0.85 : beat % 2 === 0 ? 0.72 : 0.65])
            }
        }
        last = root
    })
    return hits
}

const Names = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
const Suffix: Record<Chord["quality"], string> = {major: "", minor: "m", dominant: "7", diminished: "dim", minor7: "m7"}
export const chordName = (chord: Chord): string => `${Names[chord.root]}${Suffix[chord.quality]}`
