import {strict as assert} from "node:assert"
import {describe, it} from "node:test"
import type {Snapshot, Track} from "../../shared/protocol.ts"
import {answersQuestion, fastEffect, fastMix, fastTone, fastTweak} from "./fastpath.ts"
import type {Triage} from "./triage.ts"

// The mix fast path offline: Jev's answers given, so these check what code does with them. Run from backend/:
// node --test src/fastpath.test.ts

const track = (ref: string, name: string, volume: number, mute = false, pan = 0): Track => ({
    ref, name, kind: "notes", instrument: "Vaporisateur", device: {key: "Vaporisateur", name: "Vaporisateur", enabled: true},
    midiEffects: [], effects: [], mix: {volume, pan, mute, solo: false}, bars: {from: 1, to: 4}, lanes: [], regions: []
})
const snapshot: Snapshot = {
    at: {t: 0, pos: "1.1.1", seq: 0, revision: 0}, detail: "outline", playing: true,
    playback: {playing: true, pos: "2.1.1", bar: 2, loop: {on: false, from: "1.1.1", to: "5.1.1"}, position: 3840, played: 0},
    timeline: {bpm: 90, signature: [4, 4], length: "5.1.1"},
    tracks: [track("t1", "Drums", -4), track("t2", "Keys", -6, true), track("t3", "Bass", -5, false, 0.2)],
    master: {volume: 0, effects: []}
}
const judged = (part: string, move: Triage["move"], extra: Partial<Triage> = {}): Triage => ({
    path: "mix", pathP: 0.95, part, partP: 0.95, move, moveP: 0.95, effect: "other", effectP: 0, action: "add", actionP: 0, tone: "none", toneP: 0,
    tweak: "none", tweakP: 0, amount: 1, when: "unspecified", member: "mix_engineer", memberP: 0.9, control: "none", controlP: 0.9, newPart: 0, ms: 90, ...extra
})

