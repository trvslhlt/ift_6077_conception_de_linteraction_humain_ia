// A scenario: a fixed project and a fixed list of producer messages, played to TakeDo in headless Chromium while the
// project plays. Records the project before and after (notes included), each message's replies and how long its edits
// took to land, and the backend's session id; `make scenario` then writes the report from that and the session log.
// Run via `make scenario SCENARIO=<name>` (scenarios/<name>.json); shares the studio container's network like smoke.mjs.
// A message may carry restart_after_ms: the backend is killed that long after it's sent (the Makefile does it when this
// drops scenarios/.restart), and its reply is the one after the page has reconnected.
// A step may move a control instead of sending text: {"control": "<ref, or omitted for the first one shown>", "value": 0..1}
// (a switch's or a choice's option index; a button is pressed), optionally the first of a "widget" or "kind", or the last
// ("last": true: the newest of them);
// A message with "no_settle": true moves on as soon as it's answered, without waiting for its edits to land.
// or change a parameter in openDAW as the producer would, with no reply expected: {"set": "t1.mix.volume", "value": -20}.
// {"wait_ms": 30000} just lets the project play (a probe with no agents: only set and wait steps).
// {"review": true} keeps the producer's version for a template review, as `make template-review` does (templateReview.ts).
// The producer's transport (2026-11-24, a non-looping jam): {"loop": false} turns the loop off (true: back on, as it
// was), {"record": "start"} starts openDAW recording, {"record": "stop"} stops it (and plays on, if it stopped).
import {chromium} from "playwright"
import {mkdirSync, readFileSync, writeFileSync} from "node:fs"
import {basename, dirname, join} from "node:path"
import {setTimeout as sleep} from "node:timers/promises"

const URL = process.env.URL ?? "http://localhost:8080/"
const [file] = process.argv.slice(2)
if (file === undefined) {throw new Error("usage: node scenario.mjs <scenario.json>")}
const scenario = JSON.parse(readFileSync(file, "utf8"))
const name = basename(file, ".json")
const bundle = readFileSync(join(dirname(file), "projects", scenario.project)).toString("base64")
// An edit is still landing while its row says so; a message is settled when none is, or after this long.
const SettleMs = scenario.settle_ms ?? 300000
const ReplyMs = scenario.reply_ms ?? 240000
const ControlReplyMs = 15000

const browser = await chromium.launch({args: ["--autoplay-policy=no-user-gesture-required"]})
// A scenario may set a smaller window (viewport: [width, height]), as a laptop shows the studio.
// "scale": 2 takes screenshots at twice the pixels (the report's figures).
const page = await (await browser.newContext({viewport: scenario.viewport === undefined ? {width: 1440, height: 900} : {width: scenario.viewport[0], height: scenario.viewport[1]},
    deviceScaleFactor: scenario.scale ?? 1})).newPage()
page.setDefaultTimeout(60000)
const problems = []
page.on("pageerror", error => problems.push(`pageerror: ${error.message}`))
// The page's warnings and errors, timed (a stall's cause may show here).
const consoleLines = []
// Uncaught page errors aren't console messages: an exception thrown in openDAW's frame loop (the suspected stalls).
page.on("pageerror", error => {
    if (consoleLines.length < 300) {consoleLines.push({t: Date.now(), type: "pageerror", text: `${error.message} ${error.stack ?? ""}`.slice(0, 800)})}
})
page.on("console", message => {
    // Debug lines too when they look like an error: openDAW's engine logs its traps with console.debug.
    const kept = ["warning", "error"].includes(message.type()) || (message.type() === "debug" && /error|panic|trap|unreachable/i.test(message.text()))
    if (kept && consoleLines.length < 300) {consoleLines.push({t: Date.now(), type: message.type(), text: message.text().slice(0, 300)})}
})

// In the order they came (a request's card gathers its lines, so the page's order isn't theirs): data-seq.
const agentLines = () => page.evaluate(() => [...document.querySelectorAll("[data-testid=takedo-chat] li[data-from]")]
    .sort((a, b) => Number(a.dataset.seq) - Number(b.dataset.seq)).map(line => ({from: line.dataset.from, shown: line.dataset.shown, text: line.lastElementChild?.textContent ?? ""})))
