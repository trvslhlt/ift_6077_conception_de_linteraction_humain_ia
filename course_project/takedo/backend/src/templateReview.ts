import {readdirSync, readFileSync, writeFileSync, existsSync} from "node:fs"
import {basename, join} from "node:path"
import type {Device, Snapshot, Track} from "../../shared/protocol.ts"
import {loadTemplates, partName, type Template, templateRoles} from "./restyle.ts"

// Tuning a style template by the producer's hand (2026-12-04, the producer: "ask the team to compose a song in those
// styles, then i make edits, then you review the edits and update the templates"). The style's landing keeps the team's
// version (a review_snapshot by "team", styling.ts); `make template-review` keeps the producer's (by "producer", POST
// /review) and runs this: what changed between the two, by the template's roles, with what the producer said meanwhile.
// It reads; the template is changed by hand after the review, a change at a time, never by copying every edit (one song's
// level isn't always the style's).
//   node src/templateReview.ts ../sessions [session folder]

type Logged = { t: number, type: string, [key: string]: unknown }
type Kept = { t: number, by: "team" | "producer", style: string, direction?: string, snapshot: Snapshot }

const Near = 0.01
const db = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`
const pan = (value: number) => Math.abs(value) < Near ? "centre" : `${Math.round(Math.abs(value) * 100)}% ${value < 0 ? "left" : "right"}`
const sound = (track: Track) => track.device === null ? "no instrument" : track.device.sound !== undefined ? track.device.sound
    : track.device.name !== "" && track.device.name !== track.device.key
    ? `${track.device.key} "${track.device.name}"` : track.device.key
const notesOf = (track: Track) => track.regions.flatMap(region => region.notes ?? [])
const effectLabel = (effect: Device) => `${effect.name}${effect.enabled ? "" : " (off)"}`

// One device's settings that moved: "decay 0.90 → 0.70".
const settingsMoved = (before: Device, after: Device): string[] => (after.params ?? []).flatMap(param => {
    const was = before.params?.find(candidate => candidate.ref.split(".").slice(2).join(".") === param.ref.split(".").slice(2).join("."))
    if (was === undefined || Math.abs(was.value - param.value) <= Near * Math.max(1, Math.abs(param.max - param.min))) {return []}
    return [`${param.name} ${was.display || was.value.toFixed(2)} → ${param.display || param.value.toFixed(2)}`]
})

// A chain's changes: devices added, removed (by kind, in order), and settings moved on the ones kept.
const chainChanges = (before: ReadonlyArray<Device>, after: ReadonlyArray<Device>): string[] => {
    const lines: string[] = []
    const left = [...before]
    for (const effect of after) {
        const at = left.findIndex(candidate => candidate.key === effect.key)
        if (at === -1) {
            const set = (effect.params ?? []).filter(param => !param.stepped || param.value !== 0).slice(0, 6)
                .map(param => `${param.name} ${param.display || param.value.toFixed(2)}`)
            lines.push(`added ${effectLabel(effect)}${set.length > 0 ? `: ${set.join(", ")}` : ""}`)
            continue
        }
        const [was] = left.splice(at, 1)
        if (was.enabled !== effect.enabled) {lines.push(`${effect.name} switched ${effect.enabled ? "on" : "off"}`)}
        const moved = settingsMoved(was, effect)
        if (moved.length > 0) {lines.push(`${effect.name}: ${moved.join("; ")}`)}
    }
    left.forEach(effect => lines.push(`removed ${effectLabel(effect)}`))
    return lines
}

const trackChanges = (before: Track, after: Track): string[] => {
    const lines: string[] = []
    if (sound(before) !== sound(after)) {lines.push(`sound ${sound(before)} → ${sound(after)}`)}
    if (before.name !== after.name) {lines.push(`renamed "${before.name}" → "${after.name}"`)}
    if (before.mix.mute !== after.mix.mute) {lines.push(after.mix.mute ? "muted" : "unmuted")}
    if (Math.abs(before.mix.volume - after.mix.volume) >= 0.5) {lines.push(`level ${db(before.mix.volume)} → ${db(after.mix.volume)}`)}
    if (Math.abs(before.mix.pan - after.mix.pan) >= Near) {lines.push(`pan ${pan(before.mix.pan)} → ${pan(after.mix.pan)}`)}
    for (const send of after.sends ?? []) {
        const was = (before.sends ?? []).find(candidate => candidate.bus === send.bus)
        if (was === undefined) {lines.push(`${send.bus} send added at ${db(send.gain)}`)}
        else if (Math.abs(was.gain - send.gain) >= 0.5) {lines.push(`${send.bus} send ${db(was.gain)} → ${db(send.gain)}`)}
    }
    lines.push(...chainChanges(before.midiEffects, after.midiEffects).map(line => `MIDI ${line}`))
    lines.push(...chainChanges(before.effects, after.effects))
    const [was, now] = [notesOf(before), notesOf(after)]
    const key = (notes: typeof was) => JSON.stringify(notes.map(([pos, pitch, length]) => [pos, pitch, length]).sort())
    if (key(was) !== key(now)) {
        const range = (notes: typeof was) => notes.length === 0 ? "none" : `${Math.min(...notes.map(([, pitch]) => pitch))}–${Math.max(...notes.map(([, pitch]) => pitch))}`
        lines.push(`notes edited: ${was.length} → ${now.length} notes, pitches ${range(was)} → ${range(now)}`)
    }
    return lines
}

// What the template says of a role, for the line beside its changes.
const templateSays = (template: Template, role: string): string => {
    const spec = (template.parts as Record<string, { sound?: string, level_db?: number, effects?: Array<{ device: string, says: string }> } | undefined>)[role]
    const fx = (template.effects as Record<string, Array<{ device: string, says: string }> | undefined>)[role] ?? []
    const space = (template.space.roles as Record<string, { pan: number, reverb: number, delay: number } | undefined>)[role]
    return [spec?.sound !== undefined ? `sound ${spec.sound}` : "", spec?.level_db !== undefined ? `level ${spec.level_db} dB` : "",
        space !== undefined ? `pan ${pan(space.pan)}, reverb ${space.reverb} dB, delay ${space.delay} dB` : "",
        fx.length > 0 ? `effects ${fx.map(effect => `${effect.device} (${effect.says})`).join(", ")}` : "",
        (spec?.effects ?? []).length > 0 ? `its sound's own ${spec!.effects!.map(effect => `${effect.device} (${effect.says})`).join(", ")}` : ""].filter(Boolean).join("; ")
}

