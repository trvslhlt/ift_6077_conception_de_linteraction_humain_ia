// What adding a device costs the audio while it plays (2026-12-07, the producer: "the audio breaks up when a large
// direction starts"; session 5fa272c1: an ambient style's parts, effects and sends landing on one bar line broke it up
// for ~0.5 s on the Mac, while every block's render stayed in budget). A playing project of TRACKS Vaporisateur parts,
// then each kind of edit alone (on one track, TRIALS times) and eight at once (one edit on eight tracks), and the audio
// output's dropout time (the context's playbackStats) in the seconds after it. Spacing such edits 150 ms apart didn't
// change the total (scenario three-styles), so this asks what each one costs. Run on the Mac's own Chromium:
// `URL=http://localhost:8080/ node test/add-bench.mjs` with playwright installed, the studio up (make up).
import {chromium} from "playwright"

const URL = process.env.URL ?? "http://localhost:8080/"
const TRACKS = Number(process.env.TRACKS ?? 16)
const TRIALS = Number(process.env.TRIALS ?? 3)
const SETTLE_MS = 2500
// LOOP=off: a loop-off jam over 128 bars, where the page writes agents' value changes into automation lanes.
const LOOP_OFF = process.env.LOOP === "off"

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

const underrun = async () => Number((await script("return project.env.audioContext.playbackStats?.underrunDuration ?? -1", "stats")).result.value) * 1000

// The dropout ms in the SETTLE_MS after an edit, less what the same time costs with nothing happening.
const cost = async (code, label) => {
    const before = await underrun()
    const status = await script(code, label)
    if (status.state !== "applied") {throw new Error(`${label}: ${status.detail}`)}
    await page.waitForTimeout(SETTLE_MS)
    return await underrun() - before
}

const units = `project.rootBoxAdapter.audioUnits.adapters().filter(unit => unit.label.startsWith("Bench "))`
let next = 0   // the next bench track an edit goes on, so each lands on one without it yet
const on = (count, body) => `${units}.slice(${next}, ${next += count}).forEach(unit => {${body}})`
const effect = name => `api.insertEffect(unit.box.audioEffects, lib.core.EffectFactories.AudioNamed.${name})`
const part = `const made = api.createInstrument(lib.adapters.InstrumentFactories.Vaporisateur)
    made.instrumentBox.label.setValue("Extra"); made.audioUnitBox.volume.setValue(-30)
    const region = api.createNoteRegion({trackBox: made.trackBox, position: 0, duration: 4 * bar, name: "Extra"})
    ;[48, 55, 60, 64].forEach(pitch => api.createNoteEvent({owner: region, position: 0, duration: 4 * bar, pitch, velocity: 0.5}))`

