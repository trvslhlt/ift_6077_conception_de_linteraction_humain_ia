// What each device a style puts on a part costs the engine per block, on the machine it runs on (2026-12-07, scenario
// bach-styles on the Mac: the ambient style's ten parts, 14 Delays and 6 Dattorro reverbs among them, took a block's
// mean render to ~2 ms of its 2.67 and the audio broke up for seconds). COUNT tracks of held chords on Vaporisateur, then
// COUNT of one device more each, its block time against the dry tracks'; then COUNT parts of each instrument the styles
// use. openDAW's engine times each block with debug.dspLoadMeasurement on (engine.perfBuffer), as park-bench.mjs reads it.
import {chromium} from "playwright"

const URL = process.env.URL ?? "http://localhost:8080/"
const COUNT = Number(process.env.COUNT ?? 8)
const SECONDS = Number(process.env.SECONDS ?? 8)

const browser = await chromium.launch({args: ["--autoplay-policy=no-user-gesture-required"]})
const page = await (await browser.newContext({viewport: {width: 1440, height: 900}})).newPage()
page.setDefaultTimeout(180000)

const script = (code, description) => page.evaluate(([code, description]) => new Promise(resolve => {
    const {adapter} = window.takedo
    const id = crypto.randomUUID()
    const subscription = adapter.subscribeActivity(({request, status}) => {
        if (request.id !== id || !["applied", "dropped", "failed"].includes(status.state)) {return}
        subscription.terminate()
        resolve(status)
    })
    adapter.apply({id, from: "agent:utility", plan: {op: "script", code, description}, when: {at: "asap"}, seq: Number.MAX_SAFE_INTEGER})
}), [code, description])
const run = async (code, label) => {
    const status = await script(code, label)
    if (status.state !== "applied") {throw new Error(`${label}: ${status.detail}`)}
}

// The mean block time over SECONDS, after a settling second and a half.
const mean = async () => {
    await page.waitForTimeout(1500)
    return page.evaluate(seconds => new Promise(resolve => {
        const {engine} = window.takedo.service
        const times = []
        let last = engine.perfIndex
        const timer = setInterval(() => {
            const buffer = engine.perfBuffer, index = engine.perfIndex
            while (last !== index) {
                times.push(buffer[last])
                last = (last + 1) % buffer.length
            }
        }, 50)
        setTimeout(() => {
            clearInterval(timer)
            resolve({mean: times.reduce((sum, time) => sum + time, 0) / Math.max(1, times.length), budget: 128 / engine.sampleRate * 1000})
        }, seconds * 1000)
    }), SECONDS)
}

const bench = `project.rootBoxAdapter.audioUnits.adapters().filter(unit => unit.label.startsWith("Bench "))`
const chords = `[[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]]`
// A part on an instrument, playing 16ths (arpeggiated chords, as the styles' parts are written from a melody) or held chords.
const part = (make, label, sixteenths) => `
    const made = ${make}
    made.audioUnitBox.volume.setValue(-30)
    const region = api.createNoteRegion({trackBox: made.trackBox, position: 0, duration: 4 * bar, name: "${label}"})
    ;${chords}.forEach((chord, at) => ${sixteenths
        ? `{for (let step = 0; step < 16; step++) {api.createNoteEvent({owner: region, position: at * bar + step * bar / 16, duration: bar / 16, pitch: chord[step % 4] + 12, velocity: 0.5})}}`
        : `chord.forEach(pitch => api.createNoteEvent({owner: region, position: at * bar, duration: bar, pitch, velocity: 0.5}))`})`
const font = preset => `(() => {
    const id = lib.std.UUID.parse("64e95832-2dc4-548a-a7ae-f1bc9005d7bb")
    const file = project.boxGraph.findBox(id).unwrapOrElse(() => project.boxGraph.createBox("SoundfontFileBox", id, box => box.fileName.setValue("GeneralUser GS")))
    return api.createInstrument(lib.adapters.InstrumentFactories.Soundfont, {name: "Font", attachment: file})
})()`

try {
    await page.goto(URL, {waitUntil: "networkidle"})
    await page.getByText("New Project", {exact: true}).click()
    await page.getByText("Add instrument").first().waitFor()
    await page.getByText("Welcome to openDAW").waitFor()
    await page.keyboard.press("Escape")
    await page.waitForFunction(() => window.takedo?.adapter !== null && window.takedo?.adapter !== undefined)
    await page.evaluate(() => {window.takedo.service.engine.preferences.settings.debug.dspLoadMeasurement = true})
    await run(`const {loopArea} = project.timelineBox
        loopArea.from.setValue(0); loopArea.to.setValue(4 * bar); loopArea.enabled.setValue(true)
        for (let index = 0; index < ${COUNT}; index++) {${part(`api.createInstrument(lib.adapters.InstrumentFactories.Vaporisateur)`, "Bench", false)}
            made.instrumentBox.label.setValue("Bench " + (index + 1))}`, "bench tracks")
    await page.evaluate(() => window.opendaw.engine.play())
    const base = await mean()
    const ms = value => `${value.toFixed(3)} ms`
    console.log(`${COUNT} Vaporisateur tracks of held chords: ${ms(base.mean)} a block (budget ${base.budget.toFixed(2)} ms); per device or part, ms of each block:`)
    for (const device of ["Delay", "DattorroReverb", "Waveshaper", "Revamp", "Compressor", "Crusher"]) {
        await run(`${bench}.forEach(unit => api.insertEffect(unit.box.audioEffects, lib.core.EffectFactories.AudioNamed.${device}))`, device)
        const with_ = await mean()
        await run(`${bench}.forEach(unit => unit.audioEffects.mapOr(effects => effects.adapters(), []).forEach(effect => effect.box.delete()))`, "remove")
        const back = await mean()
        console.log(`  a ${device.padEnd(16)} ${((with_.mean - (base.mean + back.mean) / 2) / COUNT).toFixed(4)}`)
    }
    const instruments = [["Soundfont Grand Piano, 16ths", font(0), true], ["Soundfont Grand Piano, chords", font(0), false],
        ["Vaporisateur, chords", "api.createInstrument(lib.adapters.InstrumentFactories.Vaporisateur)", false],
        ["Tubular, chords", "api.createInstrument(lib.adapters.InstrumentFactories.Tubular)", false]]
    for (const [label, make, sixteenths] of instruments) {
        const before = await mean()
        await run(`for (let index = 0; index < ${COUNT}; index++) {${part(make, "Extra", sixteenths)}}`, label)
        const with_ = await mean()
        await run(`project.rootBoxAdapter.audioUnits.adapters().filter(unit => unit.tracks.values().some(track => track.regions.collection.asArray().some(region => region.label === "Extra"))).forEach(unit => unit.box.delete())`, "remove")
        console.log(`  a part on ${label.padEnd(30)} ${((with_.mean - before.mean) / COUNT).toFixed(4)}`)
    }
} finally {
    await browser.close()
}
