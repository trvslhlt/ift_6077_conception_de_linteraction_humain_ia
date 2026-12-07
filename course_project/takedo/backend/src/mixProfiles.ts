import type {Device, Snapshot, Track} from "../../shared/protocol.ts"
import {isBassLine, isDrums} from "./analysis.ts"
import {type Return, Returns, type Step} from "./members.ts"

import type {Catalog} from "./catalog.ts"

// A style's space and effects (2026-11-25, the producer: effects, sends and panning do a lot of the work of making
// something sound like a style; 2026-12-04: effects are very important style signifiers, an echo in dub, the EQ in
// dance music, the reverb in shoegaze). Both live in the style's template (knowledge/style/<style>.json: space,
// effects), one record per style, and are applied by code once a direction's parts are in (coordinator.ts, styleMix),
// every change gliding.
// space: each part's place by its role (pan, how much it sends into the shared reverb and delay) and those returns' character.
// effects: each role's own chain (an EQ on the strip it has, a compressor, an echo, a chorus, a pump) and the master's.

export type Role = "drums" | "perc" | "bass" | "chords" | "pad" | "lead" | "other"
type Place = { pan: number, reverb: number, delay: number }  // pan -1..1, sends in dB (-60: none)
type ReturnSettings = Array<{ param: string, value: number }>
// level_db: the return's own level (2026-12-04, the producer's lofi reverb at -11 dB); none: where it is (0 dB new).
export type Space = { summary: string, reverb: { decay: number, damping: number, preDelay: number, level_db?: number },
    delay: { time: string, feedback: number, filter: number, level_db?: number }, roles: Record<Role, Place> }
// One device on a part's chain or the master's: openDAW's device key, what it does for the style, and its settings by
// parameter path, in the parameter's units, a stepped one by its label ("3/16", "1/4"). A device the part has already
// (its strip's Revamp or Compressor) is set, gliding; else it's added.
export type StyleEffect = { device: string, says: string, settings: Record<string, number | string> }
export type StyleEffects = Partial<Record<Role | "master", StyleEffect[]>>

const None = -60

// A part's own reverb is its send to the style's shared Reverb bus, not a reverb of its own (2026-12-07, the producer:
// "cut down the number of separate reverb effects"; scenario bach-styles: the ambient style ran six Dattorro reverbs,
// five of them parts' own, and the engine ran out of time). A style's chain doesn't add one to a part, one an earlier
// style left is faded out and switched off, and the part sends to the bus as loud as that reverb was wet (less the
// return's own level). The master's reverb, one for the whole mix, stays.
export const isReverb = (device: string): boolean => /Reverb$/.test(device)
// A part's own echo likewise goes to the shared Delay bus (2026-12-07, scenario bach-styles: the ambient style's parts each
// ran a Delay echo, a Delay chorus and a send to the Delay bus). An echo is a Delay on a musical time at full dry; a
// chorus (a time in ms, the musical one Off) stays the part's own, and so does an echo with its dry turned down (the
// producer's reggae organ and lead: mostly echo, tuned by hand).
const DryFull = -1
export const isEcho = (effect: StyleEffect): boolean => effect.device === "Delay"
    && (typeof effect.settings.delayMusical === "string" ? effect.settings.delayMusical !== "Off" : (effect.settings.delayMusical ?? 0) > 0)
    && (typeof effect.settings.dry === "number" ? effect.settings.dry : 0) >= DryFull
const paramOf = (device: Device, name: string): number | undefined => device.params?.find(param => param.ref === `${device.ref}.${name}`)?.value
export const isEchoDevice = (device: Device): boolean => device.key === "Delay"
    && (paramOf(device, "delayMusical") ?? 0) > 0 && (paramOf(device, "dry") ?? 0) >= DryFull
const OwnWet = -12      // a reverb's or echo's wet when its settings don't say
// A part's own reverb (or echo) as a send level to its bus: as loud as its wet, less the return's own level; null if it has none.
const ownSend = (wanted: (effect: StyleEffect) => boolean, there: (device: Device) => boolean, level: (profile: Space) => number | undefined) =>
    (effects: StyleEffects, profile: Space, roleBy: (track: Track) => Role = roleOf,
     chainOf: (track: Track) => ReadonlyArray<StyleEffect> = () => []) => (track: Track): number | null => {
        const wets = [...[...effects[roleBy(track)] ?? [], ...chainOf(track)].filter(wanted)
            .map(effect => typeof effect.settings.wet === "number" ? effect.settings.wet : OwnWet),
            ...track.effects.filter(effect => effect.enabled && there(effect)).map(effect => paramOf(effect, "wet") ?? OwnWet)]
        return wets.length === 0 ? null : Math.min(0, Math.max(...wets) - (level(profile) ?? 0))
    }
