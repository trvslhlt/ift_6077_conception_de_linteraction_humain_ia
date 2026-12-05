import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import type {Device, Note, Snapshot, Track} from "../../shared/protocol.ts"
import {loadTemplates, type Template, templateRoles} from "./restyle.ts"

// A style's examples (2026-12-04, the producer: "we could even make the sample style project available to the agents.
// they could query them if need be"): songs the producer made in a style and kept, part by part, for workers to read
// when the template doesn't say enough (how a lead is phrased, how a sound is set, what sits under what). The template
// stays the default the team plays at once (restyle.ts); an example is a reference to do something similar from, never
// a part to copy back. Kept from a session's producer version (POST /review, `make template-review`) by
// `make style-example [SESSION=…]`, into knowledge/style/examples/<style>.json, newest first.
// Run from backend/: node src/styleExamples.ts <sessions dir> <knowledge dir> [session folder]

export type ExampleDevice = { device: string, settings: Record<string, string> }
export type ExamplePart = {
    role: string, name: string, instrument: string, sound: string, level_db: number, pan: number, muted: boolean,
    sends: Record<string, number>, midi_effects: ExampleDevice[], effects: ExampleDevice[],
    notes: { from: string, to: string, loop_bars: number | null, notes: Note[] } | null
}
export type Example = {
    style: string, kept: string, session: string, bpm: number, parts: ExamplePart[],
    returns: Array<{ name: string, level_db: number, effects: ExampleDevice[] }>,
    master: { level_db: number, effects: ExampleDevice[] }, said: string[]
}

const MaxNotes = 96
const MaxKept = 3
const round = (value: number) => Math.round(value * 10) / 10

// A device's settings as the page shows them, its switched-off bands (an EQ's) left out.
const deviceOf = (device: Device): ExampleDevice => {
    const params = device.params ?? []
    const band = (ref: string) => ref.split(".").pop()!.split("/")[0]
    const off = new Set(params.filter(param => /\/enabled$/.test(param.ref) && param.value === 0).map(param => band(param.ref)))
    return {device: `${device.name}${device.enabled ? "" : " (off)"}`, settings: Object.fromEntries(params
        .filter(param => !off.has(band(param.ref)) && !/\/enabled$/.test(param.ref))
        .map(param => [param.ref.split(".").slice(2).join("."), param.display]))}
}

const partOf = (track: Track, role: string): ExamplePart => {
    const region = track.regions.find(candidate => !candidate.muted && (candidate.notes ?? []).length > 0) ?? null
    return {role, name: track.name, instrument: track.instrument ?? "", sound: track.device?.sound ?? track.device?.name ?? "", level_db: round(track.mix.volume),
        pan: round(track.mix.pan), muted: track.mix.mute, sends: Object.fromEntries((track.sends ?? []).map(send => [send.bus, round(send.gain)])),
        midi_effects: track.midiEffects.map(deviceOf), effects: track.effects.map(deviceOf),
        notes: region === null ? null : {from: region.from, to: region.to, loop_bars: region.loop, notes: (region.notes ?? []).slice(0, MaxNotes)}}
}

export const exampleOf = (snapshot: Snapshot, template: Template, kept: string, session: string, said: string[]): Example => {
    // A part carrying a MIDI effect the template gives one role (the lofi chords' Arpeggio) is that role: its held
    // notes alone read as a pad.
    const byMidi = new Map((Object.entries(template.effects) as Array<[string, Template["effects"]["master"]]>)
        .flatMap(([role, chain]) => (chain ?? []).map(effect => [effect.device, role] as const)))
    const read = templateRoles(template)
    const role = (track: Track) => track.midiEffects.map(effect => byMidi.get(effect.key)).find(found => found !== undefined && found !== "master") ?? read(track)
    return {style: template.style, kept, session, bpm: snapshot.timeline.bpm,
        parts: snapshot.tracks.filter(track => track.kind !== "bus").map(track => partOf(track, role(track))),
        returns: snapshot.tracks.filter(track => track.kind === "bus").map(track => ({name: track.name, level_db: round(track.mix.volume), effects: track.effects.map(deviceOf)})),
        master: {level_db: round(snapshot.master.volume), effects: snapshot.master.effects.map(deviceOf)}, said}
}

const fileOf = (knowledgeDir: string, style: string) => join(knowledgeDir, "style", "examples", `${style}.json`)