describe("the effect fast path", () => {
    const withReverb: Snapshot = {...snapshot, master: {volume: 0, effects: [{key: "Reverb", name: "Reverb", enabled: true, ref: "master.fx1",
        params: [{ref: "master.fx1.wet", name: "Wet", value: -12, display: "-12 dB", min: -96, max: 0, stepped: false}]}]}}
    const effect = (part: string, kind: Triage["effect"], action: Triage["action"], extra: Partial<Triage> = {}): Triage =>
        judged(part, "quieter", {path: "effect", effect: kind, effectP: 0.95, action, actionP: 0.95, ...extra})
    it("adds an effect mild, by Jev's amount at most moderate, the subtlest on the master", () => {
        assert.deepEqual(fastEffect(effect("whole_mix", "reverb", "add"), "put a reverb on master", snapshot)?.step.plan,
            {op: "add_effect", track: "master", device: "Reverb", factory: "Reverb", settings: [{param: "decay", value: 0.4}, {param: "wet", value: -18}]})
        assert.deepEqual(fastEffect(effect("t1", "crusher", "add", {amount: 3}), "destroy the drums with a crusher", snapshot)?.step.plan,
            {op: "add_effect", track: "t1", device: "Crusher", factory: "Crusher", settings: [{param: "crush", value: 0.4}, {param: "bits", value: 10}]})
    })
    it("leaves movement asked of an effect to the Team Lead (a modulation, not an add)", () => {
        assert.equal(fastEffect(effect("t1", "crusher", "add"), "can you add modulation to the crush on the drums, sweeping it up and down?", snapshot), null)
        assert.equal(fastEffect(effect("t1", "reverb", "add"), "give the drums a reverb that wobbles", snapshot), null)
    })
    it("makes more of one there, adds one where there's none", () => {
        assert.deepEqual(fastEffect(effect("whole_mix", "reverb", "more"), "more reverb", withReverb)?.step.plan,
            {op: "ramp", ref: "master.fx1.wet", to: -7, beats: 2})
        assert.equal(fastEffect(effect("whole_mix", "reverb", "more"), "more reverb", snapshot)?.step.plan.op, "add_effect")
    })
    it("takes one out (parked), and leaves to the Team Lead what it can't place", () => {
        assert.deepEqual(fastEffect(effect("whole_mix", "reverb", "remove"), "take the reverb off", withReverb)?.step.plan,
            {op: "remove_effect", ref: "master.fx1"})
        assert.equal(fastEffect(effect("whole_mix", "reverb", "add", {partP: 0.84}), "add a reverb after the limiter", snapshot), null)
        assert.equal(fastEffect(effect("t1", "other", "add"), "add a phaser to the drums", snapshot), null)
    })
    it("puts an effect asked for with nothing named on the master, each one named (the producer, 2026-12-08)", () => {
        const both = fastEffect(effect("t1", "crusher", "add", {path: "team", pathP: 0.73, effectP: 0.64}), "add bit crusher and delay", snapshot)
        assert.deepEqual([both?.step, ...both?.also ?? []].map(step => step?.plan.op === "add_effect" ? [step.plan.track, step.plan.device] : null),
            [["master", "Crusher"], ["master", "Delay"]])
        assert.equal(both?.says, "Adding a crusher and a delay on the master.")
        assert.equal(fastEffect(effect("whole_mix", "delay", "add"), "add a delay", snapshot)?.step.plan.op === "add_effect", true)
        assert.equal(fastEffect(effect("t1", "delay", "add", {partP: 0.5}), "add a delay on it", snapshot), null, "it: a part, the Team Lead's")
        assert.equal(fastEffect(effect("t1", "delay", "add", {partP: 0.5}), "add some delay to the keys", snapshot), null)
        // A filter: an EQ with that one band (2026-12-08, session ef220558).
        const filter = fastEffect(effect("t1", "other", "add", {path: "effect", effectP: 0.99}), "give me a low pass filter", snapshot)
        assert.deepEqual(filter?.step.plan.op === "add_effect" ? [filter.step.plan.track, filter.step.plan.device, filter.step.plan.settings] : null,
            ["master", "Revamp", [{param: "lowPass/enabled", value: 1}, {param: "lowPass/frequency", value: 6000}, {param: "highPass/enabled", value: 0}]])
        assert.equal(filter?.says, "Adding a low-pass on the master.")
        assert.equal(fastEffect(effect("t1", "other", "add"), "add a high pass filter", snapshot)?.says, "Adding a high-pass on the master.")
    })
})