export const ownReverb = ownSend(effect => isReverb(effect.device), device => isReverb(device.key), profile => profile.reverb.level_db)
export const ownEcho = ownSend(isEcho, isEchoDevice, profile => profile.delay.level_db)
// openDAW's Delay times (DelayDeviceBoxAdapter.Fractions), by label: an index is what the parameter takes.
export const DelayTimes = ["Off", "1/128", "1/96", "1/64", "1/48", "1/32", "1/24", "3/64", "1/16", "1/12", "3/32", "1/8", "1/6",
    "3/16", "1/4", "5/16", "1/3", "3/8", "7/16", "1/2", "1/1"]
const returnSettings = (space: Space): Record<"Reverb" | "Delay", ReturnSettings> => ({
    Reverb: [{param: "decay", value: space.reverb.decay}, {param: "damping", value: space.reverb.damping}, {param: "preDelay", value: space.reverb.preDelay}],
    Delay: [{param: "delayMusical", value: Math.max(0, DelayTimes.indexOf(space.delay.time))}, {param: "feedback", value: space.delay.feedback},
        {param: "filter", value: space.delay.filter}]
})

// A track's role from what it plays, then its name: a kit is drums (a sparse one of shakers or congas is perc), notes
// in the bass register a bass, several at once chords (a pad if they're long), one at a time a lead.
export const roleOf = (track: Track): Role => {
    const name = track.name.toLowerCase()
    // A General MIDI kit on a soundfont has no pads to read: its name says it (restyle.ts names tracks after their sound).
    if (isDrums(track) || /\bkit\b|drum/.test(name)) {return /perc|shaker|conga|bongo|tamb|cabasa/.test(name) ? "perc" : "drums"}
    const notes = track.regions.flatMap(region => region.notes ?? [])
    if (/bass|808|sub/.test(name)) {return "bass"}
    if (/pad|string|choir|atmos/.test(name)) {return "pad"}
    if (notes.length === 0) {return /lead|melod|bell|pluck|hook/.test(name) ? "lead" : /chord|key|piano|rhodes|organ|ep\b/.test(name) ? "chords" : "other"}
    if (isBassLine(notes.map(([, pitch]) => pitch))) {return "bass"}
    const starts = new Map<string, number>()
    notes.forEach(([pos]) => starts.set(pos, (starts.get(pos) ?? 0) + 1))
    const stacked = [...starts.values()].filter(count => count >= 3).length / starts.size
    if (stacked >= 0.5) {return notes.reduce((sum, [, , sixteenths]) => sum + sixteenths, 0) / notes.length >= 8 ? "pad" : "chords"}
    return /chord|key|piano|rhodes|organ/.test(name) ? "chords" : "lead"
}

const dbText = (value: number): string => value <= None ? "none" : `${value} dB`
const panText = (pan: number): string => pan === 0 ? "centre" : `${Math.round(Math.abs(pan) * 100)}% ${pan < 0 ? "left" : "right"}`