// A track's counterpart in the other version: by its uid (the same box all its life); in versions kept before uids, by
// its name when only one track has it, else its ref when it's still the same kind of track by name or instrument (a ref is a place: a track deleted before it
// shifts it, 2026-12-04: the reverb return read as the producer's arpeggio).
const counterpart = (track: Track, others: ReadonlyArray<Track>): Track | undefined => {
    if (track.uid !== undefined && others.some(other => other.uid !== undefined)) {return others.find(other => other.uid === track.uid)}
    const named = others.filter(other => other.kind === track.kind && other.name === track.name)
    if (named.length === 1) {return named[0]}
    const there = others.find(other => other.ref === track.ref)
    return there !== undefined && there.kind === track.kind && (there.name === track.name || there.instrument === track.instrument) ? there : undefined
}

export const review = (logged: ReadonlyArray<Logged>, templates: ReadonlyMap<string, Template>): string => {
    const kept = logged.filter(line => line.type === "review_snapshot") as unknown as Kept[]
    const mine = [...kept].reverse().find(line => line.by === "producer")
    if (mine === undefined) {return "No producer's version kept in this session: run `make template-review` with the page open on the song."}
    const team = [...kept].reverse().find(line => line.by === "team" && line.t < mine.t && (mine.style === "" || line.style === mine.style))
    if (team === undefined) {return "No team's version kept before it: a style change keeps one when its space and effects have landed."}
    const style = team.style, template = templates.get(style)
    if (template === undefined) {return `No template for ${style}.`}
    const [before, after] = [team.snapshot, mine.snapshot]
    const role = templateRoles(template)
    const out: string[] = [`# ${style}: the producer's edits to the team's version`, "",
        `Team's version kept ${new Date(team.t).toISOString()}, the producer's ${new Date(mine.t).toISOString()}.`, ""]
    if (Math.abs(before.timeline.bpm - after.timeline.bpm) >= 0.5) {
        out.push(`- tempo ${before.timeline.bpm.toFixed(0)} → ${after.timeline.bpm.toFixed(0)} BPM (template ${template.tempo.join("–")})`, "")
    }
    const parts = before.tracks.filter(track => track.kind !== "bus")
    const ofRole = new Map<string, string[]>()
    for (const track of parts) {
        const now = counterpart(track, after.tracks)
        const name = role(track), made = Object.values(template.parts).some(spec => spec !== undefined && partName(spec, style) === track.name)
            || (template.layers ?? []).some(layer => layer.name === track.name)
        const lines = now === undefined ? ["deleted"] : trackChanges(track, now)
        if (lines.length === 0) {continue}
        ofRole.set(name, [...ofRole.get(name) ?? [], `- **${track.name}** (${track.ref}${made ? ", the template's" : track.mix.mute ? ", parked" : ", the song's"})`,
            ...lines.map(line => `  - ${line}`)])
    }
    // Who made each part added since: the style's own work landing late, or a member at the producer's word.
    const madeBy = new Map(logged.filter(line => line.type === "activity" && line.t > team.t && line.t <= mine.t).flatMap(line => {
        const touched = line.touched as { tracks?: Array<{ ref: string, change: string }> } | undefined
        const by = line.direction !== undefined && line.direction === team.direction ? "the style's own, landed after the team's version was kept"
            : `added by ${String(line.agent).replace("agent:", "")}${typeof line.says === "string" ? `: "${line.says.slice(0, 80)}"` : ""}`
        return (touched?.tracks ?? []).filter(track => track.change === "added").map(track => [track.ref, by] as const)
    }))
    for (const track of after.tracks.filter(track => track.kind !== "bus" && counterpart(track, before.tracks) === undefined)) {
        const name = role(track)
        ofRole.set(name, [...ofRole.get(name) ?? [], `- **${track.name}** (${track.ref}): ${madeBy.get(track.ref) ?? "added by the producer"}; ${sound(track)}, ${db(track.mix.volume)}, ${notesOf(track).length} notes` +
            `${track.effects.length > 0 ? `, effects ${track.effects.map(effectLabel).join(", ")}` : ""}`])
    }
    for (const [name, lines] of ofRole) {
        const says = templateSays(template, name)
        out.push(`## ${name}`, ...(says !== "" ? [`_The template: ${says}._`] : []), ...lines, "")
    }
    const buses = before.tracks.filter(track => track.kind === "bus").flatMap(bus => {
        const now = counterpart(bus, after.tracks)
        return now === undefined ? [`- ${bus.name} return removed`] : trackChanges(bus, now).map(line => `- ${bus.name} return: ${line}`)
    })
    if (buses.length > 0) {out.push("## returns (the space)", `_The template: ${template.space.summary}; reverb decay ${template.space.reverb.decay}, delay ${template.space.delay.time} at ${template.space.delay.feedback}._`, ...buses, "")}
    const master = chainChanges(before.master.effects, after.master.effects)
    if (Math.abs(before.master.volume - after.master.volume) >= 0.5) {master.unshift(`level ${db(before.master.volume)} → ${db(after.master.volume)}`)}
    if (master.length > 0) {out.push("## master", `_The template: ${templateSays(template, "master")}._`, ...master.map(line => `- ${line}`), "")}
    if (ofRole.size === 0 && buses.length === 0 && master.length === 0) {out.push("Nothing changed between the two versions.", "")}
    const said = logged.filter(line => line.type === "chat" && line.t > team.t && line.t <= mine.t)
        .map(line => `- ${line.from === "user" ? "**producer**" : String(line.from).replace("agent:", "")}: ${String(line.text)}`)
    if (said.length > 0) {out.push("## said meanwhile", ...said, "")}
    return out.join("\n")
}

