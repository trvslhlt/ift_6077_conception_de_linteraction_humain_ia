// A scenario run's report (`make scenario`): what the producer read, what changed in the project, and a few checks
// code can make, from the runner's run.json (test/scenario.mjs) and the backend's session log. Writes report.md beside
// run.json and prints it. Usage: node src/report.ts <run dir> [sessions dir]
import {existsSync, readdirSync, readFileSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import type {Note, Snapshot, Track} from "../../shared/protocol.ts"
import {analyse, type DetectedKey, isDrums} from "./analysis.ts"
import {isSilent, MaxReplySentences} from "./utility.ts"
import {type Entry as Activity, ownedBy} from "./ledger.ts"

type Line = { from: string, shown?: string, text: string }
type Run = {
    scenario: string, project: string, session?: string, sessions?: string[], started: string, clock?: { start: Tick, end?: Tick }, playing?: boolean, stoppedAtBar?: number, problems: string[]
    recording?: Array<{ start?: number, stop?: number }>
    before?: Snapshot, after?: Snapshot
    controls?: Array<{ ref: string, label: string, value: number, direction?: string }>
    directions?: Array<{ title: string, state: string, text: string, lines: number, controls: number, activity: number }>
    messages: Array<{ text: string, set?: { ref: string, value: number, ok: boolean }, control?: boolean, transport?: boolean, restartAfterMs?: number, restartReplies?: number, replyMs: number, settledMs: number, settled: boolean, replies: Line[] }>
}
type Tick = { t: number, played: number }
type Entry = Record<string, any> & { t: number, type: string }

const [runDir, sessionsDir = join(import.meta.dirname, "../../sessions")] = process.argv.slice(2)
if (runDir === undefined) {throw new Error("usage: node src/report.ts <run dir> [sessions dir]")}
const run: Run = JSON.parse(readFileSync(join(runDir, "run.json"), "utf8"))
// One backend session per connection: more than one when the backend was restarted during the run.
const sessions = run.sessions ?? (run.session === undefined ? [] : [run.session])
const sessionDirs = sessions.map(session => readdirSync(sessionsDir).find(name => name.endsWith(`_${session.slice(0, 8)}`)))
const sessionDir = sessionDirs[0]
// A line the backend was still writing (or two interleaved, or cut by a kill) is skipped and counted.
const unreadable: string[] = []
const logs: Entry[][] = sessionDirs.map(dir => dir === undefined || !existsSync(join(sessionsDir, dir, "log.jsonl")) ? []
    : readFileSync(join(sessionsDir, dir, "log.jsonl"), "utf8").trim().split("\n").flatMap(line => {
        try {return [JSON.parse(line)]} catch {unreadable.push(line.slice(0, 80)); return []}
    }))
const log: Entry[] = logs.flat()
// Tracks the producer muted themselves, by hand or with a switch bound to the mute (the page sets it as their hand).
const mutedByProducer = new Set(log.filter(entry => entry.type === "change" && entry.actor === "user")
    .flatMap(entry => ((entry as unknown as { changes?: Array<{ ref: string, to: number }> }).changes ?? [])
        .filter(change => /^t\d+\.mix\.mute$/.test(change.ref) && change.to >= 0.5).map(change => change.ref.replace(/\.mix\.mute$/, ""))))

const Names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const scale = (key: DetectedKey): Set<number> => {
    const tonic = Names.indexOf(key.tonic)
    // Minor counts its raised 7th too (harmonic minor's leading tone, in the V chord: D# in B7 for E minor), which
    // minor-key progressions borrow as a matter of course; it was flagged as a clash in run after run (2026-11-23).
    const steps = key.mode === "major" ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10, 11]
    return new Set(steps.map(step => (tonic + step) % 12))
}
const notesOf = (track: Track): Note[] => track.regions.flatMap(region => region.notes ?? [])
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const noteName = (pitch: number): string => `${Names[pitch % 12]}${Math.floor(pitch / 12) - 2}`
const sentences = (text: string): number => text.split(/(?<=[.!?])\s+/).filter(part => part.trim() !== "").length
const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