describe("the mix fast path", () => {
    it("turns a part down by Jev's amount, as a short glide", () => {
        const fast = fastMix(judged("t1", "quieter"), "the drums are too loud", snapshot)
        assert.deepEqual(fast?.step.plan, {op: "ramp", ref: "t1.mix.volume", to: -8, beats: 2})
        assert.equal(fast?.says, "Drums down 4 dB.")
    })
    it("fades the whole track out gradually, to silence", () => {
        const fast = fastMix(judged("whole_mix", "quieter", {amount: 2.8, when: "gradual"}), "fade the track out", snapshot)
        assert.deepEqual(fast?.step.plan, {op: "ramp", ref: "master.mix.volume", to: -60, beats: 8})
    })
    it("brings a muted part in: silent now, unmuted on the next bar, faded up to its level; an unmuted one to the Team Lead", () => {
        const bar = {at: "next", unit: "bar"}
        const fast = fastMix(judged("t2", "unmute"), "bring the keys back", snapshot)
        assert.deepEqual([fast?.step, ...fast?.also ?? []].map(step => [step?.plan, step?.when]), [
            [{op: "set", ref: "t2.mix.volume", to: -60}, {at: "asap"}],
            [{op: "set", ref: "t2.mix.mute", to: 0}, bar],
            [{op: "ramp", ref: "t2.mix.volume", to: -6, beats: 4}, bar]])
        assert.equal(fast?.says, "Keys coming in from the next bar, over 4 beats.")
        assert.equal(fastMix(judged("t1", "unmute"), "bring the drums back", snapshot), null)
    })
    it("brings a muted part in on louder too, slowly over 4 bars; one parked by a fade (-60 dB) to -6 dB", () => {
        // 2026-12-07, session 4a4d7aa2: "slowly bring the drums" on the producer's parked drums went up 4 dB, still muted.
        const slow = fastMix(judged("t2", "louder", {when: "gradual"}), "slowly bring the keys in", snapshot)
        assert.deepEqual(slow?.also?.[1].plan, {op: "ramp", ref: "t2.mix.volume", to: -6, beats: 16})
        const faded: Snapshot = {...snapshot, tracks: [track("t2", "Keys", -60, true)]}
        assert.deepEqual(fastMix(judged("t2", "louder"), "bring in the keys", faded)?.also?.[1].plan, {op: "ramp", ref: "t2.mix.volume", to: -6, beats: 4})
    })
    it("pans from where the part is", () => {
        assert.deepEqual(fastMix(judged("t3", "pan_left", {amount: 0}), "pan the bass a little left", snapshot)?.step.plan,
            {op: "ramp", ref: "t3.mix.pan", to: -0.05, beats: 2})
    })
    it("puts a part back where it was before its latest change", () => {
        const fast = fastMix(judged("t1", "back"), "bring them back up", snapshot, {"t3.mix.pan": 0, "t1.mix.volume": -4})
        assert.deepEqual(fast?.step.plan, {op: "ramp", ref: "t1.mix.volume", to: -4, beats: 2})
        assert.equal(fastMix(judged("t2", "back"), "undo that", snapshot, {"t1.mix.volume": -4}), null)
    })
    it("leaves to the Team Lead: a number, a later time, another path, or doubt", () => {
        assert.equal(fastMix(judged("t1", "quieter"), "set the drums to -20 dB", snapshot), null)
        assert.equal(fastMix(judged("t1", "quieter", {when: "later"}), "drums down at the chorus", snapshot), null)
        assert.equal(fastMix(judged("t1", "quieter", {path: "team"}), "make it trap", snapshot), null)
        assert.equal(fastMix(judged("t1", "quieter", {partP: 0.55}), "its too loud", snapshot), null)
        assert.equal(fastMix(judged("t1", "unmute", {pathP: 0.76}), "its still muted", snapshot), null)
    })
})

