// The Team Lead's choices that are code, not the model's.
import {describe, it} from "node:test"
import assert from "node:assert/strict"
import {pieceDirection} from "./captain.ts"

describe("captain", () => {
    it("redo a control's cancelled job under the latest move, a message's under the job it revises", () => {
        // 2026-12-05, session d4535772: the Key dial moved F minor → D minor cancelled the F minor job, and the redone
        // piece told the composer "from G minor to F minor".
        assert.equal(pieceDirection("control_moved", false, "F minor → D minor", "G minor → F minor"), "F minor → D minor")
        assert.equal(pieceDirection("producer_message", false, "slower", "make it lofi"), "make it lofi")
        assert.equal(pieceDirection("control_moved", true, "F minor → D minor", "a job named with `with`"), "a job named with `with`")
    })
})
