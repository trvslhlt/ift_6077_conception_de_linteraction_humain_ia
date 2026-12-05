import {strict as assert} from "node:assert"
import {describe, it} from "node:test"
import type {Note, Snapshot, Track} from "../../shared/protocol.ts"
import {analyse, findKey, isDrums} from "./analysis.ts"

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

describe("isDrums", () => {
    // 2026-12-05: the dub Room Kit (a soundfont's drum bank) read as a pitched part, its hits as notes off the key.
    const kit = (device: Track["device"]): Track => ({ref: "t1", name: "Reggae Room Kit", kind: "notes", instrument: "Soundfont", device,
        midiEffects: [], effects: [], mix: {volume: -9, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 4}, lanes: [],
        regions: [{ref: "r1", name: "Kit", from: "1.1.1", to: "5.1.1", muted: false, loop: 4, kind: "notes", notes: [["1.3.1", 36, 1, 100], ["1.3.1", 37, 1, 100], ["1.1.3", 42, 1, 60]]}]})
    it("counts a soundfont's drum kit as drums, its hits by note, out of the key", () => {
        const track = kit({key: "Soundfont", name: "Reggae Room Kit", enabled: true, sound: "GeneralUser GS/Room Kit", drums: true})
        assert.ok(isDrums(track))
        const snapshot = {tracks: [track]} as unknown as Snapshot
        const analysis = analyse(snapshot)
        assert.deepEqual(Object.keys(analysis.parts.t1.hits ?? {}).sort(), ["note 36", "note 37", "note 42"])
        assert.equal(analysis.key, null)
    })
    it("leaves a soundfont's melodic preset pitched", () => {
        assert.ok(!isDrums(kit({key: "Soundfont", name: "Marimba", enabled: true, sound: "GeneralUser GS/Marimba"})))
    })
})
