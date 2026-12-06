// Bars a job left silent that played before it.
import {describe, it} from "node:test"
import assert from "node:assert/strict"
import {silenced, soundingBars} from "./silence.ts"
import type {Snapshot, Track} from "../../shared/protocol.ts"

const track = (regions: Track["regions"], mute = false) => ({ref: "t3", uid: "u3", name: "Finger Bass", kind: "notes", mix: {mute}, regions}) as unknown as Track
const song = (tracks: Track[]) => ({timeline: {signature: [4, 4]}, tracks}) as unknown as Snapshot
const bass = (bar: number, pitch: number): [string, number, number, number] => [`${bar}.1.1`, pitch, 2, 89]
// 2026-12-06, session c35c8b96: a 4-bar bass looped over 8 bars, made 16 bars with its loop set to 16 and bars 9–16 written.
const looped = track([{ref: "r3", name: "Finger Bass", from: "1.1.1", to: "9.1.1", muted: false, loop: 4, kind: "notes",
    notes: [1, 2, 3, 4].map(bar => bass(bar, 33))}])
const stretched = track([{ref: "r3", name: "Finger Bass", from: "1.1.1", to: "17.1.1", muted: false, loop: 16, kind: "notes",
    notes: [1, 2, 3, 4, 9, 10, 11, 12, 13, 14, 15, 16].map(bar => bass(bar, 33))}])

describe("silence", () => {
    it("unrolls a region's loop", () => {
        assert.deepEqual([...soundingBars(looped, 4)].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8])
    })
    it("names the bars a lengthened loop left silent", () => {
        assert.deepEqual(silenced(song([looped]), song([stretched])), ["t3 Finger Bass is silent in bars 5–8, which played before"])
    })
    it("passes a part extended with its pattern copied in, a muted part, and another job's track", () => {
        const copied = track([{...stretched.regions[0], notes: Array.from({length: 16}, (_, i) => bass(i + 1, 33))}])
        assert.deepEqual(silenced(song([looped]), song([copied])), [])
        assert.deepEqual(silenced(song([looped]), song([track(stretched.regions, true)])), [])
        assert.deepEqual(silenced(song([looped]), song([stretched]), ["t1"]), [])
    })
})