const out: string[] = []
const check = (ok: boolean, text: string): void => {out.push(`- ${ok ? "✅" : "❌"} ${text}`)}
out.push(`# ${run.scenario}: ${run.started}`, "",
    `Project \`${run.project}\`, session${sessions.length > 1 ? "s" : ""} ${sessions.map(session => `\`${session}\``).join(", ") || "`none`"}${sessionDir === undefined ? " (no session log found)" : ""}.`)
if (unreadable.length > 0) {run.problems.push(`${unreadable.length} unreadable session log lines, skipped: ${unreadable.join(" | ")}`)}
if (run.problems.length > 0) {out.push("", "**Problems:**", ...run.problems.map(problem => `- ${problem}`))}

// ---------- the conversation ----------
out.push("", "## Conversation", "")
for (const message of run.messages) {
    out.push(message.set !== undefined ? `**Producer**, by hand: ${message.text}` : message.control === true ? `**Producer** moves a control: ${message.text}`
        : message.transport === true ? `**Producer**, transport: ${message.text}` : `**Producer:** ${message.text}`, "")
    if (message.restartAfterMs !== undefined) {out.push(`_(backend killed ${seconds(message.restartAfterMs)} after this message)_`, "")}
    for (const line of message.replies) {
        const shown = (line.shown ?? line.from).replace(/^agent:/, "").replace(/_/g, " ")
        out.push(`**${shown}** (${sentences(line.text)} sentences): ${line.text}`, "")
    }
    out.push(`_${seconds(message.replyMs)} to reply, ${seconds(message.settledMs)} until its edits landed${message.settled ? "" : " (still landing when the runner moved on)"}._`, "")
}

// ---------- the edits ----------
const requests = log.filter(entry => entry.type === "request")
const statuses = log.filter(entry => entry.type === "status")
const final = new Map<string, Entry>()
statuses.forEach(entry => final.set(entry.request, entry))
const applied = statuses.filter(entry => entry.state === "applied")
const failed = [...final.values()].filter(entry => entry.state === "failed" || (entry.state === "dropped" && entry.reason !== "cancelled"))
// Edits landing together: the most applied in any window of one bar (at the tempo the run started at).
const barMs = run.before === undefined ? 2000 : 60000 / run.before.timeline.bpm * run.before.timeline.signature[0]
// When an edit starts to land: its first "running" (a ramp) or "applied" status; a ramp reports applied when it ends.
const startedAt = new Map<string, number>()
statuses.forEach(entry => {
    if ((entry.state === "running" || entry.state === "applied") && !startedAt.has(entry.request)) {startedAt.set(entry.request, entry.t)}
})
const times = applied.map(entry => startedAt.get(entry.request) ?? entry.t).sort((a, b) => a - b)
const bunched = times.reduce((most, t, index) => Math.max(most, times.slice(index).filter(other => other - t < barMs).length), 0)
// Steps of one message landing in the opposite order to their bars (the loop's trap): pairs, per producer message.
const messageTimes = log.filter(entry => entry.type === "chat" && entry.from === "user").map(entry => entry.t)
const windowOf = (t: number): number => messageTimes.filter(start => start <= t).length
const landedAt = new Map(applied.map(entry => [entry.request, startedAt.get(entry.request) ?? entry.t]))
// A plan's bars in the order it means them: anchored (When's from), bars of playing after its message (2026-11-24), so
// as they are; else the timeline's.
const unrolled = (when: Entry): number => when.bar
// A ramp on an effect added in the same plan (add_effect's then) can't start before the effect is on: its bar counts as
// no earlier than the effect's.
const addedAt = new Map<string, number>()
statuses.forEach(entry => {
    const device = entry.result?.device?.ref
    const when = requests.find(request => request.id === entry.request)?.when
    if (entry.state === "applied" && typeof device === "string" && typeof when?.bar === "number") {addedAt.set(device, unrolled(when))}
})
const barOf = (entry: Entry): number => {
    const parent = [...addedAt].find(([device]) => typeof entry.plan.ref === "string" && entry.plan.ref.startsWith(`${device}.`))
    return parent === undefined ? unrolled(entry.when) : Math.max(unrolled(entry.when), parent[1])
}
const timed = requests.filter(entry => entry.when?.at === "bar" && landedAt.has(entry.id)).map((entry): Entry => ({...entry, when: {...entry.when, bar: barOf(entry)}}))
// Each worker's part goes out when it's planned, so parts aren't in lockstep: order is checked within a part (a job's
// steps), across all of a window's edits only when the job isn't known.
const jobOfStep = new Map(log.filter(entry => entry.type === "board" && entry.event === "staged" && entry.job !== undefined)
    .map(entry => [entry.id, entry.job]))
const jobOfRequest = new Map(log.filter(entry => entry.type === "board" && entry.event === "linked")
    .map(entry => [entry.request, jobOfStep.get(entry.step)]))
// Without a job (the Team Lead's own edits: a recall), steps of one plan share its anchor.
const samePart = (a: Entry, b: Entry): boolean => {
    const [jobA, jobB] = [jobOfRequest.get(a.id), jobOfRequest.get(b.id)]
    if (jobA !== undefined || jobB !== undefined) {return jobA === jobB}
    return a.when.from !== undefined && b.when.from !== undefined && a.when.from.position === b.when.from.position && a.when.from.played === b.when.from.played
}
const outOfOrder = timed.flatMap((first, index) => timed.slice(index + 1).filter(second =>
    windowOf(first.t) === windowOf(second.t) && samePart(first, second) && first.when.bar !== second.when.bar &&
    Math.sign(second.when.bar - first.when.bar) !== Math.sign(landedAt.get(second.id)! - landedAt.get(first.id)!) &&
    Math.abs(landedAt.get(second.id)! - landedAt.get(first.id)!) > barMs / 2).map(second => [first, second]))
const models = log.filter(entry => entry.type === "model")
// costUsd is an agent session's running total: the largest per session (the SDK's, when logged; else per backend
// session), added up, per job (the captain's and the workers').
const agentCost = (job: string): number => {
    const most = new Map<string, number>()
    logs.forEach((entries, index) => entries.filter(entry => entry.type === "model" && entry.job === job).forEach(entry => {
        const key = entry.session ?? `backend-${index}`
        most.set(key, Math.max(most.get(key) ?? 0, entry.costUsd ?? 0))
    }))
    return [...most.values()].reduce((sum, cost) => sum + cost, 0)
}
const utilityCost = agentCost("utility"), captainCost = agentCost("captain")
const workerSessions = new Set(log.filter(entry => entry.type === "model" && entry.job === "utility").map(entry => entry.session)).size
const byJob = new Map<string, { calls: number, ms: number, out: number }>()
models.forEach(entry => {
    const job = byJob.get(entry.job) ?? {calls: 0, ms: 0, out: 0}
    byJob.set(entry.job, {calls: job.calls + 1, ms: job.ms + (entry.ms ?? 0), out: job.out + (entry.outputTokens ?? 0)})
})
out.push("## Edits", "",
    `${requests.length} requested, ${applied.length} applied, ${failed.length} not done, ${[...final.values()].filter(entry => entry.reason === "cancelled").length} cancelled; landed over ${times.length > 1 ? seconds(times[times.length - 1] - times[0]) : "0 s"}; at most ${bunched} in one bar.`, "",
    ...requests.map(entry => {
        const plan = entry.plan
        const what = plan.op === "script" ? plan.description ?? "script" : plan.op === "ramp" ? `${plan.ref} → ${plan.to} over ${plan.beats} beats`
            : plan.op === "add_effect" ? `${plan.device} on ${plan.track}` : plan.op === "send" ? `${plan.track} into the ${plan.bus} return` : `${plan.op} ${plan.ref ?? plan.track ?? ""}`
        const state = final.get(entry.id)?.reason === "cancelled" ? "cancelled" : final.get(entry.id)?.state ?? "no status"
        return `- ${String(entry.from).replace("agent:", "")}: ${what}${entry.when?.at === "bar" ? `, bar ${entry.when.bar}` : ""} (${state})`
    }), "",
    `Model calls: ${[...byJob].map(([job, {calls, ms, out}]) => `${job} ${calls} (${seconds(ms)}, ${out} tokens out)`).join(", ") || "none"}; agents $${(utilityCost + captainCost).toFixed(2)} (captain $${captainCost.toFixed(2)}, workers $${utilityCost.toFixed(2)} over ${workerSessions} session${workerSessions === 1 ? "" : "s"}).`)

// ---------- the music ----------
out.push("", "## Checks", "")
const {before, after} = run
if (before === undefined || after === undefined) {
    out.push("No project snapshots: the run didn't finish.")
} else {
    const key = analyse(before).key
    const inKey = key === null ? null : scale(key)
    out.push(`Key before: ${key === null ? "unknown" : `${key.tonic} ${key.mode} (confidence ${key.confidence})`}; tempo ${before.timeline.bpm} → ${after.timeline.bpm} BPM.`, "")
    // New or rewritten pitched parts, against the starting key.
    const previous = new Map(before.tracks.map(track => [track.ref, JSON.stringify(notesOf(track))]))
    const changed = after.tracks.filter(track => !isDrums(track) && notesOf(track).length > 0 && previous.get(track.ref) !== JSON.stringify(notesOf(track)))
    if (inKey !== null) {
        for (const track of changed) {
            const notes = notesOf(track)
            const outside = notes.filter(([, pitch]) => !inKey.has(pitch % 12))
            const share = 1 - outside.length / notes.length
            // Strict: in a chord part one note out of key is a clash you hear on every pass.
            check(share >= 0.95, `${track.name}: ${Math.round(share * 100)}% of its ${notes.length} notes in ${key!.tonic} ${key!.mode}` +
                `${previous.has(track.ref) ? " (rewritten)" : " (new)"}` +
                `${outside.length > 0 ? `; outside it: ${[...new Set(outside.map(([pos, pitch]) => `${noteName(pitch)} at ${pos}`))].join(", ")}` : ""}`)
        }
        if (changed.length === 0) {out.push("- No pitched part was written or rewritten.")}
    }
    // Every starting part still there, heard, and in its register (a bass stays a bass).
    for (const track of before.tracks) {
        const now = after.tracks.find(candidate => candidate.ref === track.ref)
        if (now === undefined) {if (after.playback.mode === "compose") {out.push(`- ${track.name}: deleted (compose)`)} else {check(false, `${track.name}: removed`)}; continue}
        const [was, is] = [notesOf(track), notesOf(now)]
        // The producer's own mute (by hand, or their switch on it) is their choice, not a part lost.
        if (now.mix.mute && !track.mix.mute && mutedByProducer.has(track.ref)) {out.push(`- ${track.name}: muted by the producer`); continue}
        if (now.mix.mute && !track.mix.mute) {
            // Parked for a new part of its kind (a style's kit for the old drums, a new bass for the old): replaced, as
            // a style change does in perform. Muted with nothing in its place is a part lost.
            const low = (notes: ReturnType<typeof notesOf>) => notes.length > 0 && Math.max(...notes.map(([, pitch]) => pitch)) < 60
            // A kit on a soundfont (General MIDI drums, "Shoegaze Room Kit") has no pads to read: its name says it (roleOf).
            const drums = (candidate: Track) => isDrums(candidate) || /\bkit\b|drum/i.test(candidate.name)
            const successor = after.tracks.find(other => !before.tracks.some(old => old.ref === other.ref) && !other.mix.mute
                && notesOf(other).length > 0 && drums(other) === drums(track) && (drums(track) || low(notesOf(other)) === low(was)))
            check(successor !== undefined, `${track.name}: muted${successor !== undefined ? `, replaced by ${successor.name}` : ", nothing in its place"}`)
            continue
        }
        if (was.length > 0 && is.length === 0) {check(false, `${track.name}: no notes left`); continue}
        if (isDrums(track) || was.length === 0) {check(true, `${track.name}: still playing`); continue}
        const [from, to] = [median(was.map(([, pitch]) => pitch)), median(is.map(([, pitch]) => pitch))]
        // A bass (every note below openDAW's C3, MIDI 60) may move within the bass range: going deeper isn't a change of
        // role (a lofi bass an octave lower flagged as one, 2026-11-23). It fails only by leaving that range: up to C3 or
        // more, or below a bass guitar's lowest string (MIDI 28, E0 in openDAW's naming). Other parts: within an octave.
        if (Math.max(...was.map(([, pitch]) => pitch)) < 60) {
            const [low, high] = [Math.min(...is.map(([, pitch]) => pitch)), Math.max(...is.map(([, pitch]) => pitch))]
            check(high < 60 && low >= 28, `${track.name}: still a bass, ${noteName(low)}–${noteName(high)} (was median ${noteName(from)}, now ${noteName(to)})`)
            continue
        }
        check(Math.abs(to - from) <= 12, `${track.name}: register ${noteName(from)} → ${noteName(to)} (median note)`)
    }
    const added = after.tracks.filter(track => !before.tracks.some(candidate => candidate.ref === track.ref))
    // A part whose notes end up near-silent (2026-11-24: drums rewritten at velocities 0.002-0.007 faded out).
    const silent = after.tracks.filter(track => !track.mix.mute).flatMap(track => {
        const velocities = track.regions.flatMap(region => (region.notes ?? []).map(note => note[3])).sort((a, b) => a - b)
        return velocities.length > 0 && velocities[Math.floor(velocities.length / 2)] < 8 ? [`${track.name} (median velocity ${velocities[Math.floor(velocities.length / 2)]} of 127)`] : []
    })
    check(silent.length === 0, `${silent.length} parts with near-silent notes${silent.length > 0 ? `: ${silent.join(", ")}` : ""}`)
    // While the loop is on, a new region outside it is never heard (2026-11-24: a keys part written at bars 4-17 of a
    // bars 1-4 loop sounded as one chord per pass).
    const barOf = (pos: string): number => Number(pos.split(".")[0])
    const loop = after.playback.loop
    if (loop?.on === true) {
        const [from, to] = [barOf(loop.from), barOf(loop.to)]
        const existed = new Set(before.tracks.flatMap(track => track.regions.map(region => `${track.name}@${region.from}`)))
        const unheard = after.tracks.flatMap(track => track.regions
            .filter(region => {
                if (existed.has(`${track.name}@${region.from}`) || region.muted) {return false}
                const [start, end] = [barOf(region.from), barOf(region.to)]
                return Math.max(0, Math.min(end, to) - Math.max(start, from)) < Math.min(end - start, to - from) / 2
            })
            .map(region => `${track.name} ${region.from}–${region.to}`))
        check(unheard.length === 0, `${unheard.length} new regions barely inside the loop (bars ${from}–${to - 1}), so mostly unheard${unheard.length > 0 ? `: ${unheard.join(", ")}` : ""}`)
        // A new part should sound through the loop, not stop partway (2026-11-24: a keys part written for a 4-bar loop,
        // then stretched to the new 16-bar loop without repeating, was silent in bars 5-16 of each pass). A bar counts
        // as heard when a note sounds in it: the region's notes, repeated every loop length if it loops, with lengths.
        const beatsPerBar = after.timeline.signature[0]
        const gaps = added.filter(track => track.kind !== "bus" && !track.mix.mute).flatMap(track => {
            const heard = new Set<number>()
            track.regions.filter(region => !region.muted).forEach(region => {
                const [start, end] = [barOf(region.from), barOf(region.to)]
                const notes = (region.notes ?? []).map(([pos, , sixteenths]) => {
                    const [bars, beat, sixteenth] = pos.split(/[.:]/).map(Number)
                    const at = bars - 1 + ((beat - 1) + (sixteenth - 1) / 4) / beatsPerBar
                    return [at, at + sixteenths / 4 / beatsPerBar] as const
                })
                const every = region.loop ?? end - start
                for (let offset = 0; offset < end - start; offset += Math.max(1, every)) {
                    notes.forEach(([on, off]) => {
                        for (let bar = Math.floor(on); bar < Math.min(Math.ceil(off), every); bar++) {
                            if (offset + bar < end - start) {heard.add(start + offset + bar)}
                        }
                    })
                }
            })
            // A part staged in (2026-12-03: "starting at bar 4") is silent before it enters, as asked: only a gap after
            // its first heard bar counts.
            const enters = Math.min(...heard)
            const silent = Array.from({length: to - from}, (_, index) => from + index).filter(bar => bar > enters && !heard.has(bar))
            return silent.length > 0 && silent.length < to - from ? [`${track.name} (silent in ${silent.length} of the loop's ${to - from} bars, from bar ${silent[0]})`] : []
        })
        check(gaps.length === 0, `${gaps.length} new parts silent for part of each pass of the loop${gaps.length > 0 ? `: ${gaps.join(", ")}` : ""}`)
    } else if (loop !== undefined && after.playback.playing) {
        // With the loop off, a new part should still be playing where the song is (2026-11-25: a live jam's chords and
        // pad were placed at bars 1-17 while the playhead was at bars 15 and 70, and never heard).
        const now = run.stoppedAtBar ?? after.playback.bar
        const gone = added.filter(track => track.kind !== "bus" && !track.mix.mute && !track.regions.some(region =>
            !region.muted && barOf(region.from) <= now && now < barOf(region.to)))
            .map(track => `${track.name} (${track.regions.map(region => `${region.from}–${region.to}`).join(", ") || "no regions"})`)
        check(gone.length === 0, `${gone.length} new parts not playing at the end (bar ${now}, loop off)${gone.length > 0 ? `: ${gone.join(", ")}` : ""}`)
    }
    // In perform nothing is deleted (2026-11-25): a part or effect taken out is parked, so it can come back and a take keeps it.
    const afterTracks = new Map(after.tracks.map(track => [track.ref, track]))
    const gone = before.tracks.filter(track => !afterTracks.has(track.ref)).map(track => track.name)
    const goneEffects = before.tracks.flatMap(track => track.effects.filter(effect =>
        !(afterTracks.get(track.ref)?.effects ?? []).some(other => other.ref === effect.ref)).map(effect => `${track.name} ${effect.name}`))
    // In compose they may be (2026-12-03): listed, not judged.
    if (after.playback.mode === "compose") {
        out.push(`- Deleted (compose): ${[...gone, ...goneEffects].join(", ") || "nothing"}`)
    } else {
        check(gone.length === 0 && goneEffects.length === 0, `${gone.length + goneEffects.length} parts or effects deleted rather than parked` +
            `${gone.length + goneEffects.length > 0 ? `: ${[...gone, ...goneEffects].join(", ")}` : ""}`)
    }
    if (added.length > 0) {out.push(`- New tracks: ${added.map(track => `${track.name} (${track.device?.name ?? track.instrument ?? "?"})`).join(", ")}`)}
    check(failed.length === 0, `${failed.length} edits not done${failed.length > 0 ? `: ${failed.map(entry => entry.detail ?? entry.reason ?? entry.state).join("; ")}` : ""}`)
    // Loop off (2026-11-25): an agent's set or ramp is written into the parameter's automation lane where it lands, so an
    // export replays the parks and fades in their place; with the loop on, it's a mixer setting for the whole loop.
    const values = requests.filter(entry => entry.from !== "user" && ["set", "ramp"].includes(entry.plan.op) && final.get(entry.id)?.state === "applied")
    const timed = values.filter(entry => (final.get(entry.id)?.detail ?? "").startsWith("in the timeline"))
    if (values.length > 0) {out.push(`- Value changes (set, ramp) written into the timeline as automation: ${timed.length} of ${values.length} (the rest are mixer settings: the loop was on or playback stopped)`)}
    out.push(`- At most ${bunched} edits landed in one bar`)
    const label = (entry: Entry): string => entry.plan.description ?? `${entry.plan.op} ${entry.plan.ref ?? entry.plan.device ?? ""}`.trim()
    check(outOfOrder.length === 0, `${outOfOrder.length} pairs of a part's steps landed in the opposite order to their bars` +
        `${outOfOrder.length > 0 ? `: ${outOfOrder.slice(0, 3).map(([first, second]) => `${label(first)} (bar ${first.when.bar}) / ${label(second)} (bar ${second.when.bar})`).join("; ")}` : ""}`)
    check(run.playing === true, `engine ${run.playing ? "still playing" : "stopped"} at the end`)
    // The output's dropouts, each second's, credited to the edits that landed in the 1.5 s before it (2026-12-06, the
    // producer: "the audio breaks up when a large direction starts"), by kind: which edits the audio breaks up after.
    const dropouts = log.filter(entry => entry.type === "heartbeat").flatMap(entry => (entry.dropouts ?? []) as Array<{ t: number, ms: number }>)
    if (dropouts.length > 0) {
        const byId = new Map(requests.map(entry => [entry.id, entry]))
        const kindOf = (plan: Record<string, any>): string => plan.op === "script"
            ? /a new track playing/.test(plan.description ?? "") ? "a new part" : `script: ${String(plan.description ?? "").replace(/[:(].*$/, "").slice(0, 40)}`
            : plan.op === "add_effect" ? `add ${plan.device}` : plan.op
        const credit = new Map<string, number>()
        let unexplained = 0
        dropouts.forEach(({t, ms}) => {
            const landed = applied.filter(entry => entry.t <= t && entry.t > t - 1500).map(entry => byId.get(entry.request)).filter(entry => entry !== undefined)
            if (landed.length === 0) {unexplained += ms; return}
            const kinds = landed.map(entry => kindOf(entry!.plan))
            kinds.forEach(kind => credit.set(kind, (credit.get(kind) ?? 0) + ms / kinds.length))
        })
        const total = dropouts.reduce((sum, {ms}) => sum + ms, 0)
        out.push(`- Dropouts: ${total} ms over ${dropouts.length} seconds; after ${[...credit].sort((a, b) => b[1] - a[1]).slice(0, 8)
            .map(([kind, ms]) => `${kind} ${Math.round(ms)} ms`).join(", ") || "nothing"}${unexplained > 0 ? `; ${unexplained} ms with nothing landing` : ""}`)
    }
    // Pulses played against the clock, at the slower of the two tempos (960 a beat): a stall shows as too few.
    const {start, end} = run.clock ?? {start: undefined, end: undefined}
    if (start !== undefined && end !== undefined && end.t > start.t) {
        // The slowest the run went: a tempo glided down and back (a style taken back) played slower between its ends.
        const tempos = log.filter(entry => entry.type === "activity").map(entry => Number(entry.touched?.tempo?.to)).filter(bpm => Number.isFinite(bpm) && bpm > 0)
        const expected = (end.t - start.t) / 60000 * Math.min(before.timeline.bpm, after.timeline.bpm, ...tempos) * 960
        const share = (end.played - start.played) / expected
        check(share >= 0.8, `playhead moved ${Math.round(share * 100)}% as far as the clock says it should (under 80%: the playhead fell behind, from a tempo near 0 or a stalled engine; the run's samples show which, and edits timed by bars bunch up)`)
    }
    // After a restart: the message picked back up, in the same agent conversation (the SDK's session, resumed).
    if (run.messages.some(message => message.restartAfterMs !== undefined)) {
        const agentSessions = log.filter(entry => entry.type === "agent_session")
        const ids = new Set(agentSessions.map(entry => entry.session).filter(id => typeof id === "string"))
        const recovered = agentSessions.filter(entry => entry.recover !== undefined)
        // Jobs the restart cut off (the captain's workers): handed out again afterwards.
        const jobsLost = log.find(entry => entry.type === "board" && entry.event === "jobs_lost")
        if (jobsLost !== undefined) {
            const again = log.filter(entry => entry.type === "board" && entry.event === "job" && entry.t > jobsLost.t)
            check(again.length > 0, `${jobsLost.jobs.length} jobs cut off by the restart; ${again.length} handed out after it`)
        }
        // Only when the kill cut a turn off (restart_replies 1: it came after the reply, nothing to pick up; or the
        // captain had already replied and only its workers were cut off).
        if (jobsLost === undefined && run.messages.some(message => message.restartAfterMs !== undefined && message.restartReplies !== 1)) check(recovered.some(entry => entry.recent === true), `${recovered.length > 0 ? `picked back up after the restart: "${recovered[0].recover}"` : "no message was picked back up after the restart"}`)
        // Timed edits waiting at the restart kept waiting and landed (the board, reconciled when the page reconnected).
        const reconciled = log.filter(entry => entry.type === "board" && entry.event === "reconciled" && (entry.coming.length > 0 || entry.lost.length > 0)).at(-1)
        if (reconciled !== undefined) {
            const requestOf = new Map(log.filter(entry => entry.type === "board" && entry.event === "linked").map(entry => [entry.step, entry.request]))
            const landed = (reconciled.coming as string[]).filter(step => final.get(requestOf.get(step))?.state === "applied")
            const gone = (reconciled.gone ?? []) as string[]
            check(landed.length === reconciled.coming.length && gone.length === 0,
                `after the restart: ${landed.length} of ${reconciled.coming.length} timed edits still waiting landed; ${gone.length} gone from the page; ${reconciled.lost.length - gone.length} staged and never sent (re-planned by the resumed turn)`)
        }
        check(agentSessions.some(entry => entry.resumed === true) && ids.size === 1,
            `one agent conversation across the restart (${ids.size} session${ids.size === 1 ? "" : "s"}${agentSessions.some(entry => entry.resumed === true) ? ", resumed" : ", none resumed"})`)
    }
    // Controls (when the scenario moves one): offered, and each move heard: a reply and edits after it.
    if (run.messages.some(message => message.control === true)) {
        type Offered = { ref: string, label: string, low: string, high: string, widget?: string, kind?: string, options?: string[],
            bind?: Array<{ ref: string }> }
        const offered = log.filter(entry => entry.type === "controls" && Array.isArray(entry.controls)).flatMap(entry => entry.controls as Offered[])
        const shape = (control: Offered): string => `${control.kind === "direct" ? "direct " : ""}${control.widget ?? "dial"}` +
            (control.widget === "button" ? "" : control.widget === "choice" ? `: ${(control.options ?? []).join(" / ")}` : `: ${control.low} → ${control.high}`) +
            (control.bind === undefined ? "" : `, on ${control.bind.map(bound => bound.ref).join(", ")}`)
        check(offered.length > 0, offered.length > 0
            ? `controls offered: ${[...new Map(offered.map(control => [control.ref, `"${control.label}" (${shape(control)})`])).values()].join(", ")}`
            : "no control was offered")
        const moves = log.filter(entry => entry.type === "control")
        for (const move of moves) {
            // Its window ends at the producer's next message or move.
            const next = log.find(entry => entry.t > move.t && (entry.type === "control" || entry.type === "chat" && entry.from === "user"
                || entry.type === "board" && entry.event === "control_done"))?.t ?? Infinity
            const edits = requests.filter(entry => entry.t > move.t && entry.t < next).length
            // A note that the control's part is out (a dimmed control) isn't a reply to the move.
            const replied = log.some(entry => entry.t > move.t && entry.t < next && entry.type === "chat" && entry.from !== "user"
                && !/ is out right now, so /.test(String(entry.text)))
            // A direct control's move is the producer's own hand on its parameters, set by the page: no reply, no agent
            // edits, a change of the producer's on each bound parameter within a second.
            if (move.kind === "direct") {
                const bound = (offered.findLast(control => control.ref === move.ref)?.bind ?? []).map(entry => entry.ref)
                const set = log.filter(entry => entry.type === "change" && entry.actor === "user" && entry.t >= move.t - 1000 && entry.t < move.t + 1000)
                    .flatMap(entry => (entry.changes as Array<{ ref: string }>).map(change => change.ref)).filter(ref => bound.includes(ref))
                check(set.length > 0 && !replied, `moving ${move.ref} (direct) to ${move.value}: ${set.length > 0 ? `set ${[...new Set(set)].join(", ")} as the producer's hand`
                    : `none of ${bound.join(", ") || "its parameters"} set`}${replied ? ", and a reply (none expected)" : ""}`)
                continue
            }
            // Between a dial's two takes a move is played by code (blend.ts): no reply, its edits within seconds.
            const blend = log.find(entry => entry.t >= move.t && entry.t < next && entry.type === "blend")
            if (blend !== undefined) {
                const first = requests.find(entry => entry.t > move.t && entry.t < next)
                check(edits > 0, `moving ${move.ref} to ${move.value}: played between its takes by code (${Math.round(Number(blend.f) * 100)}% of the way), ` +
                    `${edits} edits${first === undefined ? "" : `, the first ${((first.t - move.t) / 1000).toFixed(1)} s after`}`)
                continue
            }
            check(replied && edits > 0, `moving ${move.ref} to ${move.value}: ${replied ? "a reply" : "no reply"} and ${edits} edits after it`)
        }
        if (run.controls !== undefined) {out.push(`- Controls at the end: ${run.controls.map(control => `${control.label} ${control.value}${control.direction !== undefined ? ` [${control.direction}]` : ""}`).join(", ") || "none"}`)}
    }
    // The producer's requests as cards (2026-12-06): each message typed has its card, each card its replies.
    if (run.directions !== undefined) {
        out.push(`- Cards: ${run.directions.map(card => `"${card.title}" (${card.state}; ${card.lines} lines, ${card.controls} controls, ${card.activity} activity rows)`).join(", ") || "none"}`)
        const typed = run.messages.filter(message => message.control !== true && message.set === undefined && message.transport !== true && !message.text.startsWith("("))
        const carded = typed.filter(message => run.directions!.some(card => card.text === `From your request: "${message.text}"`))
        check(carded.length === typed.length, `each message has its card: ${carded.length} of ${typed.length}`)
        check(run.directions.every(card => card.lines > 0), `each card holds the team's reply: ${run.directions.filter(card => card.lines > 0).length} of ${run.directions.length}`)
    }
    // The producer's own changes (set steps): kept at the end, within a dB or a few percent of where they put them.
    for (const {set} of run.messages) {
        if (set === undefined) {continue}
        const [track, , param] = set.ref.split(".")
        // The tempo, and a track deleted (1 while it's still gone), are the producer's too.
        const value = set.ref === "tempo" ? after.timeline.bpm
            : /^t\d+\.deleted$/.test(set.ref) ? Number(!after.tracks.some(candidate => candidate.ref === track))
            : track === "master" ? after.master.volume : (after.tracks.find(candidate => candidate.ref === track)?.mix as Record<string, number | boolean> | undefined)?.[param]
        const now = typeof value === "boolean" ? Number(value) : value   // a mute is a switch: true is 1
        const agentAfter = requests.filter(entry => entry.plan.ref === set.ref && entry.t > (log.find(other => other.type === "change" && other.actor === "user"
            && other.changes.some((change: { ref: string }) => change.ref === set.ref))?.t ?? Infinity))
        check(typeof now === "number" && Math.abs(now - set.value) <= Math.max(1, Math.abs(set.value) * 0.05),
            `the producer's ${set.ref} at ${set.value}: ${typeof now === "number" ? `${Math.round(now * 10) / 10} at the end` : "not found"}; ${agentAfter.length} agent edits on it after`)
    }
    // Cancels (the board): every step taken back was cancelled, none landed after.
    const cancels = log.filter(entry => entry.type === "board" && entry.event === "cancel")
    if (cancels.length > 0) {
        const steps = cancels.flatMap(entry => entry.steps as string[])
        const requestOf = new Map(log.filter(entry => entry.type === "board" && entry.event === "linked").map(entry => [entry.step, entry.request]))
        const landed = steps.filter(step => final.get(requestOf.get(step))?.state === "applied")
        if (steps.length > 0) {check(landed.length === 0, `cancelled ${steps.length} waiting steps${landed.length > 0 ? `, but ${landed.length} landed anyway` : ", none landed"}`)}
        // Cancelled jobs (pieces still being planned): nothing staged by them after the cancel.
        const jobs = cancels.flatMap(entry => (entry.jobs as string[] | undefined ?? []).map(job => ({job, t: entry.t as number})))
        if (jobs.length > 0) {
            const after = jobs.filter(({job, t}) => log.some(entry => entry.type === "board" && entry.event === "staged" && entry.job === job && entry.t > t))
            check(after.length === 0, `cancelled ${jobs.length} piece${jobs.length === 1 ? "" : "s"} still being planned (${jobs.map(({job}) => job).join(", ")})${after.length > 0 ? `, but ${after.length} staged after` : ", nothing staged after"}`)
        }
    }
    const long = run.messages.flatMap(message => message.replies).filter(line => sentences(line.text) > MaxReplySentences)
    check(long.length === 0, `${long.length} replies longer than ${MaxReplySentences} sentences`)
    // The Team Lead's word for nothing new, said as a reply (2026-12-05, session d4535772: "silent" in the chat).
    const silentReplies = run.messages.flatMap(message => message.replies).filter(line => isSilent(line.text))
    check(silentReplies.length === 0, `${silentReplies.length} replies that only say "silent"`)
}

// Recording (2026-11-24, a non-looping jam): what the agents did while openDAW recorded. Their value changes (set,
// ramp) are written into automation lanes by the page (past the recorder), so playing the take back replays them;
// scripts and effects added change the project in place (notes, tempo, devices), so the take replays only their final state.
const takes: Array<{ start: number, stop: number }> = []
;(run.recording ?? []).forEach((mark: { start?: number, stop?: number }) => {
    if (mark.start !== undefined) {takes.push({start: mark.start, stop: Infinity})}
    if (mark.stop !== undefined && takes.length > 0) {takes[takes.length - 1].stop = mark.stop}
})
if (takes.length > 0 && run.before !== undefined && run.after !== undefined) {
    const recording = (t: number) => takes.some(({start, stop}) => t >= start && t <= stop)
    const during = requests.filter(entry => entry.from !== "user" && final.get(entry.id)?.state === "applied" && recording(landedAt.get(entry.id) ?? 0))
    const count = (ops: string[]) => during.filter(entry => ops.includes(entry.plan.op)).length
    const lanes = (snapshot: Snapshot) => new Map(snapshot.tracks.map(track => [track.ref, track.lanes]))
    const lanesBefore = lanes(run.before)
    const added = run.after.tracks.flatMap(track => track.lanes.filter(lane => !(lanesBefore.get(track.ref) ?? []).includes(lane))
        .map(lane => `${track.name} ${lane.split(".").pop()}`))
    out.push("", "## Recording", "",
        `- Value changes play back from the take where they landed (automation); scripts and effects only as they end up.`,
        `- ${takes.length} take${takes.length === 1 ? "" : "s"}, ${Math.round(takes.reduce((sum, {start, stop}) => sum + (Math.min(stop, Date.now()) - start), 0) / 1000)} s recorded`,
        `- Agent edits landed while recording: ${during.length}; values (set, ramp: written as automation, page/Adapter.ts #automate) ${count(["set", "ramp"])}, ` +
        `in place (scripts, effects added or removed) ${count(["script", "add_effect", "remove_effect"])}`,
        `- Automation lanes made: ${added.length === 0 ? "none" : added.join(", ")}`)
}

// Ownership (ledger.ts): what each direction's landed edits changed, each dial's directions, and what more than one
// direction changed (the overlaps a dial's move back can't simply restore).
const activities = log.filter(entry => entry.type === "activity" && entry.touched !== undefined) as unknown as Activity[]
if (activities.length > 0) {
    const texts = new Map(log.filter(entry => entry.type === "board" && entry.event === "direction").map(entry => [entry.id as string, entry.text as string]))
    const directions = [...new Set(activities.map(entry => entry.direction))]
    const owners = new Map<string, string[]>()
    out.push("", "## Ownership", "")
    directions.forEach(direction => {
        const owned = [...ownedBy(activities.filter(entry => entry.direction === direction))].sort()
        owned.forEach(key => owners.set(key, [...owners.get(key) ?? [], direction]))
        out.push(`- "${(texts.get(direction) ?? direction).slice(0, 70)}": ${owned.join(", ")}`)
    })
    const dials = new Map<string, string[]>()
    log.filter(entry => entry.type === "activity" && typeof entry.dial === "string")
        .forEach(entry => dials.set(entry.dial as string, [...dials.get(entry.dial as string) ?? [], entry.direction as string]))
    dials.forEach((owned, dial) => out.push(`- dial ${dial}: ${owned.map(direction => `"${(texts.get(direction) ?? direction).slice(0, 40)}"`).join(", ")}`))
    const shared = [...owners].filter(([, by]) => by.length > 1)
    out.push(`- changed by more than one direction: ${shared.length === 0 ? "nothing" : shared.map(([key, by]) => `${key} (${by.length})`).join(", ")}`)
}

const report = out.join("\n") + "\n"
writeFileSync(join(runDir, "report.md"), report)
console.log(report)