// The newest session folder with a producer's version, or the one named.
const sessionOf = (dir: string, named?: string): string | null => {
    if (named !== undefined && named !== "") {return existsSync(join(dir, named)) ? join(dir, named) : null}
    const folders = readdirSync(dir).filter(name => /^\d{4}-\d\d-\d\dT/.test(name)).sort().reverse()
    return folders.map(name => join(dir, name)).find(folder => {
        const file = join(folder, "log.jsonl")
        return existsSync(file) && readFileSync(file, "utf8").includes(`"type":"review_snapshot","by":"producer"`)
    }) ?? null
}

if (process.argv[1] === import.meta.filename) {
    const [dir = "../sessions", named] = process.argv.slice(2)
    const folder = sessionOf(dir, named)
    if (folder === null) {
        console.log("No session with a producer's version. With the page open on the song, run `make template-review`.")
        process.exit(1)
    }
    const read = (session: string): Logged[] => readFileSync(join(session, "log.jsonl"), "utf8").split("\n").filter(line => line.trim() !== "")
        .flatMap(line => {try {return [JSON.parse(line) as Logged]} catch {return []}})
    let logged = read(folder)
    // The page reconnected since the song was made (2026-12-04, session 5ac956f3: the producer's version kept in a
    // session with no team's version): the session before is read first, its team's version and chat with it.
    if (!logged.some(line => line.type === "review_snapshot" && (line as unknown as Kept).by === "team")) {
        const folders = readdirSync(dir).filter(name => /^\d{4}-\d\d-\d\dT/.test(name)).sort()
        const before = folders[folders.indexOf(basename(folder)) - 1]
        if (before !== undefined && existsSync(join(dir, before, "log.jsonl"))) {logged = [...read(join(dir, before)), ...logged]}
    }
    const text = review(logged, loadTemplates(join(import.meta.dirname, "..", "..", "knowledge", "style")))
    const out = join(folder, "template-review.md")
    writeFileSync(out, text + "\n")
    console.log(text)
    console.log(`\n(written to ${out})`)
}
