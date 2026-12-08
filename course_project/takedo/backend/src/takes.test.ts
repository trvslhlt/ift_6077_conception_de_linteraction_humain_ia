// Takes (takes.ts). Run from backend/: node --test src/takes.test.ts
import {describe, it} from "node:test"
import assert from "node:assert/strict"
import {mkdtempSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import type {Snapshot, Track} from "../../shared/protocol.ts"
import {recallOf, scopeOf, Takes} from "./takes.ts"
import type {Entry} from "./ledger.ts"
import type {Touched} from "../../shared/touched.ts"

const track = (ref: string, name: string, extra: Partial<Track> = {}): Track => ({ref, name, kind: "notes", instrument: "Vaporisateur",
    device: {key: "Vaporisateur", name: "Vaporisateur", enabled: true}, midiEffects: [], effects: [], mix: {volume: -6, pan: 0, mute: false, solo: false}, bars: {from: 1, to: 5}, lanes: [],
    regions: [{ref: `r${ref}`, name, from: "1.1.1", to: "5.1.1", muted: false, loop: 1, kind: "notes", notes: [["1.1.1", 40, 4, 100]]}], ...extra})

const none = (): Touched => ({values: [], notes: [], regions: [], tracks: [], effects: [], switches: []})
const snapshot = (tracks: Track[], bpm = 120): Snapshot => ({at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "full", playing: true,
    playback: {playing: true, pos: "1.1.1", bar: 1, loop: {on: true, from: "1.1.1", to: "5.1.1"}, position: 0, played: 0},
    timeline: {bpm, signature: [4, 4], length: "17.1.1"}, tracks, master: {volume: 0, effects: []}})

describe("recalling a take", () => {
    it("does nothing when the project is as the take has it", () => {
        const same = snapshot([track("t1", "Bass")])
        const recall = recallOf(same, same)
        assert.deepEqual(recall.scripts, [])
        assert.deepEqual(recall.values, [])
    })
    it("glides back over 4 bars: tempo a step a bar, notes in stages, levels ramped, a part added since faded out", () => {
        const take = snapshot([track("t1", "Bass")], 120)
        const now = snapshot([track("t1", "Bass", {mix: {volume: -12, pan: 0, mute: false, solo: false},
            regions: [{ref: "rt1", name: "Bass", from: "1.1.1", to: "5.1.1", muted: false, loop: 1, kind: "notes", notes: [["1.1.1", 43, 2, 80]]}]}),
            track("t2", "Keys")], 84)
        const recall = recallOf(take, now)
        assert.deepEqual(recall.scripts.map(script => script.bar), [1, 2, 3, 4, 6])
        assert.match(recall.scripts[4].code, /ref\("t2"\)\.inputAdapter\.ifSome\(input => input\.box\.enabled\.setValue\(false\)\)/, "parked: its instrument disabled")
        assert.deepEqual(recall.scripts.slice(0, 4).map(script => /api\.setBpm\(([\d.]+)\)/.exec(script.code)?.[1]), ["93", "102", "111", "120"])
        assert.match(recall.scripts[3].code, /notes\("rt1", \[\[0,40,1,0\.787\]\]\)/, "the last stage is the take's notes")
        assert.deepEqual(recall.values.map(({ref, to, beats, bar}) => [ref, to, beats, bar]),
            [["t1.mix.volume", -6, 16, 1], ["t2.mix.volume", -60, 8, 3], ["t2.mix.mute", 1, 0, 6]])   // a part leaving held 2 bars, faded over the last 2
    })
    it("leaves a return made since alone: the parts leave, the shared Delay stays on for later sends (2026-12-08, session 16c7d3bc)", () => {
        const take = snapshot([track("t1", "Bass")])
        const delay = track("t3", "Delay", {kind: "bus", instrument: "AudioBus", device: {key: "AudioBus", name: "Delay", enabled: true}, regions: [],
            mix: {volume: 0, pan: 0, mute: false, solo: false}, effects: [{key: "Delay", name: "Delay", enabled: true, ref: "t3.fx1"}]})
        const recall = recallOf(take, snapshot([track("t1", "Bass"), track("t2", "Keys"), delay]))
        assert.ok(recall.values.some(value => value.ref === "t2.mix.mute"), "the part made since leaves")
        assert.equal(recall.values.some(value => value.ref.startsWith("t3.")), false, "the return isn't faded or muted")
        assert.equal(recall.scripts.some(script => script.code.includes("t3")), false, "nor its delay switched off")
    })
    it("writes back a region a rewrite deleted, over its bars, and doesn't mute the one that replaced it (cleared by that)", () => {
        const take = snapshot([track("t1", "Bass")])
        const now = snapshot([track("t1", "Bass", {regions: [{ref: "rnew", name: "Bass", from: "1.1.1", to: "5.1.1", muted: false, loop: 2,
            kind: "notes", notes: [["1.1.1", 43, 2, 80], ["1.3.1", 45, 2, 80]]}]})])
        const recall = recallOf(take, now)
        assert.deepEqual(recall.regions, [{track: "t1", from_bar: 1, bars: 4, loop_bars: 1, name: "Bass", notes: [[0, 40, 1, 0.787]], says: "Bass's notes as they were"}])
        assert.equal(recall.scripts.some(script => script.code.includes("rnew")), false, "the new region isn't muted: writing back clears it")
        assert.deepEqual(recall.missing, [])
    })
    it("puts a part's loop back with its notes: a half-time melody's 70-bar loop back to the take's 35 (2026-12-08, session 4e29ebc1)", () => {
        const take = snapshot([track("t1", "main melody", {regions: [{ref: "r1", name: "main melody", from: "1.1.1", to: "36.1.1", muted: false, loop: null,
            kind: "notes", notes: [["1.1.1", 60, 4, 100], ["2.1.1", 62, 4, 100]]}]})])
        const now = snapshot([track("t1", "main melody", {regions: [{ref: "r1", name: "main melody", from: "12.1.2", to: "132.1.1", muted: false, loop: 70,
            kind: "notes", notes: [["1.1.1", 60, 8, 100], ["3.1.1", 62, 8, 100]]}]})])
        const recall = recallOf(take, now)
        const last = recall.scripts.find(script => script.bar === 4)!
        assert.ok(last.code.indexOf("notes(\"r1\"") < last.code.indexOf("loopDuration"), "the notes first, then the loop")
        assert.match(last.code, /const length = Math\.round\(35 \*/, "35 bars, the take's")
        const same = recallOf(take, snapshot([track("t1", "main melody", {regions: [{...take.tracks[0].regions[0], notes: now.tracks[0].regions[0].notes}]})]))
        assert.ok(same.scripts.every(script => !script.code.includes("loopDuration")), "a loop as the take had it is left alone")
    })
    it("takes back a send's level: one the take hadn't to silence, one it had to its level, another's left alone", () => {
        const take = snapshot([track("t1", "Harp", {sends: [{bus: "Reverb", gain: -20, pan: 0}]})])
        const now = snapshot([track("t1", "Harp", {sends: [{bus: "Reverb", gain: -8, pan: 0}, {bus: "Delay", gain: -4, pan: 0}]})])
        const entries: Entry[] = [{request: "a", t: 1, agent: "agent:mix_engineer", says: "", op: "ramp", direction: "d1",
            touched: {...none(), values: [{ref: "t1.send.Delay.gain", from: -96, to: -4}, {ref: "t1.send.Reverb.gain", from: -20, to: -8}]}}]
        const recall = recallOf(take, now, scopeOf({id: "k", control: "d:d1", value: 0, t: 0, label: "", snapshot: take}, entries, ["d1"]))
        assert.deepEqual(recall.values.map(({ref, to}) => [ref, to]), [["t1.send.Reverb.gain", -20], ["t1.send.Delay.gain", -60]])
        assert.deepEqual(recallOf(take, now, scopeOf({id: "k", control: "d:d2", value: 0, t: 0, label: "", snapshot: take}, entries, ["d2"])).values, [])
    })
    it("switches off an effect added since on a parked part coming back, the bar after it's unmuted (the page turns it back on)", () => {
        const take = snapshot([track("t1", "Harp")])
        const now = snapshot([track("t1", "Harp", {mix: {volume: -60, pan: 0, mute: true, solo: false},
            effects: [{key: "Delay", name: "Delay", enabled: false, ref: "t1.fx1", params: []}]})])
        const recall = recallOf(take, now)
        assert.deepEqual(recall.scripts.map(script => [script.bar, script.code]), [[2, 'ref("t1.fx1").enabledField.setValue(false)']])
        assert.deepEqual(recall.values.map(({ref, to, bar}) => [ref, to, bar]), [["t1.mix.mute", 0, 1], ["t1.mix.volume", -6, 1]])
    })
    it("unmutes a part whose level it fades back in, though another direction muted it too since", () => {
        const take = snapshot([track("t1", "Harp")])
        const now = snapshot([track("t1", "Harp", {mix: {volume: -60, pan: 0, mute: true, solo: false}})])
        const entries: Entry[] = [
            {request: "a", t: 1, agent: "agent:team_lead", says: "", op: "ramp", direction: "d1",
                touched: {...none(), values: [{ref: "t1.mix.volume", from: -6, to: -60}, {ref: "t1.mix.mute", from: 0, to: 1}]}},
            {request: "b", t: 2, agent: "agent:team_lead", says: "", op: "set", direction: "d2",
                touched: {...none(), values: [{ref: "t1.mix.mute", from: 1, to: 0}, {ref: "t1.mix.mute", from: 0, to: 1}]}},
        ]
        const recall = recallOf(take, now, scopeOf({id: "k", control: "d:d1", value: 0, t: 0, label: "", snapshot: take}, entries, ["d1"]))
        assert.deepEqual(recall.values.map(({ref, to, bar}) => [ref, to, bar]), [["t1.mix.mute", 0, 1], ["t1.mix.volume", -6, 1]])
    })
    it("brings a parked part back: devices on, under its level, then faded in", () => {
        const reverb = {key: "DattorroReverb", name: "Reverb", enabled: true, ref: "t1.fx1", params: []}
        const take = snapshot([track("t1", "Bass", {effects: [reverb]})])
        const now = snapshot([track("t1", "Bass", {mix: {volume: -60, pan: 0, mute: true, solo: false},
            device: {key: "Vaporisateur", name: "Vaporisateur", enabled: false}, effects: [{...reverb, enabled: false}]})])
        const recall = recallOf(take, now)
        assert.deepEqual(recall.scripts.map(script => script.bar), [1])
        assert.match(recall.scripts[0].code, /ref\("t1"\)\.inputAdapter\.ifSome\(input => input\.box\.enabled\.setValue\(true\)\)/)
        assert.match(recall.scripts[0].code, /ref\("t1\.fx1"\)\.enabledField\.setValue\(true\)/)
        // In 24 dB under its level, up over the first 2 bars, before parts leaving fade (session 91823073: near silence midway).
        assert.deepEqual(recall.first, [{ref: "t1.mix.volume", to: -30}])
        assert.deepEqual(recall.values.map(({ref, to, beats, bar}) => [ref, to, beats, bar]), [["t1.mix.mute", 0, 0, 1], ["t1.mix.volume", -6, 8, 1]])
    })
    it("brings back a level and a mute with automation lanes in a loop-off jam, where the page writes them into the lane", () => {
        const take = snapshot([track("t1", "Bass")])
        const laned = track("t1", "Bass", {mix: {volume: -60, pan: 0, mute: true, solo: false}, lanes: ["t1.mix.volume", "t1.mix.mute"]})
        const jam = snapshot([laned])
        jam.playback = {...jam.playback, loop: {...jam.playback.loop, on: false}}
        assert.deepEqual(recallOf(take, jam).values.map(({ref, to}) => [ref, to]), [["t1.mix.mute", 0], ["t1.mix.volume", -6]])
        // With the loop on, the lane would override a set: left alone.
        assert.deepEqual(recallOf(take, snapshot([laned])).values, [])
    })
    it("switches off an effect added since at the end, and ramps a kept one's values", () => {
        const reverb = {key: "DattorroReverb", name: "Reverb", enabled: true, ref: "t1.fx1",
            params: [{ref: "t1.fx1.wet", name: "Wet", value: 0.2, display: "20%", min: 0, max: 1, stepped: false}]}
        const take = snapshot([track("t1", "Bass", {effects: [reverb]})])
        const crusher = {key: "Crusher", name: "Crusher", enabled: true, ref: "t1.fx2", params: []}
        const now = snapshot([track("t1", "Bass", {effects: [{...reverb, params: [{...reverb.params[0], value: 0.7, display: "70%"}]}, crusher]})])
        const recall = recallOf(take, now)
        assert.deepEqual(recall.scripts.map(script => script.bar), [6])
        assert.match(recall.scripts[0].code, /ref\("t1\.fx2"\)\.enabledField\.setValue\(false\)/)
        assert.deepEqual(recall.values.map(({ref, to, beats}) => [ref, to, beats]), [["t1.fx1.wet", 0.2, 16]])
    })
})

describe("a dial takes back only its own work (max A, max B, min A)", () => {
    const touched = (extra: Partial<Touched>): Touched => ({values: [], notes: [], regions: [], tracks: [], effects: [], switches: [], ...extra})
    const entry = (t: number, direction: string, change: Partial<Touched>): Entry =>
        ({request: `r${t}`, t, agent: "agent:utility", says: "", op: "script", touched: touched(change), direction})
    const take = {id: "k1", control: "c:a", value: 0, t: 10, label: "before A", snapshot: snapshot([track("t1", "Drums")], 120)}
    // A (direction a1) slowed the tempo, lowered the drums 4 dB and rewrote their notes, and added Keys (t2);
    // B (b1) then raised the drums 2 dB, rewrote their notes too and added Pad (t3).
    const entries = [
        entry(20, "a1", {tempo: {from: 120, to: 84}, values: [{ref: "t1.mix.volume", from: -6, to: -10}], notes: [{region: "rt1", track: "t1"}],
            tracks: [{ref: "t2", change: "added"}]}),
        entry(30, "b1", {values: [{ref: "t1.mix.volume", from: -10, to: -8}], notes: [{region: "rt1", track: "t1"}], tracks: [{ref: "t3", change: "added"}]}),
    ]
    const now = snapshot([track("t1", "Drums", {mix: {volume: -8, pan: 0, mute: false, solo: false},
        regions: [{ref: "rt1", name: "Drums", from: "1.1.1", to: "5.1.1", muted: false, loop: 1, kind: "notes", notes: [["1.1.1", 36, 1, 120]]}]}),
        track("t2", "Keys"), track("t3", "Pad")], 84)
    const recall = recallOf(take.snapshot, now, scopeOf(take, entries, ["a1"]))
    it("brings back what only A changed: the tempo, and parks the part A added", () => {
        assert.match(recall.scripts.find(script => script.bar === 4)?.code ?? "", /api\.setBpm\(120\)/)
        assert.ok(recall.values.some(({ref, to, bar}) => ref === "t2.mix.mute" && to === 1 && bar === 6), "Keys parked")
    })
    it("leaves what only B did: its Pad keeps playing", () => {
        assert.ok(!recall.values.some(({ref}) => ref.startsWith("t3.")))
    })
    it("takes A's share out of a level both changed: the take's -6 plus B's +2", () => {
        assert.deepEqual(recall.values.filter(({ref}) => ref === "t1.mix.volume").map(({to}) => to), [-4])
    })
    it("leaves notes both changed, as a conflict for a worker", () => {
        assert.deepEqual(recall.conflicts, ["Drums (t1)"])
        assert.ok(!recall.scripts.some(script => /notes\("rt1"/.test(script.code)))
    })
    it("brings the take's own tempo back, not plus a later direction's change, in the lane in a loop-off jam", () => {
        // 2026-12-05: in a session the take plus a later direction's change came to 30 BPM; here it would be 120 + (60 − 84) = 96.
        const both = [...entries, entry(40, "b1", {tempo: {from: 84, to: 60}})]
        const jam: Snapshot = {...now, timeline: {...now.timeline, bpm: 60}, playback: {...now.playback, loop: {...now.playback.loop, on: false}, mode: "perform"}}
        const back = recallOf(take.snapshot, jam, scopeOf(take, both, ["a1"]))
        assert.deepEqual(back.tempo, {bpm: 120, says: "tempo back to 120 BPM"})
        assert.ok(!back.scripts.some(script => /setBpm/.test(script.code)), "no steps with the lane switched off")
        const looped = recallOf(take.snapshot, {...jam, playback: {...jam.playback, loop: {...jam.playback.loop, on: true}}}, scopeOf(take, both, ["a1"]))
        assert.equal(looped.tempo, null)
        assert.match(looped.scripts.find(script => script.bar === 4)?.code ?? "", /api\.setBpm\(120\)/)
    })
    it("does nothing for a dial whose directions changed nothing since its take", () => {
        const idle = recallOf(take.snapshot, now, scopeOf(take, entries, ["c1"]))
        assert.deepEqual([idle.scripts, idle.values, idle.conflicts], [[], [], []])
    })
})

describe("the takes kept", () => {
    it("keeps one per position, and outlasts a restart", () => {
        const file = join(mkdtempSync(join(tmpdir(), "takes-")), "song.takes.json")
        const takes = new Takes(file)
        takes.keep("c:lofi", 0, "before", snapshot([]))
        takes.keep("c:lofi", 0.9, "landed", snapshot([]))
        const newer = takes.keep("c:lofi", 0.92, "landed again", snapshot([]))
        const reopened = new Takes(file)
        assert.equal(reopened.lines().length, 2)
        assert.equal(reopened.get(newer.id)?.label, "landed again")
    })
})