describe("the musical fast path", () => {
    // A bass line playing in a 1-bar loop (notes as the project shows them), and a script maker that records its calls.
    const bass = {...track("t3", "Bass", -5), regions: [{ref: "r3", name: "Bass", from: "1.1.1", to: "5.1.1", muted: false, loop: 1, kind: "notes" as const,
        notes: [["1.1.1:0", 40, 8, 100], ["1.3.1:0", 43, 8, 100]] as Array<[string, number, number, number]>}]}
    const full: Snapshot = {...snapshot, detail: "full", tracks: [track("t1", "Drums", -4), bass]}
    const calls: Array<{ call: string, args: { region: string, notes: number[][] } }> = []
    const script = (call: string, args: unknown) => {calls.push({call, args: args as { region: string, notes: number[][] }}); return `kb.${call}()`}
    const tweak = (extra: Partial<Triage>) => judged("t3", "quieter", {path: "team", tweak: "octave_down", tweakP: 0.95, member: "composer", ...extra})
    it("makes a tweak Jev is sure of by code: two stages, a bar apart, the last the tweak exactly", () => {
        calls.length = 0
        const fast = fastTweak(tweak({}), "drop the bass an octave", full, script)
        assert.ok(fast !== null)
        assert.equal(fast.says, "Bass an octave down, over the next 2 bars.")
        assert.deepEqual(fast.steps.map(step => step.when.at === "bar" ? step.when.bar : null), [1, 2])
        assert.deepEqual(calls.map(({call, args}) => [call, args.region]), [["replaceNotes", "r3"], ["replaceNotes", "r3"]])
        assert.deepEqual(calls[1].args.notes.map(([, pitch]) => pitch).sort(), [28, 31])
    })
    it("moves a parked part's tweak to the one playing in its place, by role; none or several, to the Team Lead", () => {
        // Session 91823073: "half-time main melody" halved the parked harp named "main melody"; the vibraphone played on.
        const line = (ref: string, name: string, region: string, mute: boolean) => ({...track(ref, name, -6, mute), regions: [{ref: region, name, from: "1.1.1",
            to: "5.1.1", muted: false, loop: 1, kind: "notes" as const, notes: [["1.1.1:0", 72, 2, 100], ["1.2.1:0", 76, 2, 100], ["1.3.1:0", 79, 2, 100]] as Array<[string, number, number, number]>}]})
        const parked: Snapshot = {...full, tracks: [line("t1", "main melody", "r1", true), line("t9", "Vibraphone", "r9", false), bass]}
        const half = judged("t1", "unmute", {path: "team", tweak: "halftime", tweakP: 0.98, member: "composer"})
        calls.length = 0
        assert.ok(fastTweak(half, "half-time main melody", parked, script) !== null)
        assert.deepEqual(calls.map(({args}) => args.region), ["r9"])
        const two: Snapshot = {...parked, tracks: [...parked.tracks, line("t10", "Bells", "r10", false)]}
        assert.equal(fastTweak(half, "half-time main melody", two, script), null)
    })
    it("leaves to the Team Lead what isn't sure, has a number, is for later, isn't the Team Lead's path, or can't be made", () => {
        assert.equal(fastTweak(tweak({tweakP: 0.7}), "lower the bass", full, script), null)
        assert.equal(fastTweak(tweak({partP: 0.6}), "lower it", full, script), null)
        assert.equal(fastTweak(tweak({}), "drop the bass an octave at bar 9", full, script), null)
        assert.equal(fastTweak(tweak({when: "later"}), "drop the bass an octave next section", full, script), null)
        assert.equal(fastTweak(tweak({path: "mix"}), "bass down", full, script), null)
        // Syncopation isn't swing (session 3a24bb8b): to the composer, by a model.
        assert.equal(fastTweak(tweak({tweak: "swing_more", member: "performer"}), "a little more syncopation on the bass", full, script), null)
        assert.ok(fastTweak(tweak({tweak: "swing_more", member: "performer"}), "more swing on the bass", full, script) !== null)
        assert.equal(fastTweak(tweak({tweak: "none"}), "make it trap", full, script), null)
        assert.equal(fastTweak(tweak({tweak: "fill"}), "a fill on the bass", full, script), null)     // a fill is for drums
        assert.equal(fastTweak(tweak({member: "mix_engineer", memberP: 0.7}), "add some space on the bass", full, script), null)
        assert.equal(fastTweak(tweak({newPart: 0.9}), "sparse lead melody", full, script), null)
    })
})

