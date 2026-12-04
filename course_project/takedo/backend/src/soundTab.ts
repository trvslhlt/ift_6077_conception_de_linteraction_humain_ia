import type {BackendToPage, DrumPiece, DrumTuning, PageToBackend, Snapshot, SoundRole, SoundTuning} from "../../shared/protocol.ts"
import type {Knowledge} from "./knowledge.ts"
import {auditionPhrase, drumAudition, padRole} from "./library.ts"
import type {Notebook} from "./notebook.ts"
import type {SessionLog} from "./sessionLog.ts"

// The Sounds tab's side of the backend (page/SoundBench.tsx, DrumBench.tsx): the producer's sound library, their verdicts
// and tuning kept, and auditions made the way agents make a track. Independent of the team.
export type SoundTabMessage = Extract<PageToBackend, { type: "library" | "library_set" | "audition" | "drum_set" | "drum_audition" }>

export class SoundTab {
    readonly #knowledge: Knowledge | null
    readonly #send: (message: BackendToPage) => void
    readonly #log: SessionLog
    readonly #snapshot: () => Promise<Snapshot | null>
    readonly #notebook: () => Notebook | null

    constructor(knowledge: Knowledge | null, send: (message: BackendToPage) => void, log: SessionLog,
                snapshot: () => Promise<Snapshot | null>, notebook: () => Notebook | null) {
        this.#knowledge = knowledge
        this.#send = send
        this.#log = log
        this.#snapshot = snapshot
        this.#notebook = notebook
    }

    receive(message: SoundTabMessage): void {
        switch (message.type) {
            case "library":
                return this.#sendLibrary()
            case "audition":
                void this.#audition(message.id, message.role, message.tuning)
                    .catch(error => this.#send({type: "audition", id: message.id, error: String(error)}))
                return
            case "drum_audition":
                void this.#drumAudition(message.id, message.piece, message.tuning, message.alone)
                    .catch(error => this.#send({type: "audition", id: message.id, error: String(error)}))
                return
            case "drum_set": {
                const problem = this.#knowledge?.library?.setDrum(message.id, message.entry) ?? "no sound library (no samples)"
                if (problem !== null) {return this.#send({type: "error", detail: `The sound library: ${problem}`})}
                this.#log.write("library", {drum: message.id, entry: message.entry})
                return this.#sendLibrary()
            }
            case "library_set": {
                const problem = this.#knowledge?.library?.set(message.id, message.entry) ?? "no sound library (no samples)"
                if (problem !== null) {return this.#send({type: "error", detail: `The sound library: ${problem}`})}
                this.#log.write("library", {id: message.id, entry: message.entry})
                return this.#sendLibrary()
            }
        }
    }

    // The sound library for the Sounds tab, with the character effects a sound's tuning can name (knowledge chains).
    #sendLibrary(): void {
        const library = this.#knowledge?.library
        if (library === undefined || library === null) {return this.#send({type: "error", detail: "The sound library needs TakeDo's samples (make samples)."})}
        const chains = this.#knowledge!.index().filter(line => line.key.startsWith("chain/")).map(line => ({key: line.key, summary: line.summary}))
        this.#send({type: "library", sounds: library.list(), drums: library.drums(), chains})
    }

    // A sound as the Sounds tab auditions it: its role's phrase in the project's key, on a track made the way an agent
    // makes one with that sound and the tuning being tried. The page runs it as the producer's edit and removes it after.
    async #audition(id: string, role: SoundRole, tuning: SoundTuning): Promise<void> {
        const knowledge = this.#knowledge, snapshot = await this.#snapshot()
        if (knowledge === null || snapshot === null) {return this.#send({type: "audition", id, error: "Open a project first."})}
        const key = this.#notebook()?.key() ?? "C minor"
        const phrase = auditionPhrase(role, key, tuning.register)
        if (typeof phrase === "string") {return this.#send({type: "audition", id, error: phrase})}
        const made = knowledge.audition({sound: id, name: `Audition: ${id.split("/").pop()}`,
            notes: {notes: phrase.hits, loop_bars: phrase.beats / snapshot.timeline.signature[0], bars: 16, from_bar: 0}}, tuning, snapshot)
        this.#send(typeof made === "string" ? {type: "audition", id, error: made} : {type: "audition", id, code: made.code})
    }

    // A drum sample as the Sounds tab auditions it: a beat featuring its piece on a kit made the way an agent makes one,
    // the sample on its piece's pad with the tuning being tried, the producer's kept samples (else its machine's) around it.
    async #drumAudition(id: string, piece: DrumPiece, tuning: DrumTuning, alone: boolean): Promise<void> {
        const knowledge = this.#knowledge, library = knowledge?.library ?? null, snapshot = await this.#snapshot()
        if (knowledge === null || library === null || snapshot === null) {return this.#send({type: "audition", id, error: "Open a project first."})}
        const sample = knowledge.samples?.find(id) ?? null
        if (sample === null) {return this.#send({type: "audition", id, error: `no drum sample ${id}`})}
        const groove = drumAudition(piece, alone, snapshot.timeline.signature[0])
        if (typeof groove === "string") {return this.#send({type: "audition", id, error: groove})}
        const around = groove.backing.flatMap(other => {
            const backing = library.backing(other, sample.machine)
            return backing === null ? [] : [{role: other, sample: backing.id}]
        })
        const made = knowledge.kit({name: `Audition: ${id.split("/").pop()}`, pads: [{role: padRole(piece), sample: sample.id, tuning}, ...around],
            notes: {hits: groove.hits, beats: groove.beats, bars: 16, from_bar: 0}}, snapshot)
        this.#send(typeof made === "string" ? {type: "audition", id, error: made} : {type: "audition", id, code: made.code})
    }
}
