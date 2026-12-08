import {describe, it} from "node:test"
import assert from "node:assert/strict"
import type {Control, Device} from "../../shared/protocol.ts"
import {effectPanel, naturalSpan, slots} from "./panels.ts"

const param = (ref: string, value: number, min: number, max: number) => ({ref, name: ref, value, display: String(value), min, max, stepped: false})

describe("effect panels", () => {
    it("gives a crusher its crunch, bits and mix as direct dials and a bypass switch, in one group", () => {
        const crusher: Device = {key: "Crusher", name: "Crusher", enabled: true, ref: "t1.fx2",
            params: [param("t1.fx2.crush", 0.4, 0, 1), param("t1.fx2.bits", 10, 1, 16), param("t1.fx2.boost", 0, 0, 24), param("t1.fx2.mix", 1, 0, 1)]}
        const panel = effectPanel(crusher, "Drums")
        assert.deepEqual(panel.map(control => [control.label, control.widget, control.bind?.[0]?.ref]),
            [["Crunch", "dial", "t1.fx2.crush"], ["Bits", "dial", "t1.fx2.bits"], ["Mix", "dial", "t1.fx2.mix"], ["On", "switch", "t1.fx2.enabled"]])
        assert.ok(panel.every(control => control.group === "Crusher on Drums" && control.kind === "direct"))
        assert.equal(panel[1]!.value, 6 / 15)                               // 10 bits between 16 (0) and 1 (1), its natural range
    })
    it("leaves out an EQ band that's switched off, and falls back to a device's wet", () => {
        const revamp: Device = {key: "Revamp", name: "Revamp", enabled: true, ref: "master.fx2", params: [param("master.fx2.highShelf/enabled", 1, 0, 1),
            param("master.fx2.highShelf/gain", -3, -24, 24), param("master.fx2.lowShelf/enabled", 0, 0, 1), param("master.fx2.lowShelf/gain", 0, -24, 24)]}
        assert.deepEqual(effectPanel(revamp, "the master").map(control => control.label), ["Top", "On"])
        const other: Device = {key: "Fold", name: "Fold", enabled: false, ref: "t2.fx1", params: [param("t2.fx1.wet", -20, -96, 0)]}
        assert.deepEqual(effectPanel(other, "Keys").map(control => [control.label, control.value]), [["Wet", 2 / 3], ["On", 0]])
    })
    it("shows a low-pass EQ as its low-pass, not the low cut idling at 20 Hz beside it (2026-12-08, session ef220558)", () => {
        const eq = (low: number, high: number): Device => ({key: "Revamp", name: "Revamp", enabled: true, ref: "master.fx3", params: [
            param("master.fx3.lowPass/enabled", 1, 0, 1), param("master.fx3.lowPass/frequency", low, 20, 20000),
            param("master.fx3.highPass/enabled", 1, 0, 1), param("master.fx3.highPass/frequency", high, 20, 20000)]})
        assert.deepEqual(effectPanel(eq(6000, 20), "the master").map(control => control.label), ["Low-pass", "On"])
        assert.deepEqual(effectPanel(eq(20000, 200), "the master").map(control => control.label), ["Low cut", "On"], "a low cut: its idle low-pass left out")
        assert.deepEqual(effectPanel(eq(6000, 200), "the master").map(control => control.label), ["Low-pass", "Low cut", "On"], "both cutting: both")
    })
    it("counts a group once", () => {
        const control = (ref: string, group?: string) => ({ref, group}) as Control
        assert.equal(slots([control("a", "P"), control("b", "P"), control("c")]), 2)
    })
})

describe("a dial's natural range", () => {
    const catalog = {device: (key: string) => key === "Delay" || key === "Chorus" ? {parameters: [
        {path: "wet", min: "-∞ db", max: "0.0 db", stepped: false, range: [-96, 0] as [number, number]},
        {path: "mix", min: "0 %", max: "100 %", stepped: false, range: [0, 1] as [number, number]},
        {path: "rate", min: "0.10 Hz", max: "5.00 Hz", stepped: false, range: [0.1, 5] as [number, number]}]} : null}
    it("is the panel's span for a delay's dry/wet, feedback and time, the catalog's for a percentage or a level, none for a rate (2026-12-08)", () => {
        assert.deepEqual(naturalSpan("Delay", "feedback", catalog), {from: 0, to: 1, low: "0 %", high: "100 %"})
        assert.deepEqual(naturalSpan("Delay", "delayMusical", catalog), {from: 1, to: 20, low: "1/128", high: "1/1"})
        assert.deepEqual(naturalSpan("Chorus", "mix", catalog), {from: 0, to: 1, low: "0 %", high: "100 %"})
        assert.deepEqual(naturalSpan("Chorus", "wet", catalog), {from: -60, to: 0, low: "-60 dB", high: "0.0 dB"})
        assert.equal(naturalSpan("Chorus", "rate", catalog), null)
    })
})
