import {strict as assert} from "node:assert"
import {describe, it} from "node:test"
import {plainStyle} from "./soundStyles.ts"

describe("plain style requests", () => {
    const templates = new Set(["jazz", "dnb", "lofi", "reggae"])
    it("a style and only words of asking is done by code; anything more is the Team Lead's", () => {
        assert.equal(plainStyle("make it jazz", templates), "jazz")
        assert.equal(plainStyle("now dnb", templates), "dnb")
        assert.equal(plainStyle("go to drum and bass", templates), "dnb")
        assert.equal(plainStyle("Make it lo-fi please!", templates), "lofi")
        assert.equal(plainStyle("make it jazz but no horns", templates), null)
        assert.equal(plainStyle("go back to jazz", templates), null, "back to: a take, the Team Lead's")
        assert.equal(plainStyle("make it techno", templates), null, "no template")
        assert.equal(plainStyle("jazz or dnb", templates), null)
    })
})
