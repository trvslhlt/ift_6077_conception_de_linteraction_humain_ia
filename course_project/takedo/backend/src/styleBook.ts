import {join} from "node:path"
import type {Genre, Snapshot, SoundRole} from "../../shared/protocol.ts"
import type {Knowledge} from "./knowledge.ts"
import {addRule, grooveOf, learnGroove, learnLayer, learnPart, loadRules, loadTemplates, partName, type PartSpec, type Rule, rulesFor, type Template,
    type TemplateRole, withoutRejected} from "./restyle.ts"
import type {SessionLog} from "./sessionLog.ts"

// The style templates (knowledge/style/*.json) and the producer's rules (knowledge/rules.json) as the team reads and
// learns them: read again each time, so what's learned applies at once. dir: the knowledge base.
export class StyleBook {
    readonly #dir: string
    readonly #knowledge: Knowledge | null
    readonly #log: SessionLog
    readonly #learned: Rule[] = []                                  // rules learned in this session (learn)

    constructor(dir: string, knowledge: Knowledge | null, log: SessionLog) {
        this.#dir = dir
        this.#knowledge = knowledge
        this.#log = log
    }

    // Style templates (restyle.ts), read again each time, so a rule learned in this session applies at once.
    // A part whose sound a rule rejects plays the library's best other one for its role and style (withoutRejected).
    templates(): Map<string, Template> {
        const rules = loadRules(join(this.#dir, "rules.json"))
        const library = this.#knowledge?.library ?? null, sounds = this.#knowledge?.samples?.sounds ?? []
        const roles: Record<TemplateRole, SoundRole> = {drums: "drums", bass: "bass", chords: "keys", lead: "lead"}
        return new Map([...loadTemplates(join(this.#dir, "style"))].map(([style, template]) => [style, withoutRejected(template, rules,
            (role, avoid) => {
                if (library === null) {return null}
                const ranked = sounds.filter(sound => !avoid.includes(sound.id))
                    .map(sound => ({sound, rank: library.rank(sound, roles[role], style as Genre)}))
                    // Only one for both the role and the style (library.ts's tiers 0 and 1): past those the library offers
                    // anything (a boombap lead: a soprano sax, a clarinet, the reedy tone rejected), so the song's own part stays.
                    .filter((entry): entry is { sound: typeof entry.sound, rank: number } => entry.rank !== null && entry.rank <= 1)
                    .sort((a, b) => a.rank - b.rank)
                return ranked[0]?.sound.id ?? null
            })]))
    }

    // The producer's rules for these styles and every style (restyle.ts), read again each time.
    rules(styles: ReadonlyArray<string>): Rule[] {
        return rulesFor(join(this.#dir, "rules.json"), styles)
    }

    // A correction learned (the Team Lead's learn): the rule kept at once, and a template's part changed when a fix the
    // producer approved changed it. The event goes in the session log.
    // The producer's hand-edited drums kept as their style's groove (restyle.ts learnGroove): the style the kit is the
    // template's drums for (named after it), else the latest style. Never from a scripted scenario.
    async keepGroove(part: string, said: string, latest: string, scenario: boolean, snapshot: () => Promise<Snapshot | null>): Promise<string> {
        const now = await snapshot()
        const track = now?.tracks.find(candidate => candidate.ref === part) ?? now?.tracks.find(candidate => candidate.name === part)
        if (now === null || now === undefined || track === undefined) {return `Not kept: no track ${part}.`}
        if (track.device?.drums !== true && track.device?.key !== "Playfield") {return `Not kept: ${track.name} isn't a drum kit.`}
        const templates = this.templates()
        const style = [...templates].find(([name, template]) => template.parts.drums !== undefined
            && track.name.startsWith(partName(template.parts.drums, name) ?? "\u0000"))?.[0] ?? (latest !== "" ? latest : null)
        if (style === null) {return "Not kept: no style to keep it for; ask which."}
        const groove = grooveOf(track, now)
        if (groove === null || groove.hits.length === 0) {return `Not kept: ${track.name} has no notes playing.`}
        if (scenario) {
            this.#log.write("board", {event: "not_learned", why: "scenario", groove: {style, track: track.ref}})
            return `Not kept: this is a scripted scenario (it would have kept ${track.name}'s ${groove.hits.length} hits as ${style}'s groove).`
        }
        const key = learnGroove(this.#dir, style, groove, said, new Date().toISOString(), new Date().toISOString().slice(0, 10))
        if (!key.startsWith("pattern/")) {return `Not kept: ${key}.`}
        this.#log.write("board", {event: "learned", groove: {style, track: track.ref, key, hits: groove.hits.length, unread: groove.unread}})
        return `Kept: ${track.name}'s groove as it plays now (${groove.hits.length} hits${groove.unread.length > 0 ? `; notes ${groove.unread.join(", ")} had no drum role and were left out` : ""}) is ${style}'s drums from now on (${key}). Tell the producer in one sentence.`
    }

    async learn(rule: Rule, part: Partial<PartSpec> | null, scenario: boolean, snapshot: () => Promise<Snapshot | null>): Promise<string> {
        // A scenario's messages are scripted, not the producer's (2026-11-27: strip-moves' "the bass is muddy" taught a
        // rule to high-pass every bass at 120-150 Hz): its project (`make scenario`: scenario-<name>) learns nothing.
        if (scenario) {
            this.#log.write("board", {event: "not_learned", why: "scenario", rule})
            return "Not learned: this is a scripted scenario, not the producer; act on the correction, but say nothing about remembering it."
        }
        if (rule.not_sound !== undefined) {
            if (rule.style === null || (rule.role === null && rule.layer === undefined)) {return "Not learned: a rejected sound needs its style and its role or layer."}
            if (this.#knowledge?.samples?.sound(rule.not_sound) === null) {return `Not learned: no sound ${rule.not_sound} (ids as the sounds tool gives them).`}
        }
        // A preferred sound named in the rule, no part change given: the template's part on it (2026-12-08, session 16c7d3bc:
        // "this 808/909 is a much better drum kit for dnb" was learned as a rule's words only, "For dnb drums use the
        // GeneralUser GS/808/909 kit...", and the next DnB, written by code from the template, would have kept the MPC60).
        // A sound by its whole id (as the sounds tool names it), the one the rule names that's longest, never a rejected one.
        if (part === null && rule.not_sound === undefined && rule.style !== null && (rule.role !== null || rule.layer !== undefined)) {
            const text = rule.text.toLowerCase()
            const named = (this.#knowledge?.samples?.sounds ?? []).filter(sound => text.includes(sound.id.toLowerCase()))
                .sort((a, b) => b.id.length - a.id.length)[0]
            if (named !== undefined) {part = {sound: named.id}}
        }
        if (part !== null) {
            if (rule.style === null || (rule.role === null && rule.layer === undefined)) {return "Not learned: a part change needs its style and its role or layer."}
            if (part.sound !== undefined && this.#knowledge?.samples?.sound(part.sound) === null) {return `Not learned: no sound ${part.sound} (ids as the sounds tool gives them).`}
            // Its level and tone as they are in the project, not as planned (2026-12-04: the lofi pad was approved with its
            // top cut at 438 Hz; the Team Lead learned 2000, a ramp of its own still waiting then).
            const template = this.templates().get(rule.style)
            const name = rule.layer ?? (template?.parts[rule.role as TemplateRole] === undefined ? null : partName(template.parts[rule.role as TemplateRole]!, rule.style))
            const track = name === null ? undefined : (await snapshot())?.tracks.find(candidate => candidate.name === name || candidate.name.startsWith(`${name} `))
            if (track !== undefined) {
                const revamp = track.effects.find(effect => effect.key === "Revamp")
                const cut = (pass: string) => revamp?.params?.find(param => param.ref.endsWith(`.${pass}/frequency`))?.value
                const [low, high] = [cut("highPass"), cut("lowPass")]
                part = {...part, level_db: Math.round(track.mix.volume * 10) / 10,
                    ...(typeof low === "number" && typeof high === "number" ? {tone: {low_cut: Math.round(low), high_cut: Math.round(high)}} : {})}
            }
            const problem = rule.layer !== undefined
                ? learnLayer(join(this.#dir, "style"), rule.style, rule.layer, part)
                : learnPart(join(this.#dir, "style"), rule.style, rule.role as TemplateRole, part)
            if (problem !== null) {return `Not learned: ${problem}.`}
        }
        // A fix's approval refines the rule its correction made earlier in this session: one rule per style and part.
        const earlier = this.#learned.filter(other => other.style === rule.style && other.role === rule.role && other.layer === rule.layer)
        const kept = earlier.length === 0 ? rule : {...rule, said: [...earlier.map(other => other.said), rule.said].join(" / ")}
        addRule(join(this.#dir, "rules.json"), kept, earlier)
        this.#learned.push(kept)
        this.#log.write("board", {event: "learned", rule, part})
        return `Learned, from now on: ${kept.text}${part !== null ? ` (the ${rule.style} template's ${rule.role} changed: ${JSON.stringify(part)})` : ""}.`
    }
}