export const loadExamples = (knowledgeDir: string, style: string): Example[] => {
    const file = fileOf(knowledgeDir, style)
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Example[] : []
}

// Kept newest first; the same session's again replaces it.
export const keepExample = (knowledgeDir: string, example: Example): string => {
    const file = fileOf(knowledgeDir, example.style)
    mkdirSync(join(knowledgeDir, "style", "examples"), {recursive: true})
    const kept = [example, ...loadExamples(knowledgeDir, example.style).filter(other => other.session !== example.session)].slice(0, MaxKept)
    writeFileSync(file, `${JSON.stringify(kept, null, 1)}\n`)
    return file
}

// What a worker reads: one role's parts (or the whole song's outline), from each example.
export const exampleText = (examples: ReadonlyArray<Example>, role: string): string => {
    if (examples.length === 0) {return "No example of that style yet."}
    return examples.map(example => {
        const head = `${example.style}, the producer's song kept ${example.kept.slice(0, 10)} (${example.bpm} BPM)`
        if (role === "" || role === "all") {
            const outline = example.parts.map(part => `${part.role}: ${part.name} (${part.sound || part.instrument}, ${part.level_db} dB${part.midi_effects.length > 0 ? `, ${part.midi_effects.map(effect => effect.device).join(", ")}` : ""}${part.effects.length > 0 ? `; ${part.effects.map(effect => effect.device).join(", ")}` : ""})`)
            return JSON.stringify({example: head, parts: outline, returns: example.returns, master: example.master, said: example.said}, null, 1)
        }
        const parts = example.parts.filter(part => part.role === role)
        return JSON.stringify({example: head, parts: parts.length > 0 ? parts : `no ${role} part in it (it has ${[...new Set(example.parts.map(part => part.role))].join(", ")})`,
            said: example.said}, null, 1)
    }).join("\n")
}

// ---------- the CLI: a session's producer version kept as an example ----------

type Logged = { t: number, type: string, [key: string]: unknown }
const read = (file: string): Logged[] => readFileSync(file, "utf8").split("\n").filter(line => line.trim() !== "").map(line => JSON.parse(line) as Logged)
const said = (logged: ReadonlyArray<Logged>): string[] => logged.filter(line => line.type === "chat")
    .map(line => `${line.from === "user" ? "producer" : String(line.from).replace("agent:", "")}: ${String(line.text)}`)

const main = (sessions: string, knowledgeDir: string, named: string | undefined): void => {
    const folders = readdirSync(sessions).filter(name => existsSync(join(sessions, name, "log.jsonl"))).sort()
    const keeps = (name: string) => readFileSync(join(sessions, name, "log.jsonl"), "utf8").includes(`"type":"review_snapshot","by":"producer"`)
    const session = named ?? [...folders].reverse().find(keeps)
    if (session === undefined) {throw new Error(`no session in ${sessions} with the producer's version kept (make template-review first)`)}
    const logged = read(join(sessions, session, "log.jsonl"))
    const kept = logged.filter(line => line.type === "review_snapshot" && line.by === "producer").at(-1)
    if (kept === undefined) {throw new Error(`${session} has no producer's version kept`)}
    // After the page reconnected (a session with no chat), the song was made in the session before: its chat, its style.
    const before = folders[folders.indexOf(session) - 1]
    const earlier = before === undefined ? [] : read(join(sessions, before, "log.jsonl"))
    const restyled = (lines: ReadonlyArray<Logged>) => lines.filter(line => line.type === "board" && line.event === "restyle").map(line => String(line.style)).at(-1)
    const style = String(kept.style || restyled(logged) || restyled(earlier) || "")
    const template = loadTemplates(join(knowledgeDir, "style")).get(style)
    if (template === undefined) {throw new Error(`${session}: the version kept has no style with a template (${style || "none"})`)}
    const lines = said(logged).length > 0 ? said(logged) : said(earlier)
    const example = exampleOf(kept.snapshot as Snapshot, template, new Date(kept.t).toISOString(), session, lines)
    console.log(`kept ${example.parts.length} parts of the producer's ${style} song as an example: ${keepExample(knowledgeDir, example)}`)
}

if (process.argv[1]?.endsWith("styleExamples.ts")) {main(process.argv[2] ?? "../sessions", process.argv[3] ?? "../knowledge", process.argv[4])}
