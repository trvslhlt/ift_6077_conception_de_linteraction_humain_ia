// Bars a job left silent that played before it (2026-12-06, session c35c8b96: "twice as long" on a bass whose 4 bars
// looped over 8 set its loop to 16 bars and wrote bars 9–16, so bars 5–8 went silent; its report said bars 1–8 were
// untouched). A check on what a job did, whatever way it did it.
import type {Snapshot, Track} from "../../shared/protocol.ts"
import {hitOf} from "./generate.ts"

const beatOf = (pos: string, bpb: number): number => hitOf([pos, 0, 0, 0], bpb)[0]

// The timeline bars (from 1) a note of the track sounds in, each region's loop unrolled; muted regions are silent.
export const soundingBars = (track: Track, bpb: number): Set<number> => {
    const bars = new Set<number>()
    for (const region of track.regions) {
        if (region.muted || region.kind !== "notes" || region.notes === undefined) {continue}
        const start = beatOf(region.from, bpb), length = beatOf(region.to, bpb) - start
        const loop = region.loop !== null && region.loop > 0 ? region.loop * bpb : length
        for (const note of region.notes) {
            const [at, , beats] = hitOf(note, bpb)
            if (at >= loop) {continue}
            for (let pass = 0; pass * loop + at < length - 1e-6; pass++) {
                const from = start + pass * loop + at, to = Math.min(start + length, from + Math.max(beats, 1e-3))
                for (let bar = Math.floor(from / bpb); bar * bpb < to - 1e-6; bar++) {bars.add(bar + 1)}
            }
        }
    }
    return bars
}

const ranges = (bars: number[]): string => {
    const out: string[] = []
    for (let i = 0; i < bars.length; i++) {
        let j = i
        while (j + 1 < bars.length && bars[j + 1] === bars[j] + 1) {j++}
        out.push(i === j ? `${bars[i]}` : `${bars[i]}–${bars[j]}`)
        i = j
    }
    return out.join(", ")
}

// Each track (of only, by ref, when given) still sounding after the job, with bars that played before and are silent
// now. A parked or muted part is meant to be silent; one that's gone was taken out.
export const silenced = (before: Snapshot, after: Snapshot, only?: ReadonlyArray<string>): string[] => {
    const bpb = after.timeline.signature[0]
    return before.tracks.flatMap(old => {
        if (only !== undefined && only.length > 0 && !only.includes(old.ref)) {return []}
        const now = after.tracks.find(track => old.uid !== undefined ? track.uid === old.uid : track.ref === old.ref)
        if (now === undefined || now.mix.mute || old.mix.mute) {return []}
        const kept = soundingBars(now, bpb)
        const lost = [...soundingBars(old, bpb)].filter(bar => !kept.has(bar)).sort((a, b) => a - b)
        return lost.length === 0 ? [] : [`${now.ref} ${now.name} is silent in bar${lost.length > 1 ? "s" : ""} ${ranges(lost)}, which played before`]
    })
}