try {
    await page.goto(URL, {waitUntil: "networkidle"})
    await page.getByText("New Project", {exact: true}).click()
    await page.getByText("Add instrument").first().waitFor()
    await page.getByText("Welcome to openDAW").waitFor()
    await page.keyboard.press("Escape")
    await page.waitForFunction(() => window.takedo?.adapter !== null && window.takedo?.adapter !== undefined)
    const made = await script(`
        const {loopArea} = project.timelineBox
        loopArea.from.setValue(0); loopArea.to.setValue(4 * bar); loopArea.enabled.setValue(${!LOOP_OFF})
        const chords = [[48, 55, 60, 64], [45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59]]
        for (let index = 0; index < ${TRACKS}; index++) {
            const made = api.createInstrument(lib.adapters.InstrumentFactories.Vaporisateur)
            made.instrumentBox.label.setValue("Bench " + (index + 1)); made.audioUnitBox.volume.setValue(-30)
            const region = api.createNoteRegion({trackBox: made.trackBox, position: 0, duration: ${LOOP_OFF ? 128 : 4} * bar, name: "Bench"})
            region.loopDuration.setValue(4 * bar)
            chords.forEach((chord, at) => chord.forEach(pitch => api.createNoteEvent({owner: region, position: at * bar, duration: bar, pitch: pitch + (index % 3) * 12, velocity: 0.5})))
        }
        return ${TRACKS}`, "bench tracks")
    if (made.state !== "applied") {throw new Error(`couldn't make the tracks: ${made.detail}`)}
    await page.evaluate(() => window.opendaw.engine.play())
    await page.waitForTimeout(4000)
    const idle = []
    for (let trial = 0; trial < TRIALS; trial++) {idle.push(await cost("return 0", "nothing"))}
    console.log(`${TRACKS} Vaporisateur parts playing ${LOOP_OFF ? "128 bars, the loop off" : "a 4-bar loop"}; dropout ms in the ${SETTLE_MS / 1000} s after each edit`)
    console.log(`${"nothing".padEnd(34)} ${idle.map(ms => ms.toFixed(0)).join(", ")}`)
    // The page's thread busy, nothing edited: whether a long task alone breaks the audio up.
    for (const ms of [200, 500, 1500]) {
        console.log(`${`the page busy ${ms} ms`.padEnd(34)} ${(await cost(`const until = performance.now() + ${ms}; while (performance.now() < until) {}`, "busy")).toFixed(0)}`)
    }
    // One edit writing many notes (a style's parts written over the whole song): its box updates all reach the engine at once.
    for (const notes of [500, 2000, 8000]) {
        console.log(`${`a part with ${notes} notes`.padEnd(34)} ${(await cost(`${part.replace('"Extra"', '"Notes"')}
            region.duration.setValue(128 * bar); region.loopDuration.setValue(128 * bar)
            for (let index = 0; index < ${notes}; index++) {api.createNoteEvent({owner: region, position: (index * 7 % (128 * 16)) * (bar / 16), duration: bar / 16, pitch: 60 + index % 12, velocity: 0.3})}`, "notes")).toFixed(0)}`)
    }
    const kinds = [["a Delay", effect("Delay")], ["a Revamp EQ", effect("Revamp")], ["a Compressor", effect("Compressor")],
        ["a Waveshaper", effect("Waveshaper")], ["a Dattorro reverb", effect("DattorroReverb")]]
    for (const [label, body] of kinds) {
        const alone = []
        for (let trial = 0; trial < TRIALS; trial++) {alone.push(await cost(on(1, body), label))}
        const eight = await cost(on(8, body), `8 × ${label}`)
        console.log(`${label.padEnd(34)} alone ${alone.map(ms => ms.toFixed(0)).join(", ")}; eight at once ${eight.toFixed(0)}`)
    }
    // A request as the backend sends it (a send makes its return bus the first time), with the dropout ms after it.
    const apply = async (plan, label) => {
        const before = await underrun()
        const status = await page.evaluate(plan => new Promise(resolve => {
            const {adapter} = window.takedo
            const id = crypto.randomUUID()
            const subscription = adapter.subscribeActivity(({request, status}) => {
                if (request.id !== id || !["applied", "dropped", "failed"].includes(status.state)) {return}
                subscription.terminate()
                resolve(status)
            })
            adapter.apply({id, from: "agent:mix_engineer", plan, when: {at: "asap"}, seq: Number.MAX_SAFE_INTEGER})
        }), plan)
        if (status.state !== "applied") {throw new Error(`${label}: ${status.detail}`)}
        await page.waitForTimeout(SETTLE_MS)
        return await underrun() - before
    }
    const refs = await page.evaluate(() => window.takedo.adapter.snapshot().tracks.filter(track => track.name.startsWith("Bench ")).map(track => track.ref))
    const send = (ref, bus) => ({op: "send", track: ref, bus, effect: {factory: bus === "Reverb" ? "DattorroReverb" : "Delay", settings: []}})
    const sends = [await apply(send(refs[0], "Reverb"), "the first send, making the bus")]
    for (let trial = 1; trial <= TRIALS; trial++) {sends.push(await apply(send(refs[trial], "Reverb"), "a send"))}
    const before = await underrun()
    await Promise.all(refs.slice(TRIALS + 1, TRIALS + 9).map(ref => apply(send(ref, "Reverb"), "a send")))
    console.log(`${"a send to the Reverb bus".padEnd(34)} the first (bus made) ${sends[0].toFixed(0)}, alone ${sends.slice(1).map(ms => ms.toFixed(0)).join(", ")}; eight at once ${(await underrun() - before).toFixed(0)}`)
    // A part on the Soundfont device (GeneralUser GS, as the styles' parts are): the first loads the file.
    const soundfont = preset => `const id = lib.std.UUID.parse("64e95832-2dc4-548a-a7ae-f1bc9005d7bb")
        const file = project.boxGraph.findBox(id).unwrapOrElse(() => project.boxGraph.createBox("SoundfontFileBox", id, box => box.fileName.setValue("GeneralUser GS")))
        const made = api.createInstrument(lib.adapters.InstrumentFactories.Soundfont, {name: "Font", attachment: file})
        made.instrumentBox.presetIndex.setValue(${preset}); made.audioUnitBox.volume.setValue(-30)
        const region = api.createNoteRegion({trackBox: made.trackBox, position: 0, duration: 4 * bar, name: "Font"})
        ;[60, 64, 67].forEach((pitch, at) => api.createNoteEvent({owner: region, position: at * bar, duration: bar, pitch, velocity: 0.5}))`
    const fonts = []
    for (let trial = 0; trial <= TRIALS; trial++) {fonts.push(await cost(soundfont(trial), "a soundfont part"))}
    const eightFonts = await cost(Array.from({length: 8}, (_, index) => `{${soundfont(10 + index * 4)}}`).join("\n"), "8 soundfont parts")
    console.log(`${"a Soundfont part (GeneralUser GS)".padEnd(34)} the first (file loaded) ${fonts[0].toFixed(0)}, alone ${fonts.slice(1).map(ms => ms.toFixed(0)).join(", ")}; eight at once ${eightFonts.toFixed(0)}`)
    // A style's glides: ~30 ramps at once (levels, pans, sends), as the page writes them (each RampWriteMs).
    const ramps = async (count, beats) => {
        const before = await underrun()
        const plans = Array.from({length: count}, (_, index) => {
            const ref = refs[index % refs.length]
            return [{op: "ramp", ref: `${ref}.mix.volume`, to: -40 + (index % 7), beats}, {op: "ramp", ref: `${ref}.mix.pan`, to: index % 2 ? 0.3 : -0.3, beats}][Math.floor(index / refs.length) % 2]
        })
        await Promise.all(plans.map(plan => apply(plan, "a ramp")))
        return await underrun() - before
    }
    console.log(`${"ramps over 16 beats".padEnd(34)} 8 at once ${(await ramps(8, 16)).toFixed(0)}; 30 at once ${(await ramps(30, 16)).toFixed(0)}`)
    const alone = []
    for (let trial = 0; trial < TRIALS; trial++) {alone.push(await cost(part, "a new part"))}
    const eight = await cost(Array.from({length: 8}, () => `{${part}}`).join("\n"), "8 new parts")
    console.log(`${"a new part (Vaporisateur, a chord)".padEnd(34)} alone ${alone.map(ms => ms.toFixed(0)).join(", ")}; eight at once ${eight.toFixed(0)}`)
} finally {
    await browser.close()
}
