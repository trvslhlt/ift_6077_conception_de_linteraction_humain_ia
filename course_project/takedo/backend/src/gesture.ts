// The producer's hand on a parameter as a demonstration (2026-12-08, session ca60f932: "add erratic, rhythmic crunch
// similar to mine" after riding the master Crusher's crunch by hand, 0.20 up to 0.40 and back, a move every beat or
// two; the worker, told only "0.20 → 0.24", drew 16th-note jitter around 0.24, and nothing like it was heard).
// A demonstration shows a kind of action: what's written is similar, its range and pace, not a replay of it.

export type Move = { beat: number, value: number }   // the hand's value at a beat of the timeline
export type Gesture = { moves: Move[], low: number, high: number, interval: number }

// A position ("12.3.2:120": bar, beat, sixteenth, ticks of 960 a quarter) as beats from the song's start.
export const beatOf = (pos: string, beatsPerBar: number): number => {
    const [bars, ticks] = pos.split(":")
    const [bar, beat, sixteenth] = bars.split(".").map(Number)
    return (bar - 1) * beatsPerBar + (beat - 1) + ((sixteenth ?? 1) - 1) / 4 + (Number(ticks ?? 0) / 960)
}

// The latest gesture on one parameter: its changes, the last run with no gap over `gapMs` between them, with the value
// it started from. Null when there's no move, or nothing moved.
export const gestureOf = (changes: ReadonlyArray<{ t: number, pos: string, ref: string, from: number, to: number }>, ref: string,
                          beatsPerBar: number, gapMs: number = 6000): Gesture | null => {
    const mine = changes.filter(change => change.ref === ref && Number.isFinite(change.to))
    if (mine.length === 0) {return null}
    let first = mine.length - 1
    while (first > 0 && mine[first].t - mine[first - 1].t <= gapMs) {first--}
    const run = mine.slice(first)
    const moves: Move[] = [{beat: beatOf(run[0].pos, beatsPerBar), value: run[0].from}, ...run.map(change => ({beat: beatOf(change.pos, beatsPerBar), value: change.to}))]
    const values = moves.map(move => move.value)
    const low = Math.min(...values), high = Math.max(...values)
    if (high - low < 1e-6) {return null}
    const gaps = moves.slice(1).map((move, k) => move.beat - moves[k].beat).filter(gap => gap > 0.05).sort((a, b) => a - b)
    const interval = gaps.length === 0 ? 1 : gaps[Math.floor(gaps.length / 2)]
    return {moves, low, high, interval}
}

// Something like the gesture over `beats`: a move every interval or so (varied by the gesture's own gaps; on the
// sixteenth grid when rhythmic), each to a value from the gesture's range, its order changed and a little off its own
// values, so it's theirs in kind and never a replay. Gliding as a hand does, stepping when rhythmic. Seeded: the same
// call writes the same pattern.
export const likeGesture = (gesture: Gesture, beats: number, rhythmic: boolean, seed: string): Array<{ beat: number, value: number, glide: boolean }> => {
    let state = [...seed].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261)
    const random = (): number => {state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32}
    const gaps = gesture.moves.slice(1).map((move, k) => move.beat - gesture.moves[k].beat).filter(gap => gap > 0.05)
    const pace = Math.min(4, Math.max(rhythmic ? 0.25 : 0.5, gesture.interval))
    const span = gesture.high - gesture.low
    const values = gesture.moves.map(move => move.value)
    const points: Array<{ beat: number, value: number, glide: boolean }> = []
    let beat = 0
    while (beat < beats - 1e-6) {
        const value = Math.min(gesture.high, Math.max(gesture.low, values[Math.floor(random() * values.length)] + (random() - 0.5) * 0.2 * span))
        points.push({beat: Number(beat.toFixed(3)), value: Number(value.toFixed(4)), glide: !rhythmic})
        const gap = gaps.length > 0 ? Math.min(4, Math.max(0.25, gaps[Math.floor(random() * gaps.length)])) : pace
        const next = beat + (gap * 0.6 + pace * 0.4) * (0.75 + random() * 0.5)
        beat = rhythmic ? Math.max(beat + 0.25, Math.round(next * 4) / 4) : next
    }
    return points
}
