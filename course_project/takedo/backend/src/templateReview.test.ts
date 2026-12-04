import {strict as assert} from "node:assert"
import {join} from "node:path"
import {describe, it} from "node:test"
import type {Snapshot, Track} from "../../shared/protocol.ts"
import {loadTemplates} from "./restyle.ts"
import {review} from "./templateReview.ts"

const templates = loadTemplates(join(import.meta.dirname, "..", "..", "knowledge", "style"))
const track = (ref: string, name: string, preset: string, extra: Partial<Track> = {}): Track => ({ref, name, kind: "notes", instrument: "Soundfont",
    device: {key: "Soundfont", name: preset, enabled: true}, midiEffects: [], effects: [], mix: {volume: -12, pan: 0, mute: false, solo: false},
    bars: {from: 1, to: 4}, lanes: [], regions: [{ref: `${ref}.r1`, name, from: "1.1.1", to: "5.1.1", muted: false, loop: 4, kind: "notes",
        notes: [["1.1.1", 40, 16, 0.7], ["2.1.1", 43, 16, 0.7]]}], ...extra})
const reverb = (ref: string, decay: number) => ({key: "DattorroReverb", name: "Dattorro Reverb", enabled: true, ref,
    params: [{ref: `${ref}.decay`, name: "Decay", value: decay, display: decay.toFixed(2), min: 0, max: 1, stepped: false}]})
const snapshot = (tracks: Track[], master = -1): Snapshot => ({at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: true,
    playback: {playing: true, pos: "1.1.1", bar: 1, loop: {on: true, from: "1.1.1", to: "5.1.1"}, position: 0, played: 0},
    timeline: {bpm: 110, signature: [4, 4], length: "5.1.1"}, tracks, master: {volume: master, effects: []}})

describe("a template review", () => {
    it("lists the producer's edits by the template's roles, beside what the template says, with what they said", () => {
        const wall = track("t2", "Distortion Guitar", "Distortion Guitar", {effects: [reverb("t2.fx1", 0.9)]})
        const team = snapshot([wall, track("t3", "Pick Bass", "Pick Bass")])
        const mine = snapshot([{...wall, mix: {...wall.mix, volume: -18}, effects: [reverb("t2.fx1", 0.6)]},
            track("t3", "Pick Bass", "Finger Bass"), track("t4", "Lead Synth", "Saw Lead")], -4)
        const text = review([
            {t: 1, type: "review_snapshot", by: "team", style: "shoegaze", snapshot: team},
            {t: 2, type: "chat", from: "user", text: "the guitars are too loud"},
            {t: 3, type: "review_snapshot", by: "producer", style: "shoegaze", snapshot: mine}], templates)
        assert.match(text, /## chords\n_The template: sound GeneralUser GS\/Distortion Guitar/)
        assert.match(text, /Distortion Guitar\*\* \(t2, the template's\)\n  - level -12\.0 dB → -18\.0 dB\n  - Dattorro Reverb: Decay 0\.90 → 0\.60/)
        assert.match(text, /## bass[\s\S]*sound Soundfont "Pick Bass" → Soundfont "Finger Bass"/)
        assert.match(text, /Lead Synth\*\* \(t4\): added by the producer/)
        assert.match(text, /## master[\s\S]*level -1\.0 dB → -4\.0 dB/)
        assert.match(text, /\*\*producer\*\*: the guitars are too loud/)
    })
    it("follows each track by its uid when a deleted track shifts the refs, a return by its name", () => {
        // 2026-12-04: the team's t2 was deleted, so the producer's t2 is another track; the reverb return moved from t3 to t2.
        const old = track("t2", "Old Keys", "Bells", {uid: "a"}), pad = track("t3", "Lofi Pad", "Bowed Glass", {uid: "b"})
        const bus = (ref: string, volume: number): Track => ({...track(ref, "Reverb", "", {uid: "c"}), kind: "bus", regions: [], mix: {volume, pan: 0, mute: false, solo: false}})
        const team = snapshot([track("t1", "Lofi 808", "Room Kit", {uid: "k"}), old, pad, bus("t4", 0)])
        const mine = snapshot([track("t1", "Lofi 808", "Room Kit", {uid: "k"}), {...pad, ref: "t2", mix: {...pad.mix, volume: -14}}, bus("t3", -11)])
        const text = review([
            {t: 1, type: "review_snapshot", by: "team", style: "lofi", snapshot: team},
            {t: 3, type: "review_snapshot", by: "producer", style: "lofi", snapshot: mine}], templates)
        assert.match(text, /Old Keys\*\* \(t2[^)]*\)\n  - deleted/)
        assert.match(text, /Lofi Pad\*\* \(t3[^)]*\)\n  - level -12\.0 dB → -14\.0 dB/)
        assert.match(text, /Reverb return: level 0\.0 dB → -11\.0 dB/)
        assert.doesNotMatch(text, /renamed/)
    })
    it("says what's missing rather than guessing", () => {
        assert.match(review([], templates), /No producer's version/)
        assert.match(review([{t: 3, type: "review_snapshot", by: "producer", style: "shoegaze", snapshot: snapshot([])}], templates), /No team's version/)
    })
})