// The steps a profile takes on the project as it is: each part playing (not muted, not a return) to its place, its pan
// and sends gliding over Glide beats; a return already there moves to the profile's character, one not yet there is made
// with it. Two parts of one role are spread to either side of its place.
export const Glide = 8
// roleBy: a part's role as the style knows it (restyle.ts, templateRoles: the parts it made), else read from the part.
// reverbOf, echoOf: a part's own reverb and echo as send levels (ownReverb, ownEcho), louder than its role's sends if they are.
export const styleSteps = (style: string, profile: Space, snapshot: Snapshot, roleBy: (track: Track) => Role = roleOf,
                           reverbOf: (track: Track) => number | null = () => null,
                           echoOf: (track: Track) => number | null = () => null): { steps: Step[], says: string } => {
    const returned = returnSettings(profile)
    const parts = snapshot.tracks.filter(track => track.kind !== "bus" && !track.mix.mute)
    const roles = new Map(parts.map(track => [track.ref, roleBy(track)]))
    const seen = new Map<Role, number>()
    const settingsOf = (bus: Return): ReturnSettings => returned[bus]
    const returns = new Map((Object.keys(Returns) as Return[]).map(bus => [bus, snapshot.tracks.find(track => track.kind === "bus" && track.name === bus)]))
    const steps: Step[] = []
    const when = {at: "next" as const, unit: "bar" as const}
    const levelOf = (bus: Return): number | undefined => bus === "Reverb" ? profile.reverb.level_db : profile.delay.level_db
    const leveling = (bus: Return, track: Track): Step[] => {
        const level = levelOf(bus)
        return level === undefined || Math.abs(track.mix.volume - level) < 0.5 ? []
            : [{plan: {op: "ramp", ref: `${track.ref}.mix.volume`, to: level, beats: Glide}, when, says: `the ${bus.toLowerCase()} return to ${dbText(level)}`}]
    }
    const leveled = new Set<Return>()   // a new return's level set once, by the first send that makes it
    for (const track of parts) {
        const role = roles.get(track.ref)!, base = profile.roles[role]
        const nth = seen.get(role) ?? 0
        seen.set(role, nth + 1)
        const twin = parts.filter(other => roles.get(other.ref) === role).length > 1
        const pan = Math.max(-1, Math.min(1, twin ? (nth % 2 === 0 ? -1 : 1) * Math.max(Math.abs(base.pan), 0.25) : base.pan))
        if (Math.abs(track.mix.pan - pan) > 0.02) {
            steps.push({plan: {op: "ramp", ref: `${track.ref}.mix.pan`, to: pan, beats: Glide}, when, says: `${track.name} (${role}) panned ${panText(pan)}`})
        }
        const reverb = Math.max(base.reverb, reverbOf(track) ?? None), delay = Math.max(base.delay, echoOf(track) ?? None)
        for (const [bus, level] of [["Reverb", reverb], ["Delay", delay]] as Array<[Return, number]>) {
            const sending = track.sends?.find(send => send.bus === bus)
            if (sending === undefined && level <= None) {continue}
            if (sending !== undefined && Math.abs(sending.gain - level) < 1) {continue}
            const ramp = (ref: string): Step => ({plan: {op: "ramp", ref, to: level, beats: Glide}, when: {at: "next", unit: "beat"},
                says: `${track.name}'s ${bus.toLowerCase()} send to ${dbText(level)}`})
            if (sending !== undefined) {
                steps.push({...ramp(`${track.ref}.send.${bus}.gain`), when})
                continue
            }
            const settings = [...Returns[bus].settings.filter(setting => !settingsOf(bus).some(own => own.param === setting.param)), ...settingsOf(bus)]
            steps.push({plan: {op: "send", track: track.ref, bus, effect: {factory: Returns[bus].factory, settings}}, when,
                says: `${track.name} into the ${bus.toLowerCase()}`, then: (added, now) => {
                    const gain = added.params?.find(param => param.ref === `${added.ref}.gain`)
                    const made = returns.get(bus) === undefined && !leveled.has(bus) ? now.tracks.find(one => one.kind === "bus" && one.name === bus) : undefined
                    if (made !== undefined) {leveled.add(bus)}
                    return [...(gain === undefined ? [] : [ramp(gain.ref)]), ...(made === undefined ? [] : leveling(bus, made))]
                }})
        }
    }
    // A return made by an earlier style takes this one's character, gliding (a stepped time switches at once).
    for (const [bus, track] of returns) {
        if (track !== undefined) {steps.push(...leveling(bus, track))}
        const effect = track?.effects[0]
        if (effect === undefined) {continue}
        for (const setting of settingsOf(bus)) {
            const param = effect.params?.find(param => param.ref === `${effect.ref}.${setting.param}`)
            if (param === undefined || Math.abs(param.value - setting.value) < 1e-3) {continue}
            steps.push({plan: {op: "ramp", ref: param.ref, to: setting.value, beats: param.stepped ? 0 : Glide}, when,
                says: `the ${bus.toLowerCase()}'s ${param.name.toLowerCase()} to ${setting.value}`})
        }
    }
    return {steps, says: `The ${style} mix: ${profile.summary}.`}
}

const MasterGrit = ["Waveshaper", "Crusher"]