describe("the tone path, on a part's strip EQ (strips.ts)", () => {
    const param = (ref: string, value: number) => ({ref, name: ref, value, display: String(value), min: 0, max: 20000, stepped: false})
    const eq = (values: Record<string, number>) => ({key: "Revamp", name: "Revamp", enabled: true, ref: "t3.fx1",
        params: Object.entries({"highPass/enabled": 1, "highPass/frequency": 20, "lowPass/enabled": 1, "lowPass/frequency": 20000,
            "lowShelf/enabled": 1, "lowShelf/gain": 0, "highShelf/enabled": 1, "highShelf/gain": 0, ...values}).map(([name, value]) => param(`t3.fx1.${name}`, value))})
    const withEq = (values: Record<string, number> = {}): Snapshot => ({...snapshot, tracks: snapshot.tracks.map(track => track.ref === "t3" ? {...track, effects: [eq(values)]} : track)})
    const tone = (way: Triage["tone"], extra: Partial<Triage> = {}): Triage =>
        judged("t3", "quieter", {path: "team", tone: way, toneP: 0.95, member: "sound_designer", ...extra})
    const plan = (judged: Triage, from = withEq()) => fastTone(judged, "make it so", from)?.step.plan
    it("moves one band by Jev's amount: darker closes the top, thinner raises the low cut", () => {
        assert.deepEqual(plan(tone("darker")), {op: "ramp", ref: "t3.fx1.lowPass/frequency", to: 3750, beats: 2})
        assert.deepEqual(plan(tone("darker", {amount: 0})), {op: "ramp", ref: "t3.fx1.lowPass/frequency", to: 7500, beats: 2})
        assert.deepEqual(plan(tone("thinner")), {op: "ramp", ref: "t3.fx1.highPass/frequency", to: 160, beats: 2})
        assert.equal(fastTone(tone("darker"), "darker", withEq())?.panel, "t3.fx1")
    })
    it("on a flat EQ, brighter and fuller lift a shelf; once a filter has moved, they open it again", () => {
        assert.deepEqual(plan(tone("brighter")), {op: "ramp", ref: "t3.fx1.highShelf/gain", to: 4, beats: 2})
        assert.deepEqual(plan(tone("fuller")), {op: "ramp", ref: "t3.fx1.lowShelf/gain", to: 4, beats: 2})
        assert.deepEqual(plan(tone("brighter"), withEq({"lowPass/frequency": 3000})), {op: "ramp", ref: "t3.fx1.lowPass/frequency", to: 12000, beats: 2})
        assert.deepEqual(plan(tone("fuller"), withEq({"highPass/frequency": 160})), {op: "ramp", ref: "t3.fx1.highPass/frequency", to: 40, beats: 2})
    })
    it("leaves to the Team Lead: notes (the composer's darker chords), a mixer move, a number, no EQ, an unsure part", () => {
        assert.equal(plan(tone("darker", {member: "composer", memberP: 0.8})), undefined)
        assert.equal(plan(tone("darker", {path: "mix"})), undefined)
        assert.equal(fastTone(tone("darker"), "darker, cut above 2k", withEq()), null)
        assert.equal(plan(tone("darker"), snapshot), undefined)
        assert.equal(plan(tone("darker", {partP: 0.8})), undefined)
        assert.equal(plan(tone("darker", {toneP: 0.85})), undefined)
    })
})

describe("the compressor on a part's strip", () => {
    const param = (ref: string, value: number) => ({ref, name: ref, value, display: String(value), min: -60, max: 24, stepped: false})
    const comp = (threshold: number, ratio: number): Snapshot => ({...snapshot, tracks: snapshot.tracks.map(track => track.ref === "t1" ? {...track,
        effects: [{key: "Compressor", name: "Compressor", enabled: true, ref: "t1.fx2", params: [param("t1.fx2.threshold", threshold), param("t1.fx2.ratio", ratio)]}]} : track)})
    const effect = (action: Triage["action"]) => judged("t1", "quieter", {path: "effect", effect: "compressor", effectP: 0.95, action, actionP: 0.95})
    const plans = (action: Triage["action"], from: Snapshot) => {
        const fast = fastEffect(effect(action), "compress the drums", from)
        return fast === null ? null : [fast.step, ...fast.also ?? []].map(step => step.plan)
    }
    it("a flat one is brought in mild, not doubled; more and less move threshold and ratio together", () => {
        assert.deepEqual(plans("add", comp(0, 1)), [{op: "ramp", ref: "t1.fx2.threshold", to: -18, beats: 2}, {op: "ramp", ref: "t1.fx2.ratio", to: 3, beats: 2}])
        assert.deepEqual(plans("more", comp(0, 1)), [{op: "ramp", ref: "t1.fx2.threshold", to: -18, beats: 2}, {op: "ramp", ref: "t1.fx2.ratio", to: 3, beats: 2}])
        assert.deepEqual(plans("more", comp(-18, 3)), [{op: "ramp", ref: "t1.fx2.threshold", to: -24, beats: 2}, {op: "ramp", ref: "t1.fx2.ratio", to: 4, beats: 2}])
        assert.deepEqual(plans("less", comp(-18, 3)), [{op: "ramp", ref: "t1.fx2.threshold", to: -12, beats: 2}, {op: "ramp", ref: "t1.fx2.ratio", to: 2, beats: 2}])
        assert.equal(plans("less", comp(0, 1)), null)
        assert.equal(fastEffect(effect("add"), "compress the drums", comp(0, 1))?.panel, "t1.fx2")
    })
})

