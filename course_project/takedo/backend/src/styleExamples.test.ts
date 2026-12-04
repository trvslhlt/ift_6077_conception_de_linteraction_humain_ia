import {strict as assert} from "node:assert"
import {mkdtempSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {describe, it} from "node:test"
import type {Note, Snapshot, Track} from "../../shared/protocol.ts"
import {loadTemplates} from "./restyle.ts"
import {exampleOf, exampleText, keepExample, loadExamples} from "./styleExamples.ts"

// A style's examples (styleExamples.ts): the producer's kept song, part by part, for workers to read.
// Run from backend/: node --test src/styleExamples.test.ts

const lofi = loadTemplates(join(import.meta.dirname, "..", "..", "knowledge", "style")).get("lofi")!
const track = (ref: string, name: string, notes: Note[], extra: Partial<Track> = {}): Track => ({
    ref, name, kind: "notes", instrument: "Soundfont", device: {key: "Soundfont", name, enabled: true},
    midiEffects: [], effects: [], mix: {volume: -6, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 4}, lanes: [],
    regions: [{ref: `r${ref}`, name, from: "1.1.1", to: "5.1.1", muted: false, loop: 4, kind: "notes", notes}], ...extra
})
const held = [60, 64, 67].map(pitch => ["1.1.1", pitch, 16, 0.6] as Note)
const arp = track("t1", "Soundfont", held, {midiEffects: [{key: "Arpeggio", name: "Arpeggio", enabled: true, ref: "t1.mfx1",
    params: [{ref: "t1.mfx1.rateIndex", name: "Rate", value: 5, display: "1/6", min: 0, max: 16, stepped: true}]}]})
const eq = {key: "Revamp", name: "Revamp", enabled: true, ref: "t2.fx1", params: [
    {ref: "t2.fx1.highBell/enabled", name: "Enabled", value: 1, display: "On", min: 0, max: 1, stepped: true},
    {ref: "t2.fx1.highBell/gain", name: "High-Bell Gain", value: -9.7, display: "-9.7 db", min: -24, max: 24, stepped: false},
    {ref: "t2.fx1.lowBell/enabled", name: "Enabled", value: 0, display: "Off", min: 0, max: 1, stepped: true},
    {ref: "t2.fx1.lowBell/gain", name: "Low-Bell Gain", value: 6, display: "6.0 db", min: -24, max: 24, stepped: false}]}
const pad = track("t2", "DL RHODES4", held, {instrument: "Tubular", device: {key: "Tubular", name: "DL RHODES4", enabled: true}, effects: [eq]})
const lead = track("t3", "Vibraphone Lead", [["1.1.1", 69, 8, 0.7], ["1.3.1", 65, 4, 0.6]])
const snapshot: Snapshot = {at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: false,
    playback: {playing: false, pos: "1.1.1", bar: 1, loop: {on: false, from: "1.1.1", to: "5.1.1"}, position: 0, played: 0},
    timeline: {bpm: 92, signature: [4, 4], length: "9.1.1"}, tracks: [arp, pad, lead], master: {volume: 0, effects: []}}

describe("a style's examples", () => {
    it("keep each part by the template's role, its settings as shown, an EQ's switched-off bands left out", () => {
        const example = exampleOf(snapshot, lofi, "2026-12-04T19:50:00.000Z", "s1", ["producer: make it lofi"])
        assert.deepEqual(example.parts.map(part => part.role), ["chords", "pad", "lead"], "the arpeggiated keys are the chords, the held FM Rhodes the pad")
        assert.deepEqual(example.parts[0].midi_effects, [{device: "Arpeggio", settings: {rateIndex: "1/6"}}])
        assert.deepEqual(example.parts[1].effects, [{device: "Revamp", settings: {"highBell/gain": "-9.7 db"}}])
        assert.equal(example.bpm, 92)
    })
    it("are read by role or as an outline, and kept newest first, a session's again replacing it", () => {
        const dir = mkdtempSync(join(tmpdir(), "takedo-examples-"))
        keepExample(dir, exampleOf(snapshot, lofi, "2026-12-04T19:50:00.000Z", "s1", []))
        keepExample(dir, exampleOf(snapshot, lofi, "2026-12-05T10:00:00.000Z", "s2", []))
        keepExample(dir, exampleOf(snapshot, lofi, "2026-12-05T11:00:00.000Z", "s1", []))
        assert.deepEqual(loadExamples(dir, "lofi").map(example => example.session), ["s1", "s2"])
        const leads = exampleText(loadExamples(dir, "lofi"), "lead")
        assert.match(leads, /Vibraphone Lead/)
        assert.doesNotMatch(leads, /DL RHODES4/)
        assert.match(exampleText(loadExamples(dir, "lofi"), "all"), /pad: DL RHODES4/)
        assert.equal(exampleText(loadExamples(dir, "house"), "lead"), "No example of that style yet.")
    })
})
