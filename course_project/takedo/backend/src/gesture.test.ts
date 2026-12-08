import {strict as assert} from "node:assert"
import {describe, it} from "node:test"
import {beatOf, gestureOf, likeGesture} from "./gesture.ts"

// Session ca60f932: the producer's crunch on the master Crusher, as the page logged it.
const crunch = [
    {t: 30_500, pos: "8.3.2:224", ref: "master.fx2.crush", from: 0.20, to: 0.225},
    {t: 31_900, pos: "9.2.3:150", ref: "master.fx2.crush", from: 0.225, to: 0.262},
    {t: 32_600, pos: "9.4.2:135", ref: "master.fx2.crush", from: 0.262, to: 0.232},
    {t: 34_300, pos: "10.4.1:162", ref: "master.fx2.crush", from: 0.232, to: 0.405},
    {t: 34_800, pos: "11.1.2:47", ref: "master.fx2.crush", from: 0.405, to: 0.245}]

describe("a demonstrated gesture", () => {
    it("reads a position as beats", () => {
        assert.equal(beatOf("1.1.1", 4), 0)
        assert.equal(beatOf("2.3.2:240", 4), 4 + 2 + 0.25 + 0.25)
    })
    it("keeps the gesture's whole range, not just where it ended", () => {
        const gesture = gestureOf(crunch, "master.fx2.crush", 4)!
        assert.equal(gesture.low, 0.2)
        assert.equal(gesture.high, 0.405)
        assert.equal(gesture.moves.length, 6)
        assert.ok(gesture.interval > 0.5 && gesture.interval < 4, `a move every ${gesture.interval} beats`)
        assert.equal(gestureOf([...crunch.slice(0, 2), ...crunch.slice(2).map(change => ({...change, t: change.t + 60_000}))], "master.fx2.crush", 4)!.moves.length, 4, "the last run only")
        assert.equal(gestureOf(crunch, "master.fx2.mix", 4), null)
    })
    it("writes something like it: within its range, at its pace, varied, the same each time", () => {
        const gesture = gestureOf(crunch, "master.fx2.crush", 4)!
        const points = likeGesture(gesture, 32, true, "d1")
        assert.ok(points.every(point => point.value >= 0.2 && point.value <= 0.405 && point.beat >= 0 && point.beat < 32))
        assert.ok(points.every(point => Number.isInteger(point.beat * 4) && !point.glide), "rhythmic: steps on the sixteenths")
        const span = Math.max(...points.map(point => point.value)) - Math.min(...points.map(point => point.value))
        assert.ok(span > 0.1, `its range used (${span.toFixed(3)})`)
        assert.ok(points.length >= 8 && points.length <= 64, `${points.length} moves over 8 bars`)
        assert.deepEqual(likeGesture(gesture, 32, true, "d1"), points)
        assert.ok(likeGesture(gesture, 32, false, "d1").every(point => point.glide), "a hand's glide when not rhythmic")
    })
})