const full = () => page.evaluate(() => window.takedo.adapter.snapshot("full"))
// Still going: edits waiting or under way, or the Team Lead with jobs running or a turn in progress (workers plan in the
// background after the captain has replied, and their edits only show once they've planned).
const landing = () => page.evaluate(() => document.querySelectorAll(
    "[data-testid=takedo-activity] li[data-state=scheduled], [data-testid=takedo-activity] li[data-state=running], [data-testid=takedo-activity] li[data-state=queued]").length
    + (/running|thinking|heard/.test(document.querySelector('[data-agent="agent:team_lead"] [data-testid=takedo-card-doing]')?.textContent ?? "") ? 1 : 0))

let sampler
const run = {scenario: name, project: scenario.project, started: new Date().toISOString(), messages: [], problems}
try {
    await page.goto(URL, {waitUntil: "networkidle", timeout: 180000})
    await page.waitForFunction(() => window.takedo?.debug?.openBundle !== undefined)
    // Its own name: the backend keeps a notebook per project name, cleared by `make scenario` before each run.
    await page.evaluate(([base64, name]) => window.takedo.debug.openBundle(base64, name), [bundle, `scenario-${name}`])
    await page.waitForFunction(() => window.takedo.adapter !== null)
    // A fresh browser gets the welcome tour when a project opens; Escape closes it.
    if (await page.getByText("Welcome to openDAW").waitFor({timeout: 5000}).then(() => true, () => false)) {
        await page.keyboard.press("Escape")
    }
    await page.getByTestId("takedo-toggle").click()
    await page.waitForFunction(() => document.querySelector("[data-testid=takedo-status]")?.dataset.status === "open")
    // The session's mode, picked before the chat opens (INTERACTION.md, "Modes"); perform, today's behaviour, unless set.
    run.mode = scenario.mode ?? "perform"
    await page.getByTestId(`takedo-mode-${run.mode}`).click()
    const sessionShown = async () => (await page.getByTestId("takedo-session").textContent()).replace("session ", "")
    run.session = await sessionShown()
    run.sessions = [run.session]
    run.before = await full()
    await page.evaluate(() => window.opendaw.engine.play())
    // How far the playhead has gone, against the clock: a stalled engine shows as too few pulses played (the report checks).
    const clock = async () => ({t: Date.now(), played: await page.evaluate(() => window.takedo.adapter.playback().played)})
    run.clock = {start: await clock()}
    // Every 2 s: the playhead's pulses, the audio clock, the engine's CPU load, the page's main-thread lag (the
    // longest a 100 ms timer ran late since the last sample), animation frames, visibility and the engine's own
    // position, so a stall shows which of them stopped.
    // COUNT_FRAMES=0 leaves the frame counter out: its own animation-frame loop may keep headless Chromium's frames
    // coming, and so hide a stall (2026-11-23: 10 runs in a row without one after it was added).
    await page.evaluate(countFrames => {
        window.__lag = {max: 0, last: performance.now()}
        // Animation frames since the last sample: openDAW reads the engine's state (position, playing) only on them.
        window.__frames = null
        if (countFrames) {
            window.__frames = 0
            const frame = () => {window.__frames++; requestAnimationFrame(frame)}
            requestAnimationFrame(frame)
        }
        setInterval(() => {
            const now = performance.now()
            window.__lag.max = Math.max(window.__lag.max, now - window.__lag.last - 100)
            window.__lag.last = now
        }, 100)
    }, process.env.COUNT_FRAMES !== "0")
    run.samples = []
    sampler = setInterval(() => {
        page.evaluate(async queryLoading => {
            const service = window.takedo?.service, engine = service?.engine
            // Whether the engine says everything (samples, instruments) has loaded; null if it doesn't answer in 0.5 s.
            // Only with QUERY_LOADING=1: asked every 2 s, it stalled the engine (2026-11-25: 3 of 3 loop-off recorded runs
            // froze by bar 28 with it, 3 of 3 ran on without it; likely the earlier "environmental" freezes too).
            const loaded = !queryLoading ? null : await Promise.race([engine?.queryLoadingComplete?.() ?? Promise.resolve(null),
                new Promise(resolve => setTimeout(() => resolve(null), 500))])
            // openDAW's dialog after the audio engine traps (it waits for "Restart Engine"; headless, nobody clicks).
            const crash = [...document.querySelectorAll("dialog, [role=dialog], div")]
                .find(element => element.childElementCount < 12 && element.innerText?.startsWith("Audio-Engine Error"))?.innerText ?? null
            const lag = window.__lag.max, frames = window.__frames
            window.__lag.max = 0
            if (window.__frames !== null) {window.__frames = 0}
            return {played: window.takedo.adapter?.playback().played ?? null, ctx: service?.audioContext?.currentTime ?? null,
                state: service?.audioContext?.state ?? null, cpu: engine?.cpuLoad?.getValue?.() ?? null, lag: Math.round(lag),
                frames, visible: document.visibilityState, engine: window.opendaw?.engine?.position?.() ?? null, playing: window.opendaw?.engine?.isPlaying?.() ?? null,
                recording: service?.engine?.isRecording?.getValue?.() ?? null, loaded, crash}
        }, process.env.QUERY_LOADING === "1").then(sample => {
            run.samples.push({t: Date.now(), ...sample})
            if (sample.crash !== null && !problems.some(problem => problem.startsWith("engine crashed"))) {
                problems.push(`engine crashed: ${sample.crash.replace(/\s+/g, " ")}`)
            }
        }, () => {})
    }, 2000)
    for (const step of scenario.messages) {
        // restart_replies: agent lines to wait for after a restart (2: "picking it back up" and the reply; 1 when the
        // backend is killed after the reply, while its edits wait for their bars).
        const {restart_after_ms: restartAfter, restart_replies: restartReplies = 2} = step
        let text = step.text
        const seen = (await agentLines()).length
        const start = Date.now()
        // The user's own line (none for a control move), then at least one reply (two after a restart).
        let replies = 1
        if (step.wait_ms !== undefined) {
            await page.waitForTimeout(step.wait_ms)
            continue
        }
        if (step.loop !== undefined) {
            await page.evaluate(on => {
                const {project} = window.takedo.service.projectProfileService.getValue().unwrap()
                project.editing.modify(() => project.timelineBox.loopArea.enabled.setValue(on))
            }, step.loop)
            text = `(the producer turned the loop ${step.loop ? "on" : "off"})`
            run.messages.push({text, transport: true, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            continue
        }
        if (step.record !== undefined) {
            const started = Date.now()
            // Where the take ended: stopping a recording sends openDAW's playhead back to the start.
            if (step.record === "stop") {run.stoppedAtBar = await page.evaluate(() => window.takedo.adapter.playback().bar)}
            await page.evaluate(async start => {
                const {project} = window.takedo.service.projectProfileService.getValue().unwrap()
                if (start) {project.startRecording(false)} else {project.stopRecording()}
                const deadline = Date.now() + 10000
                while (project.engine.isRecording.getValue() !== start) {
                    if (Date.now() > deadline) {throw new Error(`recording never ${start ? "started" : "stopped"}: the engine's state stopped updating`)}
                    await new Promise(resolve => setTimeout(resolve, 20))
                }
                // Stopping a recording stops openDAW's transport; the scenario plays on, as before it recorded.
                if (!start && !project.engine.isPlaying.getValue()) {
                    window.opendaw.engine.play()
                    while (!project.engine.isPlaying.getValue() && Date.now() < deadline + 5000) {await new Promise(resolve => setTimeout(resolve, 20))}
                }
            }, step.record === "start")
            text = `(the producer ${step.record === "start" ? "started" : "stopped"} recording)`
            run.recording = [...run.recording ?? [], {[step.record]: started}]
            run.messages.push({text, transport: true, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            continue
        }
        if (step.export !== undefined) {
            // {"export": "<name>.odb"}: the project as it is now, saved with the scenarios' projects (one a scenario built,
            // for others to open: a project with parts parked).
            const base64 = await page.evaluate(() => window.takedo.debug.bundle())
            if (base64 !== null) {writeFileSync(join(dirname(file), "projects", step.export), Buffer.from(base64, "base64"))}
            text = `(exported ${step.export}${base64 === null ? ": no project open" : ""})`
            run.messages.push({text, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            continue
        }
        if (step.setup !== undefined) {
            // {"setup": "<script>"}: the project changed before the test, as the producer would have it (a script run as
            // openDAW's own edit, through the page's script op): a melody alone, made from the good base.
            const status = await page.evaluate(code => new Promise(resolve => {
                const {adapter} = window.takedo
                const id = crypto.randomUUID()
                const subscription = adapter.subscribeActivity(({request, status}) => {
                    if (request.id !== id || !["applied", "dropped", "failed"].includes(status.state)) {return}
                    subscription.terminate()
                    resolve(status)
                })
                adapter.apply({id, from: "agent:utility", plan: {op: "script", code, description: "scenario setup"}, when: {at: "asap"}, seq: adapter.snapshot().at.seq})
            }), step.setup)
            text = `(setup: ${status.state}${status.detail ? `, ${status.detail}` : ""})`
            run.messages.push({text, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            await page.waitForTimeout(1000)
            // The song the producer starts from is the one after the setup (its key, its parts), not the file's.
            run.before = await full()
            continue
        }
        if (step.set !== undefined) {
            const ok = await page.evaluate(([ref, value]) => window.takedo.adapter.setAsProducer(ref, value), [step.set, step.value])
            await page.waitForTimeout(2000)   // the page folds a gesture before reporting it
            text = `(the producer set ${step.set} to ${step.value} in openDAW${ok ? "" : ": no such parameter"})`
            run.messages.push({text, set: {ref: step.set, value: step.value, ok}, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            continue
        }
        if (step.review === true) {
            const kept = await fetch(process.env.BACKEND ?? "http://backend:8787/review", {method: "POST"}).then(response => response.text(), error => String(error))
            text = `(the producer's version kept for a template review: ${kept})`
            run.messages.push({text, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            continue
        }
        if (step.watch !== undefined) {
            // {"watch": "<ref>"}: the parameter across the loop as it plays now (Adapter.sweep), its lowest and highest.
            const values = await page.evaluate(ref => window.takedo.adapter.sweep(ref), step.watch)
            const range = values === null ? "no such parameter" : `${Math.min(...values).toFixed(2)} to ${Math.max(...values).toFixed(2)} over the loop`
            text = `(watched ${step.watch}: ${range})`
            run.watched = [...run.watched ?? [], {ref: step.watch, values}]
            run.messages.push({text, watch: step.watch, replyMs: 0, settledMs: 0, settled: true, replies: []})
            console.log(`> ${text}`)
            continue
        }
        if (step.toggle === true) {
            // The robot button: closes TakeDo's team view onto openDAW's own, or opens it again ({"toggle": true}).
            await page.getByTestId("takedo-toggle").click()
            await page.waitForTimeout(1000)
            console.log("> (toggled the team view)")
            continue
        }
        if (step.screenshot !== undefined) {
            // The team view as it looks now: {"screenshot": "<name>"} saves <name>.png with the run; "whole": true the window.
            const shots = join(dirname(file), "runs", `${run.started.replace(/[:.]/g, "-")}_${name}`)
            mkdirSync(shots, {recursive: true})
            const path = join(shots, `${step.screenshot}.png`)
            await (step.whole === true ? page.screenshot({path})
                : page.getByTestId("takedo-column-team").screenshot({path}).catch(() => page.screenshot({path})))
            console.log(`> (screenshot ${step.screenshot})`)
            continue
        }
        if (step.card !== undefined) {
            // ✓ (keep: true) or ✗ on a request's card: {"card": "<words of its title, or \"\" for the last>", "keep": true}.
            const title = await page.evaluate(([words, keep]) => {
                const cards = [...document.querySelectorAll("[data-testid=takedo-direction]")]
                    .filter(card => words === "" || (card.querySelector("[data-testid=takedo-direction-tag]")?.textContent ?? "").toLowerCase().includes(words.toLowerCase()))
                const card = cards.at(-1)
                const button = card?.querySelector(`[data-testid=takedo-direction-${keep ? "keep" : "undo"}]`)
                if (button === undefined || button === null) {return null}
                button.click()
                return card.querySelector("[data-testid=takedo-direction-tag]")?.textContent ?? ""
            }, [step.card, step.keep === true])
            text = title === null ? "(no card for ✓/✗)" : `(${step.keep ? "✓" : "✗"} on the card "${title}")`
            console.log(`> ${text}`)
            await page.waitForTimeout(title === null ? 0 : 8000)
            run.messages.push({text, control: true, replyMs: 0, settledMs: title === null ? 0 : 8000, settled: true, replies: []})
            continue
        }
        if (step.done !== undefined) {
            // ✓ (keep: true) or ✗ on a control, or on the panel it's in: {"done": "<ref, or \"\" for the first>", "keep": true}.
            const selector = `[data-testid=takedo-control]${step.done === "" ? "" : `[data-ref="${step.done}"]`}` +
                `${step.widget === undefined ? "" : `[data-widget="${step.widget}"]`}${step.kind === undefined ? "" : `[data-kind="${step.kind}"]`}`
            const found = await page.waitForSelector(selector, {timeout: 5000, state: "attached"}).then(() => true, () => false)
            const label = found ? await page.evaluate(([selector, keep]) => {
                const control = document.querySelector(selector)
                // One control on show per card: the card rolled to it first, as the producer would.
                control.dispatchEvent(new CustomEvent("takedo-roll-to", {bubbles: true}))
                const holder = control.closest("[data-testid=takedo-control-panel]") ?? control
                holder.querySelector(`[data-done="${keep ? "keep" : "undo"}"]`)?.click()
                return holder.dataset.group ?? control.dataset.ref
            }, [selector, step.keep === true]) : null
            text = label === null ? "(no control for ✓/✗)" : `(${step.keep ? "✓" : "✗"} on ${label})`
            console.log(`> ${text}`)
            if (label === null) {
                run.messages.push({text, control: true, replyMs: 0, settledMs: 0, settled: true, replies: []})
                continue
            }
            await page.waitForTimeout(8000)
            // Still drawn after ✓/✗: the card wasn't redrawn (2026-12-07, session 85fb1dc5: a dial's drag flag held it).
            if (await page.evaluate(ref => document.querySelector(`[data-testid=takedo-control][data-ref="${ref}"]`) !== null, label)) {
                text += " — still on the page 8 s later"
                console.log(`  ${text}`)
            }
            run.messages.push({text, control: true, replyMs: 0, settledMs: 8000, settled: true, replies: []})
            continue
        }
        if (step.drag !== undefined) {
            // A dial dragged and held, then let go: {"drag": "<control ref>", "param": "<its parameter ref>", "pixels": 60}.
            // What plays is read from the playhead on (Adapter.sweep) while it's still held, and after it's let go.
            const selector = `[data-testid=takedo-control][data-ref="${step.drag}"] [data-testid=takedo-control-knob]`
            await page.evaluate(selector => document.querySelector(selector)?.closest("[data-testid=takedo-control]")
                ?.dispatchEvent(new CustomEvent("takedo-roll-to", {bubbles: true})), selector)
            const box = await page.locator(selector).first().boundingBox({timeout: 5000}).catch(() => null)
            const read = () => page.evaluate(ref => window.takedo.adapter.sweep(ref, 8), step.param)
            // What the engine plays: the output's level, sampled 6 times over 600 ms (Meter.ts takedoLevel).
            const level = async () => {
                const levels = []
                for (let k = 0; k < 6; k++) {levels.push(await page.evaluate(() => window.takedoLevel?.() ?? null)); await page.waitForTimeout(100)}
                return levels.every(value => value === null) ? null : Math.max(...levels.filter(value => value !== null))
            }
            let heard = {before: null, held: null, after: null}
            let held = null, before = null, after = null
            if (box !== null) {
                const x = box.x + box.width / 2, y = box.y + box.height / 2
                before = await read()
                heard.before = await level()
                await page.mouse.move(x, y)
                await page.mouse.down()
                for (let k = 1; k <= 10; k++) {await page.mouse.move(x, y - k * (step.pixels ?? 60) / 10); await page.waitForTimeout(80)}
                await page.waitForTimeout(1200)
                held = await read()
                heard.held = await level()
                await page.mouse.up()
                await page.waitForTimeout(1200)
                after = await read()
                heard.after = await level()
            }
            const show = values => values === null ? "none" : values.map(value => Math.round(value * 1000) / 1000).join(" ")
            const loud = value => value === null ? "?" : value.toFixed(3)
            text = box === null ? `(no dial ${step.drag} to drag)` : `(dragged ${step.drag}: ${step.param} before ${show(before)}; held ${show(held)}; let go ${show(after)}; output level before ${loud(heard.before)}, held ${loud(heard.held)}, let go ${loud(heard.after)})`
            console.log(`> ${text}`)
            run.messages.push({text, replyMs: 0, settledMs: 0, settled: true, replies: []})
            continue
        }
        if (step.hold !== undefined) {
            // The mouse pressed on a dial and never let go: {"hold": "<ref, or \"\" for the first dial>"}.
            await page.evaluate(selector => document.querySelector(selector)?.closest("[data-testid=takedo-control]")
                ?.dispatchEvent(new CustomEvent("takedo-roll-to", {bubbles: true})), `[data-testid=takedo-control]${step.hold === "" ? "" : `[data-ref="${step.hold}"]`} [data-testid=takedo-control-knob]`)
            const knob = page.locator(`[data-testid=takedo-control]${step.hold === "" ? "" : `[data-ref="${step.hold}"]`} [data-testid=takedo-control-knob]`).first()
            const box = await knob.boundingBox({timeout: 5000}).catch(() => null)
            if (box !== null) {
                await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
                await page.mouse.down()
            }
            text = box === null ? "(no dial to hold)" : "(the producer pressed a dial and held it)"
            console.log(`> ${text}`)
            run.messages.push({text, control: true, replyMs: 0, settledMs: 0, settled: true, replies: []})
            continue
        }
        if (step.control !== undefined) {
            // widget, kind: the first control of that widget or kind (the Team Lead names its controls itself).
            const selector = `[data-testid=takedo-control]${step.control === "" ? "" : `[data-ref="${step.control}"]`}` +
                `${step.widget === undefined ? "" : `[data-widget="${step.widget}"]`}${step.kind === undefined ? "" : `[data-kind="${step.kind}"]`}`
            const found = await page.waitForSelector(selector, {timeout: 5000, state: "attached"}).then(() => true, () => false)
            const label = found ? await page.evaluate(([selector, value, last, labelled]) => {
                // labelled: only a control whose label has these words ("Bass": the new part's choice, whatever its ref).
                const all = [...document.querySelectorAll(selector)].filter(control => labelled === null
                    || (control.querySelector("[data-role=label]") ?? control.firstElementChild)?.textContent?.includes(labelled))
                if (all.length === 0) {return null}
                const control = last ? all[all.length - 1] : all[0]
                control.dispatchEvent(new CustomEvent("takedo-roll-to", {bubbles: true}))
                // A dial is let go at the value; a switch or a choice is clicked on its option (the value's index); a button pressed.
                const input = control.querySelector("input")
                if (input !== null) {
                    input.value = String(Math.round(value * 100))
                    input.dispatchEvent(new Event("input"))
                    input.dispatchEvent(new Event("change"))
                } else {
                    const buttons = [...control.querySelectorAll("button:not([data-done])")]
                    buttons[Math.min(buttons.length - 1, Math.max(0, Math.round(value)))]?.click()
                }
                return `${control.dataset.ref} (${(control.querySelector("[data-role=label]") ?? control.firstElementChild).textContent})`
            }, [selector, step.value, step.last === true, step.labelled ?? null]) : null
            text = label === null ? `(no control to move${step.control === "" ? "" : ` ${step.control}`})` : `(moved ${label} to ${step.value})`
            if (label === null) {
                run.messages.push({text, control: true, replyMs: 0, settledMs: 0, settled: true, replies: []})
                console.log(`> ${text}`)
                continue
            }
            replies = 0
        } else {
            await page.getByTestId("takedo-input").fill(text)
            await page.getByTestId("takedo-input").press("Enter")
        }
        if (restartAfter !== undefined) {
            await sleep(restartAfter)
            writeFileSync(join(dirname(file), ".restart"), "")
            // The page reconnects to a new backend session; then "picking it back up", then the reply.
            await page.waitForFunction(old => {
                const shown = document.querySelector("[data-testid=takedo-session]")?.textContent ?? ""
                return document.querySelector("[data-testid=takedo-status]")?.dataset.status === "open" && !shown.endsWith(old)
            }, run.sessions.at(-1), {timeout: 120000})
            run.sessions.push(await sessionShown())
            console.log(`  (backend restarted ${(restartAfter / 1000).toFixed(0)} s in; session ${run.sessions.at(-1)})`)
            replies = restartReplies
        }
        // A dial moved between its two takes is played by code, with no reply: waited for briefly, then its edits.
        await page.waitForFunction(([seen, replies]) => document.querySelectorAll("[data-testid=takedo-chat] li[data-from]").length > seen + replies,
            [seen, replies], {timeout: step.control !== undefined ? ControlReplyMs : ReplyMs}).catch(() => {})
        const replyMs = Date.now() - start
        // Replies can keep coming while the utility works; wait for its edits to land.
        const settleStart = Date.now()
        let quiet = 0
        while (step.no_settle !== true && Date.now() - settleStart < SettleMs && quiet < 3) {
            await page.waitForTimeout(1000)
            quiet = await landing() === 0 ? quiet + 1 : 0
        }
        const lines = (await agentLines()).slice(seen).filter(line => line.from !== "user")
        run.messages.push({text, ...(step.control !== undefined ? {control: true} : {}), ...(restartAfter !== undefined ? {restartAfterMs: restartAfter, restartReplies} : {}), replyMs, settledMs: Date.now() - start, settled: quiet >= 3, replies: lines})
        console.log(`> ${text}\n${lines.map(line => `  ${line.shown ?? line.from}: ${line.text}`).join("\n")}\n  (${(replyMs / 1000).toFixed(1)} s to reply, ${((Date.now() - start) / 1000).toFixed(1)} s to settle)`)
    }
    // The requests' cards, each with how many lines, controls and activity rows carry its tag.
    run.directions = await page.evaluate(() => [...document.querySelectorAll("[data-testid=takedo-direction]")].map(card => {
        const id = card.dataset.direction
        const tagged = scope => document.querySelectorAll(`${scope} [data-direction-tag="${id}"]`).length
        return {title: card.querySelector("[data-testid=takedo-direction-tag]")?.textContent ?? "", state: card.dataset.state,
            text: card.querySelector("[data-testid=takedo-direction-tag]")?.title ?? "", lines: card.querySelectorAll("li[data-from]").length,
            controls: tagged("[data-testid=takedo-control]"), activity: tagged("[data-testid=takedo-activity] li")}
    }))
    run.controls = await page.evaluate(() => [...document.querySelectorAll("[data-testid=takedo-control]")].map(control => ({
        ref: control.dataset.ref, label: (control.querySelector("[data-role=label]") ?? control.firstElementChild).textContent, widget: control.dataset.widget,
        direction: control.querySelector("[data-testid=takedo-direction-tag]")?.textContent ?? undefined,
        value: control.querySelector("input") !== null ? Number(control.querySelector("input").value) / 100
            : Math.max(0, [...control.querySelectorAll("button:not([data-done])")].findIndex(button => button.dataset.on === "true"))})))
    run.after = await full()
    run.playing = await page.evaluate(() => window.opendaw.engine.isPlaying())
    run.clock.end = await clock()
} catch (error) {
    problems.push(`runner: ${error.message}`)
    console.error(error)
} finally {
    clearInterval(sampler)
    run.finished = new Date().toISOString()
    run.console = consoleLines
    const out = join(dirname(file), "runs", `${run.started.replace(/[:.]/g, "-")}_${name}`)
    mkdirSync(out, {recursive: true})
    // What the page showed when the run went wrong (a dialog, a stopped transport).
    if (problems.length > 0) {await page.screenshot({path: join(out, "problem.png")}).catch(() => {})}
    writeFileSync(join(out, "run.json"), JSON.stringify(run, null, 1))
    console.log(`run written to ${out}`)
    await browser.close()
}
