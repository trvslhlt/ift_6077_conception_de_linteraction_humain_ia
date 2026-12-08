import type {Control, Genre, Snapshot, SoundRole, Track} from "../../shared/protocol.ts"
import type {Catalog} from "./catalog.ts"
import {guessRoles, type Library, soundName} from "./library.ts"
import type {Samples, Sound} from "./samples.ts"
import {type OwnSound, ownSoundId} from "./knowledge.ts"
import {roleOf} from "./mixProfiles.ts"
import {genresIn, guessWords} from "./soundStyles.ts"

// Whether each part's sound is for a style (2026-11-26, the producer: a lofi session kept a 303 acid bass to the end,
// "warmed" by a filter; a style change must look at every part's sound, not only its notes). What a part's sound is
// good for: the producer's library entry for the sound it's named after, else words in its name ("Rhodes", "acid"),
// with its device's genres from the catalog unless the device plays any sound (soundfonts, samplers).

export type SoundFit = { ref: string, name: string, role: string, sound: string, for: Genre[], confirmed: boolean }

const AnySound = new Set(["Soundfont", "Nano", "Playfield", "Tape", "InstrumentComposite", "Apparat", "MIDIOutput", "WclapInstrument"])

export const soundOf = (track: Track, catalog: Catalog, library: Library | null): SoundFit | null => {
    if (track.kind === "bus" || track.device === null || track.instrument === null) {return null}
    const role = roleOf(track)
    const device = track.device.name, key = track.instrument
    const sound = `${key}${device !== "" && device !== key ? ` "${device}"` : ""}`
    const base = {ref: track.ref, name: track.name, role, sound}
    const entry = library?.named([track.name, device]) ?? null
    if (entry !== null && library !== null) {
        const {styles, confirmed} = library.styles(entry)
        return {...base, sound: entry.id, for: styles, confirmed}
    }
    const names = `${track.name} ${device}`
    if (AnySound.has(key)) {
        const words = guessWords(names)
        return words === null ? null : {...base, for: words.styles, confirmed: false}
    }
    const genres = catalog.summary(key)?.genres ?? []
    const words = guessWords(names, false)
    const styles = [...new Set([...genresIn(genres.join(", ")), ...(words?.styles ?? [])])]
    return styles.length === 0 ? null : {...base, for: styles, confirmed: false}
}

// The pitched parts playing (not muted, not drums) whose sound isn't for the style, as lines for the Team Lead.
export const soundsAgainst = (style: Genre, snapshot: Snapshot, catalog: Catalog, library: Library | null): string[] =>
    snapshot.tracks.filter(track => !track.mix.mute).flatMap(track => {
        const fit = soundOf(track, catalog, library)
        if (fit === null || fit.role === "drums" || fit.role === "perc" || fit.for.includes(style)) {return []}
        return [`${fit.ref} ${fit.name} (${fit.role}): ${fit.sound} is for ${fit.for.join(", ")}${fit.confirmed ? " (the producer says)" : ""}, not ${style}`]
    })

// A part's role as a library role (mixProfiles' chords are keys).
const LibraryRoles: Record<string, SoundRole> = {lead: "lead", chords: "keys", pad: "pad", bass: "bass", drums: "drums", perc: "percussion"}

// A choice of sounds for a part, made by code (2026-12-07, the producer: the project's first read should offer instrument
// alternatives, something to play with while the first style change is built; a new part its instrument's): the sound it
// plays now first, then others good for its role and its sound's (Library.alternatives). Only for a part on the Soundfont
// device playing a library preset, so every pick switches in place at the next beat. Null when there's nothing to offer.
// own: the part's own preset when it isn't one in the library (read from the page), its first option.
export const soundChoice = (track: Track, samples: Samples | null, library: Library | null, ref: string, style: Genre | null = null,
                            own: OwnSound | null = null): Omit<Control, "owner"> | null => {
    if (samples === null || library === null || track.device?.key !== "Soundfont" || track.device.sound === undefined) {return null}
    const current = samples.sound(track.device.sound)
    if ((current === null && own === null) || (current !== null && current.source !== "soundfont")) {return null}
    const kept = current === null ? [] : library.entry(current.id)?.roles ?? []
    const role = LibraryRoles[roleOf(track)]
    const roles = [...new Set([...(kept.length > 0 ? kept : current !== null ? guessRoles(current) : []), ...(role === undefined ? [] : [role])])]
        .filter(each => each !== "other" || role === undefined)
    const others = library.alternatives(current, roles, 3, style, true)
    if (others.length === 0) {return null}
    const first = current !== null ? {name: soundName(current), id: current.id} : {name: /^instrument$/i.test(own!.name) ? own!.file : own!.name, id: ownSoundId(own!)}
    const sounds = [first, ...others.map(sound => ({name: soundName(sound), id: sound.id}))]
    return {ref, kind: "intent", widget: "choice", label: `Sound: ${track.name}`.slice(0, 30), low: "", high: "", value: 0,
        options: sounds.map(sound => sound.name.slice(0, 24)), sounds: {track: track.name, ids: sounds.map(sound => sound.id)},
        meaning: `The sound the ${track.name} plays on: a pick switches it at the next beat, its notes kept. Sounds: ${sounds.map(sound => `${sound.name} = ${sound.id}`).join("; ")}.`}
}

// A choice of sounds for a part just made on a library sound (make_instrument; 2026-12-07, the producer: "add a jazz bass
// line" should offer the bass's instrument choices): the sound it's on first, then others for its roles and the style.
export const newPartChoice = (name: string, sound: Sound, library: Library, ref: string, style: Genre | null = null,
                              given?: ReadonlyArray<Sound>): Omit<Control, "owner"> | null => {
    const kept = library.entry(sound.id)?.roles ?? []
    const others = given !== undefined && given.length > 0 ? [...given] : library.alternatives(sound, kept.length > 0 ? kept : guessRoles(sound), 3, style, sound.source === "soundfont")
    if (others.length === 0) {return null}
    const sounds = [sound, ...others]
    return {ref, kind: "intent", widget: "choice", label: `Sound: ${name}`.slice(0, 30), low: "", high: "", value: 0,
        options: sounds.map(each => soundName(each).slice(0, 24)), sounds: {track: name, ids: sounds.map(each => each.id)},
        meaning: `The sound the ${name} plays on: a pick switches it at the next beat, its notes kept. Sounds: ${sounds.map(each => `${soundName(each)} = ${each.id}`).join("; ")}.`}
}