describe("an answer to the Team Lead's question", () => {
    it("goes to the Team Lead, not the fast path", () => {
        const asked = [{from: "user", text: "one instrument has a hars attack. reduce that"},
            {from: "team_lead", text: "Which one is it, the bass, the harp, the glass or the celeste? I'll soften that one's attack."}]
        assert.ok(answersQuestion(asked), "the question needn't be the last sentence")
        const last = [asked[0], {from: "team_lead", text: "Which one is it: the bass, the harp, the glass or the celeste?"}, {from: "conductor", text: "A switch on my card."}]
        assert.ok(answersQuestion(last))
        assert.ok(!answersQuestion([...last, {from: "user", text: "celeste"}]), "answered already")
        assert.ok(!answersQuestion([{from: "team_lead", text: "Done: the bass is down 4 dB."}]))
    })
})

describe("a kit's named drums", () => {
    // 2026-12-06, session b31ee64f: "lower the hihats" turned the whole Techno 909 down 4 dB.
    const kit: Track = {...track("t2", "Techno 909", -11), instrument: "Playfield", device: {key: "Playfield", name: "Playfield", enabled: true,
        content: {pads: [{note: 36, name: "Kick (RolandTR909 BD)", volume: 0}, {note: 42, name: "Closed Hat (RolandTR909 CH)", volume: -3},
            {note: 46, name: "Open Hat (RolandTR909 OH)", volume: 0}]}}}
    const song: Snapshot = {...snapshot, tracks: [kit]}
    it("moves the hats' own pads, not the kit", () => {
        const fast = fastMix(judged("t2", "quieter"), "lower the hihats", song)
        assert.deepEqual([fast?.step, ...fast?.also ?? []].map(step => step?.plan),
            [{op: "ramp", ref: "t2.pad42.volume", to: -7, beats: 2}, {op: "ramp", ref: "t2.pad46.volume", to: -4, beats: 2}])
        assert.equal(fast?.says, "Techno 909's hats down 4 dB.")
        assert.equal(fast?.drums, "hats")
        assert.deepEqual(fastMix(judged("t2", "mute"), "mute the open hat", song)?.step.plan, {op: "set", ref: "t2.pad46.mute", to: 1})
    })
    it("leaves a drum the kit hasn't, or a pan of one, to the Team Lead; the kit as a whole is still the kit", () => {
        assert.equal(fastMix(judged("t2", "quieter"), "lower the snare", song), null)
        assert.equal(fastMix(judged("t2", "pan_left"), "pan the hats left", song), null)
        assert.deepEqual(fastMix(judged("t2", "quieter"), "the drums are too loud", song)?.step.plan, {op: "ramp", ref: "t2.mix.volume", to: -15, beats: 2})
    })
    it("moves every drum named, and leaves a General MIDI kit's (no pads) to the Team Lead", () => {
        const both = fastMix(judged("t2", "louder"), "raise the kick and hats", song)
        assert.deepEqual([both?.step, ...both?.also ?? []].map(step => step?.plan.op === "ramp" ? step.plan.ref : null), ["t2.pad36.volume", "t2.pad42.volume", "t2.pad46.volume"])
        assert.equal(both?.drums, "hats and kick")
        // Session c5df7dc9: "lower the hi hats" on a Jazz Kit soundfont took the whole kit down.
        const gm: Track = {...track("t3", "Jazz Drums", -4), instrument: "Soundfont", device: {key: "Soundfont", name: "Jazz Kit", enabled: true, drums: true}}
        const jazz: Snapshot = {...snapshot, tracks: [gm]}
        assert.equal(fastMix(judged("t3", "quieter"), "lower the hi hats", jazz), null)
        assert.equal(fastMix(judged("t3", "louder"), "raise the snare and kick", jazz), null)
        assert.deepEqual(fastMix(judged("t3", "quieter"), "lower the drums", jazz)?.step.plan, {op: "ramp", ref: "t3.mix.volume", to: -8, beats: 2})
    })
})
