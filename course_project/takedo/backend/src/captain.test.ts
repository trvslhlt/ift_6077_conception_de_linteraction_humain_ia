// The Team Lead's choices that are code, not the model's.
import {describe, it} from "node:test"
import assert from "node:assert/strict"
import {emptySong, pieceDirection} from "./captain.ts"
import type {Snapshot} from "../../shared/protocol.ts"

describe("captain", () => {
    it("redo a control's cancelled job under the latest move, a message's under the job it revises", () => {
        // 2026-12-05, session d4535772: the Key dial moved F minor → D minor cancelled the F minor job, and the redone
        // piece told the composer "from G minor to F minor".
        assert.equal(pieceDirection("control_moved", false, "F minor → D minor", "G minor → F minor"), "F minor → D minor")
        assert.equal(pieceDirection("producer_message", false, "slower", "make it lofi"), "make it lofi")
        assert.equal(pieceDirection("control_moved", true, "F minor → D minor", "a job named with `with`"), "a job named with `with`")
    })
    it("a song with nothing playing has no style dial's other end", () => {
        // 2026-12-05, session edb70adb: "make a trap beat" on an empty project got a Trap dial from "plain" to "full trap".
        const song = (tracks: Array<{kind: string, bars: {from: number, to: number} | null}>) => ({tracks}) as unknown as Snapshot
        assert.equal(emptySong(song([])), true)
        assert.equal(emptySong(song([{kind: "notes", bars: null}, {kind: "bus", bars: null}])), true)
        assert.equal(emptySong(song([{kind: "notes", bars: {from: 1, to: 4}}])), false)
        assert.equal(emptySong(null), false)
    })
})
