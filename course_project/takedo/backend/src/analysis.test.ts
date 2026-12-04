import {strict as assert} from "node:assert"
import {describe, it} from "node:test"
import type {Note} from "../../shared/protocol.ts"
import {findKey} from "./analysis.ts"

// The key from notes weighted by length (analysis.ts), which harmonize and chord writing build on.
// Run from backend/: node --test src/analysis.test.ts
const scale = (pitches: number[]): Note[] => pitches.map((pitch, index) => [`1.1.${index + 1}`, pitch, 4, 100])

describe("findKey", () => {
    it("finds C major from its scale with the tonic held", () => {
        const key = findKey([...scale([60, 62, 64, 65, 67, 69, 71]), ["2.1.1", 60, 16, 100], ["2.2.1", 67, 8, 100], ["2.3.1", 64, 8, 100]])
        assert.equal(key?.tonic, "C")
        assert.equal(key?.mode, "major")
    })
    it("finds A minor from an A minor arpeggio and its scale", () => {
        const key = findKey([...scale([57, 59, 60, 62, 64, 65, 67]), ["2.1.1", 57, 16, 100], ["2.2.1", 64, 8, 100], ["2.3.1", 60, 8, 100]])
        assert.equal(key?.tonic, "A")
        assert.equal(key?.mode, "minor")
    })
    it("is the same key an octave up, and nothing from two notes", () => {
        const notes = [...scale([60, 62, 64, 65, 67]), ["2.1.1", 60, 16, 100] as Note]
        assert.deepEqual(findKey(notes.map(([pos, pitch, length, velocity]) => [pos, pitch + 12, length, velocity])), findKey(notes))
        assert.equal(findKey(scale([60, 64])), null)
    })
})