// The steps a style's effects take on the project as it is: each part playing gets its role's chain, the master its
// own. A device of that kind already on the part (the strip's Revamp and Compressor, strips.ts, or one an earlier style
// put there) has its settings glide there over Glide beats, a stepped one switching at the bar; a missing one is added
// with them (the page fades it in through its wet or mix). own: the parts whose template gives their own tone (a high-
// and low-pass): their EQ's cuts stay theirs, only its bands follow the role.
// chainOf: a track's own chain after its role's (a template part's character, restyle.ts templateChains).
export const effectSteps = (style: string, effects: StyleEffects, snapshot: Snapshot, catalog: Catalog,
                            own: ReadonlySet<string> = new Set(), roleBy: (track: Track) => Role = roleOf,
                            chainOf: (track: Track) => ReadonlyArray<StyleEffect> = () => []): Step[] => {
    const when = {at: "next" as const, unit: "bar" as const}
    const steps: Step[] = []
    const chain = (ref: string, name: string, audio: ReadonlyArray<Device>, wanted: ReadonlyArray<StyleEffect>, cutsOwn: boolean,
                   midi: ReadonlyArray<Device> = []) => {
        // Each device there set by one effect of the chain: a second of its kind (the role's echo, then the sound's
        // chorus, both Delays) is added, not the first one's settings moved.
        const claimed = new Set<Device>()
        if (ref !== "master") {
            audio.filter(effect => effect.enabled && effect.ref !== undefined && (isReverb(effect.key) || isEchoDevice(effect))).forEach(effect => {
                claimed.add(effect)
                steps.push({plan: {op: "remove_effect", ref: effect.ref!}, when,
                    says: `${name}'s own ${effect.name} out: it sends to the shared ${isReverb(effect.key) ? "reverb" : "delay"} (${style})`})
            })
        }
        for (const effect of wanted) {
            if (ref !== "master" && (isReverb(effect.device) || isEcho(effect))) {continue}
            const device = catalog.device(effect.device)
            if (device === null) {continue}
            // A MIDI effect (an Arpeggio: 2026-12-04, the producer's lofi keys) goes on the part's notes, before its
            // instrument; the master has none.
            const isMidi = device.kind === "midi effect"
            if (isMidi && ref === "master") {continue}
            const devices = isMidi ? midi : audio
            const settings = Object.entries(effect.settings).flatMap(([path, value]) => {
                if (cutsOwn && /^(highPass|lowPass)\//.test(path)) {return []}
                const parameter = device.parameters.find(candidate => candidate.path === path)
                if (parameter === undefined) {return []}
                // A named value the device doesn't have is left out; a negative number (a cut, a wet level) is kept.
                const number = typeof value === "number" ? value : (parameter.values ?? []).indexOf(value)
                return typeof value === "string" && number < 0 ? [] : [{param: path, value: number, stepped: parameter.stepped}]
            })
            const there = devices.find(candidate => candidate.key === effect.device && !claimed.has(candidate))
            if (there !== undefined) {claimed.add(there)}
            const says = `${name}: ${effect.says} (${device.name}, ${style})`
            if (there === undefined && isMidi) {
                steps.push({plan: {op: "script", description: says,
                    code: `const box = api.insertEffect(ref(${JSON.stringify(ref)}).box.midiEffects, lib.core.EffectFactories.MidiNamed[${JSON.stringify(device.factory)}])\n` +
                        settings.map(({param, value}) => `box[${JSON.stringify(param)}].setValue(${value})`).join("\n")}, when, says})
                continue
            }
            if (there === undefined) {
                steps.push({plan: {op: "add_effect", track: ref, device: effect.device, factory: device.factory,
                    settings: settings.map(({param, value}) => ({param, value}))}, when, says})
                continue
            }
            for (const setting of settings) {
                const param = there.params?.find(candidate => candidate.ref === `${there.ref}.${setting.param}`)
                if (param === undefined || Math.abs(param.value - setting.value) < 1e-3) {continue}
                steps.push({plan: setting.stepped ? {op: "set", ref: param.ref, to: setting.value} : {op: "ramp", ref: param.ref, to: setting.value, beats: Glide},
                    when, says: `${says}: ${param.name.toLowerCase()} to ${param.stepped ? (device.parameters.find(p => p.path === setting.param)?.values?.[setting.value] ?? setting.value) : setting.value}`})
            }
        }
        // The master's grit is the style's: a drive or crusher an earlier style left there, and this one doesn't have,
        // goes (2026-12-07, session 9f8aecd3: lofi's tape drive, a Waveshaper at 14 dB, stayed on the master through
        // DnB, and the producer heard distortion they hadn't asked for).
        if (ref === "master") {
            audio.filter(effect => effect.enabled && effect.ref !== undefined && MasterGrit.includes(effect.key) && !claimed.has(effect)).forEach(effect => {
                steps.push({plan: {op: "remove_effect", ref: effect.ref!}, when, says: `the master's ${effect.name} out: ${style} has none`})
            })
        }
    }
    for (const track of snapshot.tracks.filter(track => track.kind !== "bus" && !track.mix.mute)) {
        chain(track.ref, track.name, track.effects, [...effects[roleBy(track)] ?? [], ...chainOf(track)], own.has(track.name), track.midiEffects)
    }
    chain("master", "the master", snapshot.master.effects, effects.master ?? [], false)
    return steps
}

// The style's space and effects in a line each, for the Team Lead and workers (templateText).
export const effectsText = (effects: StyleEffects): string =>
    (Object.entries(effects) as Array<[string, StyleEffect[]]>).filter(([, chain]) => chain.length > 0)
        .map(([role, chain]) => `${role}: ${chain.map(effect => `${effect.says} (${effect.device})`).join(", ")}`).join("; ")
