import {createElement} from "@opendaw/lib-jsx"
import {channelState, stickForProbe} from "./EngineState"
import {Lifecycle, ObservableValue, Option, Terminator} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {AudioUnitBoxAdapter, InstrumentFactories, type InstrumentFactory} from "@opendaw/studio-adapters"
import {ProjectBundle} from "@opendaw/studio-core"
import type {StudioService} from "@/service/StudioService"
import type {Activity, Adapter as AdapterType} from "./Adapter"
import {Adapter} from "./Adapter"
import {type CatalogResult, generateCatalog} from "./Catalog"
import {Connection, type ConnectionState} from "./Connection"
import type {Actor, BackendToPage, ChatLine, Control, DirectionCard, MemberCard, Playback, SessionMode, TeamMember} from "@/takedo_shared/protocol"
import {MentionInput, withMentions} from "./Mentions"
import {SoundBench} from "./SoundBench"

// The team view's content, in three columns: activity (the connection, the Team Lead's overview of the project, and
// every edit with where it is), the team (a card per member: what it's doing and the controls it offers the producer),
// and the chat with the team.
// The interaction prototype's team view (poc/interaction_prototype) replaces this layout as the pieces arrive.
// Also owns the page's Adapter, one per open project. window.takedo exposes both for tests and live sessions.

type Construct = { lifecycle: Lifecycle, service: StudioService, visible: ObservableValue<boolean> }

// A note for debug.addSynth: [start, pitch, length], start and length in sixteenths, all in the first bar.
type DebugNote = [number, number, number]
type Debug = {
    addSynth(name: string, notes?: ReadonlyArray<DebugNote>, instrument?: InstrumentKey): void
    catalog(): CatalogResult | null                 // `make catalog`: creates and deletes every device in the project
    openBundle(base64: string, name?: string): Promise<void>  // `make scenario`: opens an .odb bundle, renamed if a name is given
    bundle(): Promise<string | null>                 // `make scenario` "export": the open project as an .odb bundle, base64
    engineState: { channel: typeof channelState, stick(): void }  // `make state-probe`: the engine's state channel (EngineState.ts)
}
type InstrumentKey = keyof typeof InstrumentFactories.Named

declare global {
    interface Window {
        takedo?: { connection: Connection, adapter: AdapterType | null, service: StudioService, debug: Debug }
    }
}

// For tests and live sessions: a named track (Vaporisateur unless another instrument is named), with a one-bar region
// of notes if given, made as the producer would (not tagged as an agent).
const debugFor = (service: StudioService): Debug => ({
    addSynth: (name: string, notes: ReadonlyArray<DebugNote> = [], instrument: InstrumentKey = "Vaporisateur") =>
        service.projectProfileService.getValue().ifSome(({project}) =>
            project.editing.modify(() => {
                const {audioUnitBox, trackBox} = project.api.createInstrument(InstrumentFactories.Named[instrument] as InstrumentFactory)
                project.boxAdapters.adapterFor(audioUnitBox, AudioUnitBoxAdapter).inputAdapter
                    .ifSome(input => input.labelField.setValue(name))
                if (notes.length === 0) {return}
                const region = project.api.createNoteRegion({trackBox, position: 0, duration: PPQN.Bar, name})
                notes.forEach(([start, pitch, length]) => project.api.createNoteEvent({owner: region,
                    position: start * PPQN.SemiQuaver, duration: length * PPQN.SemiQuaver, pitch, velocity: 0.8}))
            })),
    engineState: {channel: channelState, stick: stickForProbe},
    catalog: () => service.projectProfileService.getValue().mapOr(({project}) => generateCatalog(project), null),
    // The open project as a bundle (.odb, base64), for a scenario to save one it made (test/scenario.mjs "export").
    bundle: async (): Promise<string | null> => {
        const profile = service.projectProfileService.getValue()
        if (profile.isEmpty()) {return null}
        const bytes = new Uint8Array(await ProjectBundle.encode(profile.unwrap(), () => {}))
        let text = ""
        for (let at = 0; at < bytes.length; at += 0x8000) {text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))}
        return btoa(text)
    },
    // Not saved to the browser's storage: a scenario starts from the bundle every time.
    // Renamed, the project gets its own notebook on the backend (kept per project name).
    openBundle: async (base64: string, name?: string) => {
        const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
        const profile = await ProjectBundle.decode(service, bytes.buffer)
        if (name !== undefined) {profile.updateMetaData("name", name)}
        service.projectProfileService.setValue(Option.wrap(profile))
    }
})

const Labels: Record<ConnectionState["status"], string> = {
    connecting: "Connecting to the backend…",
    open: "Connected",
    closed: "Backend unreachable, retrying…"
}

const PlaybackMs = 250

// The session's mode, picked before the chat opens (INTERACTION.md, "Modes", decided 2026-12-03).
const Modes: ReadonlyArray<{ mode: SessionMode, name: string, says: string }> = [
    {mode: "compose", name: "Compose", says: "Build and rework the song. Anything can change anywhere, bars already played " +
            "included, and changes can jump: no glides or fades needed."},
    {mode: "perform", name: "Perform", says: "Play it live. Keep it smooth and lose nothing: changes glide, parts fade, " +
            "what has played stays as played."}
]

// In place of the chat until a mode is picked: two choices, each with what it means. Once picked, a line under the chat's
// heading says which, and the chat shows. Picked again for each project opened.
const ModeGate = (connection: Connection, onPick: (mode: SessionMode) => void) => {
    let mode: SessionMode | null = null
    const choice = ({mode: value, name, says}: typeof Modes[number]): HTMLButtonElement => {
        const button: HTMLButtonElement = (
            <button data-testid={`takedo-mode-${value}`} style={{textAlign: "left", padding: "0.8em 1em", borderRadius: "8px",
                border: "1px solid #555", background: "rgba(42, 47, 53, 0.95)", color: "inherit", cursor: "pointer",
                display: "flex", flexDirection: "column", rowGap: "0.35em"}}>
                <span style={{fontSize: "16px", fontWeight: "bold"}}>{name}</span>
                <span style={{fontSize: "13px", lineHeight: "1.45", opacity: "0.8"}}>{says}</span>
            </button>
        )
        button.onclick = () => pick(value)
        return button
    }
    const picker: HTMLElement = (
        <div data-testid="takedo-mode-picker" style={{display: "flex", flexDirection: "column", rowGap: "0.8em", paddingTop: "0.4em"}}>
            <div style={{fontSize: "15px", lineHeight: "1.45"}}>How are we working this session? Pick one to start the chat.</div>
            {Modes.map(choice)}
        </div>
    )
    const label: HTMLElement = <div data-testid="takedo-mode" style={{fontSize: "11px", opacity: "0.7", display: "none"}}/>
    const pick = (value: SessionMode): void => {
        mode = value
        label.textContent = `${Modes.find(entry => entry.mode === value)?.name} mode`
        label.dataset.mode = value
        label.style.display = "block"
        picker.style.display = "none"
        connection.send({type: "mode", mode: value})
        onPick(value)
    }
    const reset = (): void => {
        mode = null
        delete label.dataset.mode
        label.style.display = "none"
        picker.style.display = "flex"
    }
    return {picker, label, reset, get mode() {return mode}}
}

const playbackText = ({playing, pos, loop}: Playback): string =>
    `${playing ? "playing" : "stopped"} at ${pos}${loop.on ? `, looping ${loop.from} to ${loop.to}` : ""}`

const speaker = (actor: string): string =>
    actor === "user" ? "You" : actor.replace(/^agent:/, "").replace(/_/g, " ")

// Each member's colour (2026-11-27, the producer: give the team members colours, a card matching its chat messages):
// its card's edge and name, its chat lines' edge and name, its name in the activity. You keep the activity's green.
const MemberColors: Record<string, string> = {
    "user": "#8fd18f", "agent:team_lead": "#e8c468", "agent:composer": "#b48ef0", "agent:performer": "#f08a6c",
    "agent:sound_designer": "#5fd0c8", "agent:mix_engineer": "#7fb0ff", "agent:conductor": "#f07fb4",
    "agent:arranger": "#c9a26b"
}
const memberColor = (actor: string): string => MemberColors[actor] ?? "#aaaaaa"

// The overview (FEATURES.md, "Project overview"): the Team Lead's lines, then a playback line the page keeps live, and
// a refresh button once the project has changed since the overview was written.
const OverviewBox = (lifecycle: Lifecycle, connection: Connection, adapter: () => AdapterType | null) => {
    const body: HTMLElement = <div data-testid="takedo-overview-body"/>
    const playback: HTMLElement = <div data-testid="takedo-overview-playback"/>
    const refresh: HTMLButtonElement = (
        <button data-testid="takedo-overview-refresh" style={{fontSize: "10px", display: "none"}}>refresh</button>
    )
    const element: HTMLElement = (
        <section data-testid="takedo-overview" data-state="none"
                 style={{padding: "0.5em 0.6em", border: "1px solid #444", borderRadius: "6px", fontSize: "13px",
                     background: "rgba(22, 25, 29, 0.95)",
                     lineHeight: "1.4", display: "none"}}>
            <div style={{display: "flex", justifyContent: "space-between", fontSize: "10px", opacity: "0.7"}}>
                <span>team lead · the project</span>{refresh}
            </div>
            {body}
            {playback}
        </section>
    )
    let revision: number | null = null
    refresh.onclick = () => connection.send({type: "overview"})
    const line = (label: string, text: string): HTMLElement => (
        <div data-testid="takedo-overview-line" data-label={label}><b>{label}:</b> {text}</div>
    )
    const show = (message: Extract<BackendToPage, { type: "overview" }>): void => {
        element.style.display = "block"
        element.dataset.state = message.state
        if (message.state === "writing") {
            refresh.style.display = "none"
            body.replaceChildren(<div style={{opacity: "0.7"}}>Reading the project…</div>)
        } else if (message.state === "failed") {
            body.replaceChildren(<div style={{opacity: "0.7"}}>{message.detail}</div>)
            refresh.style.display = "inline"
        } else {
            revision = message.overview.revision
            body.replaceChildren(...message.overview.lines.map(({label, text}) => line(label, text)))
        }
    }
    const clear = (): void => {
        element.style.display = "none"
        element.dataset.state = "none"
        revision = null
        body.replaceChildren()
    }
    const timer = setInterval(() => {
        const current = adapter()
        if (current === null || element.style.display === "none") {return}
        playback.replaceChildren(line("Playback", playbackText(current.playback())))
        if (revision !== null) {refresh.style.display = current.revision > revision ? "inline" : "none"}
    }, PlaybackMs)
    lifecycle.own({terminate: () => clearInterval(timer)})
    return {element, show, clear}
}

export const TakeDoPanel = ({lifecycle, service, visible}: Construct): HTMLElement => {
    const connection = lifecycle.own(new Connection())
    const handle = {connection, adapter: null as AdapterType | null, service, debug: debugFor(service)}
    window.takedo = handle
    lifecycle.own({terminate: () => {if (window.takedo === handle) {delete window.takedo}}})

    const status: HTMLElement = <p data-testid="takedo-status" style={{margin: "0", fontSize: "11px", opacity: "0.7"}}/>
    const session: HTMLElement = <span data-testid="takedo-session"/>
    const roundTrip: HTMLElement = <span data-testid="takedo-rtt">-</span>
    const ping: HTMLButtonElement = <button data-testid="takedo-ping" style={{fontSize: "10px"}}>ping</button>
    ping.onclick = () => connection.ping().catch(() => {/* shown by the status line */})
    // The team in two columns, the Team Lead across both, each member in a place of its own (2026-12-07, the producer's
    // team view, iterated as a mock first), all on screen: the members' rows share the column's height (2026-12-07, the
    // producer: resize the cards so they all fit without scrolling, the arranger making six), the Team Lead's as tall as a
    // member's (0.6 of one clipped its Style panel's dials, session 9acbe0b3; a row sized to the card's content left out
    // its roll, which takes the space left).
    const cards: HTMLElement = <div data-testid="takedo-cards" style={{display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "0.5em",
        flex: "1 1 0", minHeight: "0", gridAutoRows: "minmax(0, 1fr)"}}/>
    const activityList: HTMLElement = (
        <ul data-testid="takedo-activity" style={{listStyle: "none", margin: "0", padding: "0", fontSize: "11px",
            display: "flex", flexDirection: "column", rowGap: "0.3em"}}/>
    )
    const chat: HTMLElement = (
        <ol data-testid="takedo-chat"
            style={{flex: "1 0 0", overflow: "auto", margin: "0", padding: "0", listStyle: "none",
                display: "flex", flexDirection: "column", rowGap: "0.6em", paddingRight: "0.4em"}}/>
    )
    // Kept at the newest line (the producer, 2026-12-03): a line added while the chat was hidden (the gate, the Sounds
    // tab, the view closed) couldn't scroll it, so it's scrolled again whenever its size changes; reading back up stops that.
    let pinned = true
    const toNewest = (): void => {chat.scrollTop = chat.scrollHeight}
    chat.onscroll = () => {if (chat.clientHeight > 0) {pinned = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 40}}
    new ResizeObserver(() => {if (pinned) {toNewest()}}).observe(chat)
    let team: ReadonlyArray<TeamMember> = []
    const composer = MentionInput({team: () => team, onSend: text => connection.send({type: "chat", text})})
    const {input} = composer
    const gate = ModeGate(connection, mode => {
        handle.adapter?.setMode(mode)
        chat.style.display = "flex"
        composer.element.style.display = ""
        pinned = true
        toNewest()
        input.focus()
    })
    const lockChat = (): void => {
        gate.reset()
        chat.style.display = "none"
        composer.element.style.display = "none"
    }
    lockChat()

    const show = (state: ConnectionState): void => {
        const text = state.error === null ? Labels[state.status] : `${Labels[state.status]} (${state.error})`
        status.firstChild?.replaceWith(document.createTextNode(`${text} `))
        status.dataset.status = state.status
        session.textContent = state.session === null ? "" : `session ${state.session}`
        roundTrip.textContent = state.roundTripMs === null ? "-" : `${state.roundTripMs.toFixed(1)} ms`
        ping.disabled = state.status !== "open"
        input.disabled = state.status !== "open"
    }
    status.append(document.createTextNode(""), session, " · ", ping, " ", roundTrip)

    // Agents the producer sees as another (the utility as the Team Lead): shown under that name and in its card.
    let aliases: Record<string, string> = {}
    const shown = (actor: string): string => aliases[actor] ?? actor
    let lineSeq = 0
    const addLine = (line: ChatLine): void => {
        const fromUser = line.from === "user"
        const seq = String(++lineSeq)
        const card = line.direction === undefined ? undefined : directionCards.get(line.direction)
        if (card !== undefined) {
            card.body.append(
                <li data-from={line.from} data-shown={shown(line.from)} data-seq={seq} style={{padding: "0.3em 0.5em", fontSize: "15px", lineHeight: "1.45",
                    borderLeft: `3px solid ${memberColor(shown(line.from))}`}}>
                    <div style={{fontSize: "11px", marginBottom: "2px", fontWeight: "bold", color: memberColor(shown(line.from))}}>{speaker(shown(line.from))}</div>
                    <div>{withMentions(line.text, team)}</div>
                </li>
            )
            if (pinned) {toNewest()}
            return
        }
        chat.append(
            <li data-from={line.from} data-shown={shown(line.from)} data-seq={seq} style={{alignSelf: fromUser ? "flex-end" : "flex-start", maxWidth: "80%",
                padding: "0.5em 0.75em", borderRadius: "8px", fontSize: "15px", lineHeight: "1.45",
                borderLeft: fromUser ? "none" : `3px solid ${memberColor(shown(line.from))}`,
                background: fromUser ? "rgba(36, 65, 74, 0.95)" : "rgba(42, 47, 53, 0.95)"}}>
                <div style={{fontSize: "11px", marginBottom: "2px", fontWeight: "bold",
                    color: fromUser ? "inherit" : memberColor(shown(line.from)), opacity: fromUser ? "0.7" : "1"}}>{speaker(shown(line.from))}</div>
                <div>{withMentions(line.text, team)}</div>
            </li>
        )
        if (fromUser) {pinned = true}
        if (pinned) {toNewest()}
    }
    // A producer's request as a card (2026-12-06, the producer: the team's replies to a request in a card with a short
    // title, a colour, and ✓/✗; its controls and activity carry the colour). Its tag (the title on its colour) is the
    // link: the same tag on the card, on each of its controls, and on each of its activity rows.
    const directions = new Map<string, DirectionCard>()
    const directionCards = new Map<string, { element: HTMLElement, body: HTMLElement }>()
    const StateWords: Record<DirectionCard["state"], string> = {open: "", accepted: "✓ done", rejected: "✗ taken back"}
    const directionTag = (id: string | undefined, size: "card" | "small"): HTMLElement | null => {
        const direction = id === undefined ? undefined : directions.get(id)
        if (direction === undefined) {return null}
        return <span data-testid="takedo-direction-tag" data-direction-tag={direction.id} title={`From your request: "${direction.text}"`}
            style={{display: "inline-block", background: direction.color, color: "#16191d", borderRadius: "4px", fontWeight: "bold",
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", verticalAlign: "middle", cursor: "default",
                maxWidth: size === "card" ? "100%" : "11em", padding: size === "card" ? "0.1em 0.5em" : "0 0.35em",
                fontSize: size === "card" ? "12px" : "10px"}}>{direction.title}</span>
    }
    const showDirection = (direction: DirectionCard): void => {
        directions.set(direction.id, direction)
        document.querySelectorAll<HTMLElement>(`[data-direction-tag="${direction.id}"]`).forEach(tag => {
            tag.textContent = direction.title
            tag.style.background = direction.color
        })
        // While the team is still on it (working out what it means, or its edits still to land): a dashed border on a darker
        // card, "working…"; once it has landed, solid on the card's colour (2026-12-07, the producer: a different card while
        // a message is being interpreted, so the resolution of a direction is clearer).
        const working = direction.state === "open" && direction.working === true
        const settle = (element: HTMLElement): void => {
            element.dataset.working = String(working)
            element.style.borderStyle = working ? "dashed" : "solid"
            element.style.background = working ? "rgba(30, 33, 38, 0.95)" : `color-mix(in srgb, ${direction.color} 5%, rgba(42, 47, 53, 0.95))`
        }
        const button = (text: string, keep: boolean, title: string): HTMLButtonElement => {
            const element: HTMLButtonElement = <button data-testid={`takedo-direction-${keep ? "keep" : "undo"}`} title={title}
                style={{fontSize: "12px", lineHeight: "1", padding: "0.2em 0.45em", cursor: "pointer", borderRadius: "4px",
                    border: "1px solid #555", color: keep ? "#8fd18f" : "#e08a8a", background: "rgba(40, 44, 50, 0.95)"}}>{text}</button>
            element.onclick = () => connection.send({type: "direction_done", id: direction.id, keep})
            return element
        }
        const head: HTMLElement = (
            <div data-role="head" style={{display: "flex", alignItems: "center", columnGap: "0.4em"}}>
                {directionTag(direction.id, "card")}
                <span data-testid="takedo-direction-state" style={{fontSize: "11px", opacity: "0.7", fontStyle: working ? "italic" : "normal"}}>
                    {working ? "working…" : StateWords[direction.state]}</span>
                {direction.state === "open" ? <span style={{display: "inline-flex", columnGap: "0.25em", marginLeft: "auto"}}>
                    {button("✓", true, "Done: keep it as it is, and take its controls off")}{button("✗", false, "Take it back: what's still coming is cancelled, what it changed glides back")}</span> : null}
            </div>
        )
        const existing = directionCards.get(direction.id)
        if (existing !== undefined) {
            existing.element.dataset.state = direction.state
            existing.element.style.opacity = direction.state === "open" ? "1" : "0.75"
            settle(existing.element)
            existing.element.querySelector("[data-role=head]")?.replaceWith(head)
            return
        }
        const body: HTMLElement = <ol style={{listStyle: "none", margin: "0", padding: "0", display: "flex", flexDirection: "column", rowGap: "0.35em"}}/>
        const element: HTMLElement = (
            <li data-testid="takedo-direction" data-direction={direction.id} data-state={direction.state}
                style={{alignSelf: "stretch", padding: "0.45em 0.55em", borderRadius: "8px", border: `2px solid ${direction.color}`,
                    background: "rgba(42, 47, 53, 0.95)", display: "flex", flexDirection: "column", rowGap: "0.4em"}}>
                {head}{body}
            </li>
        )
        settle(element)
        directionCards.set(direction.id, {element, body})
        chat.append(element)
        if (pinned) {toNewest()}
    }
    // A member's controls, drawn from the data the backend sends with widgets the page owns (INTERACTION.md's A2UI
    // note): a dial is a range input between its two named ends. Letting go sends the position, a direction to the
    // member. One element per agent, kept across card refreshes so a refresh never interrupts a drag.
    const controlBoxes = new Map<string, HTMLElement>()     // shown agent → its controls
    // One control (or panel) on show at a time, the rest a roll the producer turns through in a loop; a new one comes to
    // the front, shown, and is marked unseen until the producer looks (the pointer on its card, a turn of the roll, a
    // touch). Every control stays in the page, the others hidden, so the scenarios find them (2026-12-07, the producer).
    type Roll = { order: string[], showing: string | null, shown: string | null, unseen: Set<string>, stage: HTMLElement, nav: HTMLElement }
    const rolls = new Map<string, Roll>()
    const controlsBox = (agent: string): HTMLElement => {
        const existing = controlBoxes.get(agent)
        if (existing !== undefined) {return existing}
        const stage: HTMLElement = <div data-testid="takedo-card-stage" style={{flex: "1 1 0", minHeight: "0", overflow: "auto", display: "flex", flexDirection: "column"}}/>
        const nav: HTMLElement = <div data-testid="takedo-card-roll" style={{display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "0.3em"}}/>
        const box: HTMLElement = <div data-testid="takedo-card-controls" style={{fontSize: "11px", marginTop: "0.4em", paddingTop: "0.4em",
            borderTop: "1px solid #2c3238", flex: "1 1 0", minHeight: "0", display: "flex", flexDirection: "column"}}>{stage}{nav}</div>
        rolls.set(agent, {order: [], showing: null, shown: null, unseen: new Set(), stage, nav})
        stage.onpointerdown = () => seeRoll(agent)
        // A scenario's step on a control rolls its card there first, as the producer would.
        box.addEventListener("takedo-roll-to", event => {
            const key = (event.target as HTMLElement).closest<HTMLElement>("[data-roll-key]")?.dataset.rollKey
            const roll = rolls.get(agent)
            if (key !== undefined && roll !== undefined && roll.order.includes(key)) {
                roll.showing = key
                seeRoll(agent)
            }
        })
        controlBoxes.set(agent, box)
        showControls(agent, [])
        return box
    }
    // The control on show counts as seen; the roll drawn again.
    const seeRoll = (agent: string): void => {
        const roll = rolls.get(agent)
        if (roll === undefined) {return}
        if (roll.showing !== null) {roll.unseen.delete(roll.showing)}
        drawRoll(agent)
    }
    const turnRoll = (agent: string, by: number): void => {
        const roll = rolls.get(agent)
        if (roll === undefined || roll.order.length < 2) {return}
        const at = Math.max(0, roll.order.indexOf(roll.showing ?? ""))
        roll.showing = roll.order[(at + by + roll.order.length) % roll.order.length]
        seeRoll(agent)
    }
    const rollButton = (agent: string, by: number): HTMLButtonElement => {
        const button: HTMLButtonElement = <button data-testid={by < 0 ? "takedo-roll-prev" : "takedo-roll-next"} aria-label={by < 0 ? "Previous control" : "Next control"}
            style={{width: "24px", height: "24px", borderRadius: "12px", border: "1px solid #3a4048", background: "#1d2126", color: "#cfd8dc",
                cursor: "pointer", padding: "0", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px", lineHeight: "1"}}>{by < 0 ? "‹" : "›"}</button>
        button.onclick = () => turnRoll(agent, by)
        return button
    }
    // Which control shows, the roll's arrows, dots and place, and the card's unseen marks.
    const drawRoll = (agent: string): void => {
        const roll = rolls.get(agent)
        if (roll === undefined) {return}
        const color = memberColor(agent)
        // Shown with its own display (a panel's flex row): "" would make it a block and stack its dials.
        ;[...roll.stage.children].forEach(child => {
            const element = child as HTMLElement, key = element.dataset.rollKey
            if (element.dataset.display === undefined) {element.dataset.display = element.style.display === "none" ? "" : element.style.display}
            element.style.display = key === undefined || key === roll.showing ? element.dataset.display : "none"
            // The control coming on show slides in, the same for a new one and a turn of the roll (2026-12-09, the producer).
            if (key !== undefined && key === roll.showing && key !== roll.shown) {
                element.classList.remove("takedo-roll-in")
                void element.offsetWidth
                element.classList.add("takedo-roll-in")
            }
        })
        roll.shown = roll.showing
        const count = roll.order.length, at = roll.order.indexOf(roll.showing ?? "")
        const dots: HTMLElement = <span style={{display: "inline-flex", alignItems: "center", columnGap: "4px"}}/>
        roll.order.forEach((key, index) => dots.append(<span data-roll-dot={key} data-unseen={String(roll.unseen.has(key))} style={{width: "6px", height: "6px",
            borderRadius: "3px", display: "inline-block", background: index === at ? color : "#3a4048",
            outline: roll.unseen.has(key) ? `1.5px solid ${color}` : "none", outlineOffset: "1.5px"}}/>))
        const fresh = roll.showing !== null && roll.unseen.has(roll.showing)
        const middle: HTMLElement = <span style={{display: "inline-flex", alignItems: "center", columnGap: "6px"}}>{dots}
            <span style={{fontSize: "10px", opacity: "0.6"}}>{count > 1 ? `${at + 1} of ${count}` : ""}</span>
            {fresh ? <span data-testid="takedo-roll-new" style={{fontSize: "10px", fontWeight: "bold", padding: "0 6px", borderRadius: "8px",
                background: color, color: "#101214"}}>new</span> : null}</span>
        const prev = rollButton(agent, -1), next = rollButton(agent, 1)
        prev.style.visibility = next.style.visibility = count > 1 ? "visible" : "hidden"
        roll.nav.replaceChildren(prev, middle, next)
        roll.nav.style.display = count <= 1 ? "none" : "flex"   // one control: no roll to turn, its "new" on the card's name
        markCard(agent)
    }
    // A card holding controls the producer hasn't seen: its edge pulses in its colour and "2 new" by its name.
    const markCard = (agent: string): void => {
        const card = cards.querySelector<HTMLElement>(`[data-agent="${agent}"]`)
        const unseen = rolls.get(agent)?.unseen.size ?? 0
        if (card === null) {return}
        card.dataset.unseen = String(unseen)
        card.classList.toggle("takedo-unseen", unseen > 0)
        const chip = card.querySelector<HTMLElement>("[data-testid=takedo-card-new]")
        if (chip !== null) {
            chip.textContent = `${unseen} new`
            chip.style.display = unseen > 0 ? "" : "none"
        }
        const idle = card.querySelector<HTMLElement>("[data-role=idle]")
        if (idle !== null) {idle.style.display = unseen > 0 ? "none" : ""}
        card.style.opacity = card.dataset.idle === "true" && unseen === 0 ? "0.75" : "1"
    }
    // Not everything is a slider: a dial (a range between its ends), a switch (two states), a choice (a few options) or
    // a button (a press). An intent control's release, flip, pick or press is sent to its owner; a direct one also sets
    // the parameters it's bound to as the producer's own hand while it moves (one undo step a gesture).
    // A direct control's move is the producer's own edit, not a request, so it's put in the activity too (2026-11-27, the
    // producer: the swing dial's change wasn't in the activity log), once a gesture ends.
    const send = (control: Control, value: number): void => {
        connection.send({type: "control", ref: control.ref, value})
        if (control.kind === "direct") {showHand(control, value)}
    }
    const showHand = (control: Control, value: number): void => {
        const where = control.widget === "switch" ? (value >= 0.5 ? control.high : control.low)
            : `${Math.round(value * 100)}% (${control.low} to ${control.high})`
        activityList.prepend(<li data-hand={control.ref} data-agent="producer" data-decided="producer">
            <span title="your hand: set at once by code" style={{cursor: "default"}}>⚡</span>{" "}
            <span style={{color: "#8fd18f", fontWeight: "bold"}}>●</span> <span style={{opacity: "0.7"}}>You</span>
            {" · "}{control.label}: {where}
        </li>)
        while (activityList.children.length > MaxActivity) {activityList.lastElementChild?.remove()}
    }
    const direct = (control: Control, value: number, mark: boolean): void => {
        const adapter = handle.adapter
        if (control.kind !== "direct" || adapter === null) {return}
        ;(control.bind ?? []).forEach(({ref, from, to}) => adapter.setAsProducer(ref, from + (to - from) * value, mark))
    }
    // What a move does, with the activity's icons (2026-11-26, the producer: the same icons in the controls, not text):
    // ⚡ code, at once (a direct control, or a dial gliding between its two takes); 🐢 a model's turn (the Team Lead).
    const movesIcon = (control: Control): HTMLElement => (
        <span data-testid="takedo-control-moves" title={control.moves === "code"
            ? "⚡ code: a move sets it at once, no model (a dial past its versions' ends goes to the Team Lead)" : "🐢 a model: a move is a direction to the Team Lead"}
              style={{fontWeight: "normal", cursor: "default"}}>{control.moves === "code" ? " ⚡" : " 🐢"}</span>
    )
    // ✓ keeps the setting and takes the control off; ✗ undoes what it did and takes it off (2026-11-26, the producer).
    // On a panel, once for all of it.
    const doneButtons = (control: Control): HTMLElement => {
        const button = (text: string, keep: boolean, title: string): HTMLButtonElement => {
            const element: HTMLButtonElement = <button data-done={keep ? "keep" : "undo"} data-testid={`takedo-control-${keep ? "keep" : "undo"}`}
                title={title} style={{fontSize: "11px", lineHeight: "1", padding: "0.15em 0.35em", cursor: "pointer", borderRadius: "4px",
                    border: "1px solid #555", color: keep ? "#8fd18f" : "#e08a8a", background: "rgba(40, 44, 50, 0.95)"}}>{text}</button>
            element.onclick = event => {
                event.stopPropagation()
                connection.send({type: "control_done", ref: control.ref, keep})
            }
            return element
        }
        return <span style={{display: "inline-flex", columnGap: "0.25em", marginLeft: "auto"}}>
            {button("✓", true, "Keep it as it is, and take the control off")}{button("✗", false, "Undo what it did, and take the control off")}
        </span>
    }
    // A panel's header on a narrow card: its tag gives way to its name, its ✓ and ✗ never.
    const panelTag = (control: Control): HTMLElement | null => {
        const tag = directionTag(control.direction, "small")
        if (tag !== null) {tag.style.minWidth = "2.5em"; tag.style.flexShrink = "3"}
        return tag
    }
    const panelDone = (control: Control): HTMLElement => {
        const buttons = doneButtons(control)
        buttons.style.flexShrink = "0"
        return buttons
    }
    // A control on a part that's out is dimmed, with why (Control.idle): it still moves, but nothing is heard.
    const shell = (control: Control, body: HTMLElement, ends: boolean): HTMLElement => (
        <div data-testid="takedo-control" data-ref={control.ref} data-widget={control.widget} data-kind={control.kind}
             data-idle={control.idle ?? ""} title={control.idle !== undefined ? `${control.idle}: not heard now. ${control.meaning}` : control.meaning}
             style={{opacity: control.idle !== undefined ? "0.45" : "1", display: "flex", flexDirection: "column"}}>
            <div data-role="head" style={{display: "flex", alignItems: "center", columnGap: "0.2em", fontWeight: "bold"}}>
                {control.group === undefined ? directionTag(control.direction, "small") : null}<span data-role="label">{control.label}</span>{movesIcon(control)}{control.idle !== undefined ? <span style={{fontWeight: "normal",
                fontStyle: "italic"}}> · {control.idle}</span> : null}{control.group === undefined ? doneButtons(control) : null}</div>
            {body}
            {ends ? <div style={{display: "flex", justifyContent: "space-between", columnGap: "0.4em", opacity: "0.6", fontSize: "10px"}}>
                <span>{control.low}</span><span>{control.high}</span>
            </div> : null}
        </div>
    )
    const chip = (text: string, on: boolean, press: () => void, testid: string): HTMLButtonElement => {
        const button: HTMLButtonElement = (
            <button data-testid={testid} data-on={String(on)} style={{fontSize: "11px", padding: "0.15em 0.6em", cursor: "pointer",
                borderRadius: "4px", border: "1px solid #555", color: "inherit",
                background: on ? "rgba(70, 120, 140, 0.9)" : "rgba(40, 44, 50, 0.95)"}}>{text}</button>
        )
        button.onclick = press
        return button
    }
    // The browser's range is a few pixels tall to grab (2026-11-26, the producer: the sliders are hard to use, a small
    // click height): a 24 px tall hit area with a thick track and a big thumb, styled once for the page.
    if (document.getElementById("takedo-dial-style") === null) {
        const style = document.createElement("style")
        style.id = "takedo-dial-style"
        const track = "height: 6px; border-radius: 3px; background: rgba(120, 130, 140, 0.45);"
        const thumb = "width: 18px; height: 18px; border-radius: 50%; background: rgb(110, 170, 190); border: 2px solid rgb(30, 34, 40); cursor: grab;"
        style.textContent = `input.takedo-dial { -webkit-appearance: none; appearance: none; width: 100%; height: 24px; margin: 0.1em 0; background: transparent; cursor: pointer; touch-action: none; }
input.takedo-dial::-webkit-slider-runnable-track { ${track} }
input.takedo-dial::-moz-range-track { ${track} }
input.takedo-dial::-webkit-slider-thumb { -webkit-appearance: none; ${thumb} margin-top: -6px; }
input.takedo-dial::-moz-range-thumb { ${thumb} }
input.takedo-dial:active::-webkit-slider-thumb { cursor: grabbing; background: rgb(150, 205, 225); }
@keyframes takedo-unseen { 0%, 100% { box-shadow: 0 0 0 0 var(--takedo-glow); } 50% { box-shadow: 0 0 0 3px var(--takedo-glow); } }
.takedo-unseen { animation: takedo-unseen 1.8s ease-in-out infinite; }
@keyframes takedo-roll-in { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: none; } }
.takedo-roll-in { animation: takedo-roll-in 260ms ease-out; }`
        document.head.append(style)
    }
    // A slider where the dial crossfades the song between two versions (the Team Lead's: the song before a style and the
    // style); a knob everywhere else, for an amount (2026-11-26, the producer: dials preferred over sliders, sliders where
    // they're the best fit).
    const slider = (control: Control): HTMLElement => {
        const input: HTMLInputElement = (
            <input type="range" min="0" max="100" step="1" value={String(Math.round(control.value * 100))} className="takedo-dial"
                   data-testid="takedo-control-input" aria-label={`${control.label}, from ${control.low} to ${control.high}`}/>
        )
        if (control.kind === "direct") {
            input.onpointerdown = () => handle.adapter?.gestureMark()
            input.oninput = () => direct(control, Number(input.value) / 100, false)
        }
        input.onchange = () => {
            if (control.kind === "direct") {handle.adapter?.gestureMark()}
            send(control, Number(input.value) / 100)
        }
        return shell(control, input, true)
    }
    const SvgNs = "http://www.w3.org/2000/svg"
    const svg = (tag: string, attributes: Record<string, string>): SVGElement => {
        const element = document.createElementNS(SvgNs, tag)
        Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value))
        return element
    }
    // A knob: drag up or down (or the arrow keys); 270 degrees from its low end to its high. A range input under it,
    // hidden, carries the value (for keyboards, screen readers and the scenarios), so a knob moves as a slider does.
    const Sweep = 270
    const knob = (control: Control): HTMLElement => {
        // In a panel, small and side by side (2026-12-07, the producer: controls shouldn't scroll; 3 dials fit one row).
        // Every knob compact, a lone one too (2026-12-07, the producer: the composer's Breath dial, its ends under a 44 px knob,
        // was cut off above the card's arrows).
        const grouped = control.group !== undefined, size = 34
        const input: HTMLInputElement = (
            <input type="range" min="0" max="100" step="1" value={String(Math.round(control.value * 100))}
                   data-testid="takedo-control-input" aria-label={`${control.label}, from ${control.low} to ${control.high}`}
                   style={{position: "absolute", opacity: "0", width: "1px", height: "1px", pointerEvents: "none"}}/>
        )
        const r = size / 2 - 5, c = size / 2
        const point = (f: number) => {
            const angle = (-Sweep / 2 + Sweep * f - 90) * Math.PI / 180
            return [c + r * Math.cos(angle), c + r * Math.sin(angle)]
        }
        const arc = (f: number) => {
            const [x0, y0] = point(0), [x1, y1] = point(Math.max(0.0001, f))
            return `M ${x0} ${y0} A ${r} ${r} 0 ${Sweep * f > 180 ? 1 : 0} 1 ${x1} ${y1}`
        }
        const face = svg("svg", {width: String(size), height: String(size), viewBox: `0 0 ${size} ${size}`})
        const track = svg("path", {d: arc(1), fill: "none", stroke: "rgba(120, 130, 140, 0.45)", "stroke-width": "4", "stroke-linecap": "round"})
        const level = svg("path", {fill: "none", stroke: "rgb(110, 170, 190)", "stroke-width": "4", "stroke-linecap": "round"})
        const cap = svg("circle", {cx: String(c), cy: String(c), r: String(r - 6), fill: "rgb(40, 44, 50)", stroke: "#555"})
        const needle = svg("line", {stroke: "rgb(150, 205, 225)", "stroke-width": "2", "stroke-linecap": "round"})
        face.append(track, level, cap, needle)
        const draw = (f: number) => {
            level.setAttribute("d", arc(f))
            const [x, y] = point(f), inner = (r - 6) / r
            needle.setAttribute("x1", String(c)); needle.setAttribute("y1", String(c))
            needle.setAttribute("x2", String(c + (x - c) * inner)); needle.setAttribute("y2", String(c + (y - c) * inner))
        }
        let value = control.value
        draw(value)
        const set = (next: number, live: boolean) => {
            value = Math.max(0, Math.min(1, next))
            input.value = String(Math.round(value * 100))
            draw(value)
            if (live) {direct(control, value, false)}
        }
        const holder: HTMLElement = <div tabIndex={0} data-testid="takedo-control-knob" style={{position: "relative", width: `${size}px`,
            height: `${size}px`, cursor: "ns-resize", touchAction: "none", alignSelf: "center", outline: "none"}}>{face}{input}</div>
        let start: { y: number, value: number } | null = null
        holder.onpointerdown = event => {
            holder.setPointerCapture(event.pointerId)
            holder.dataset.dragging = "true"
            start = {y: event.clientY, value}
            if (control.kind === "direct") {handle.adapter?.gestureMark()}
        }
        holder.onpointermove = event => {
            if (start === null) {return}
            set(start.value + (start.y - event.clientY) / (event.shiftKey ? 600 : 150), control.kind === "direct")
        }
        const release = () => {
            if (start === null) {return}
            start = null
            delete holder.dataset.dragging
            if (control.kind === "direct") {handle.adapter?.gestureMark()}
            send(control, value)
            redrawHeld()
        }
        holder.onpointerup = release
        holder.onpointercancel = release
        // Capture lost with no pointerup (the window lost focus, the element was redrawn): its flag would hold every
        // later redraw of the card (2026-12-07, session 85fb1dc5: ✓ on the composer's card did nothing on screen).
        holder.onlostpointercapture = release
        holder.onkeydown = event => {
            const step = event.key === "ArrowUp" || event.key === "ArrowRight" ? 0.05 : event.key === "ArrowDown" || event.key === "ArrowLeft" ? -0.05 : 0
            if (step === 0) {return}
            event.preventDefault()
            set(value + step, control.kind === "direct")
            if (control.kind === "direct") {handle.adapter?.gestureMark()}
            send(control, value)
        }
        // The hidden input moved by a keyboard or a scenario: the knob follows.
        input.oninput = () => set(Number(input.value) / 100, control.kind === "direct")
        input.onchange = () => {
            set(Number(input.value) / 100, false)
            if (control.kind === "direct") {handle.adapter?.gestureMark()}
            send(control, value)
        }
        if (grouped) {
            // Its label under it, its ends in its tooltip, the direction's tag once on the panel.
            const ends = `${control.low} to ${control.high}`
            return <div data-testid="takedo-control" data-ref={control.ref} data-widget={control.widget} data-kind={control.kind}
                        data-idle={control.idle ?? ""} title={`${control.idle !== undefined ? `${control.idle}: not heard now. ` : ""}${control.meaning} (${ends})`}
                        style={{opacity: control.idle !== undefined ? "0.45" : "1", display: "flex", flexDirection: "column", alignItems: "center",
                            width: "52px", rowGap: "0.1em"}}>
                {holder}
                <div data-role="head" style={{fontSize: "10px", lineHeight: "1.15", textAlign: "center", width: "100%", overflow: "hidden",
                    display: "-webkit-box", webkitLineClamp: "2", webkitBoxOrient: "vertical", overflowWrap: "anywhere"}}>
                    <span data-role="label">{control.label}</span>{movesIcon(control)}</div>
            </div> as HTMLElement
        }
        // The ends either side of the knob, on its line: no row of their own under it.
        const element = shell(control, holder, false)
        element.style.minWidth = "4.5em"
        const end = (text: string, align: string): HTMLElement => <span style={{flex: "1 1 0", minWidth: "0", fontSize: "10px", opacity: "0.6",
            textAlign: align, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"}} title={text}>{text}</span>
        const body: HTMLElement = <div style={{display: "flex", alignItems: "center", columnGap: "0.4em", maxWidth: "16em", margin: "0.1em 0"}}/>
        body.append(end(control.low, "right"), holder, end(control.high, "left"))
        element.append(body)
        return element
    }
    // A card's controls that came while one of its dials was held, drawn when it's let go.
    const held = new Map<string, ReadonlyArray<Control>>()
    const redrawHeld = (): void => {
        const waiting = [...held]
        held.clear()
        queueMicrotask(() => waiting.forEach(([agent, controls]) => showControls(agent, controls)))
    }
    const dial = (control: Control): HTMLElement =>
        control.kind === "intent" && control.owner === "agent:team_lead" && control.group === undefined ? slider(control) : knob(control)
    // A switch is one toggle (2026-11-26, the producer: toggles): it shows its state's name and flips on a click.
    const toggle = (control: Control): HTMLElement => {
        let on = control.value >= 0.5
        const lit = (button: HTMLButtonElement) => {
            button.dataset.on = String(on)
            button.textContent = `${on ? "●" : "○"} ${on ? control.high || "on" : control.low || "off"}`
            button.style.background = on ? "rgba(70, 120, 140, 0.9)" : "rgba(40, 44, 50, 0.95)"
        }
        const button = chip("", on, () => {
            on = !on
            lit(button)
            direct(control, on ? 1 : 0, true)
            send(control, on ? 1 : 0)
        }, "takedo-control-toggle")
        button.style.minWidth = "4.5em"
        button.style.padding = "0.3em 0.7em"
        lit(button)
        // In a panel, its toggle then its name on one line, one switch to a line (2026-12-07, the producer: the arranger's
        // parts to bring in took two lines each, the name over the button; 2026-12-09: "put the in/out buttons before the
        // text", "one button text pair on each line"). A panel with dials sets them in a knob's place (showControls).
        if (control.group !== undefined) {
            button.style.minWidth = "3.5em"
            button.style.padding = "0.15em 0.5em"
            return <div data-testid="takedo-control" data-ref={control.ref} data-widget={control.widget} data-kind={control.kind}
                        data-idle={control.idle ?? ""} title={control.idle !== undefined ? `${control.idle}: not heard now. ${control.meaning}` : control.meaning}
                        style={{opacity: control.idle !== undefined ? "0.45" : "1", display: "flex", alignItems: "center", columnGap: "0.35em",
                            minWidth: "0", maxWidth: "100%", flexBasis: "100%", fontSize: "11px"}}>
                {button}<span data-role="head" style={{minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap"}}>
                    <span data-role="label">{control.label}</span>{movesIcon(control)}</span>
            </div> as HTMLElement
        }
        const body: HTMLElement = <div style={{display: "flex", alignItems: "center", columnGap: "0.5em", margin: "0.2em 0"}}>{button}</div>
        return shell(control, body, false)
    }
    const choice = (control: Control): HTMLElement => {
        const row: HTMLElement = <div style={{display: "flex", flexWrap: "wrap", gap: "0.3em", margin: "0.2em 0"}}/>
        const options = control.options ?? []
        options.forEach((option, index) => row.append(chip(option, Math.round(control.value) === index, () => {
            send(control, index)
            row.querySelectorAll("button").forEach((button, other) => {
                button.dataset.on = String(other === index)
                button.style.background = other === index ? "rgba(70, 120, 140, 0.9)" : "rgba(40, 44, 50, 0.95)"
            })
        }, "takedo-control-option")))
        return shell(control, row, false)
    }
    const press = (control: Control): HTMLElement => {
        const button = chip(control.label, false, () => {
            send(control, 1)
            button.style.background = "rgba(70, 120, 140, 0.9)"
            setTimeout(() => button.style.background = "rgba(40, 44, 50, 0.95)", 300)
        }, "takedo-control-press")
        const element = shell(control, <div style={{margin: "0.2em 0"}}>{button}</div>, false)
        element.querySelector("[data-role=label]")?.remove()
        return element
    }
    const widgets: Record<Control["widget"], (control: Control) => HTMLElement> = {dial, switch: toggle, choice, button: press}
    const showControls = (agent: string, controls: ReadonlyArray<Control>): void => {
        const box = controlsBox(agent)
        // A dial being dragged stays as it is while it's still on the card; it reports when it's let go, and the card is
        // drawn then. Its control gone (✓, ✗, the job over), the card is drawn at once.
        const dragged = box.querySelector("input:active, [data-dragging=true]")?.closest<HTMLElement>("[data-ref]")?.dataset.ref
        if (dragged !== undefined && controls.some(control => control.ref === dragged)) {held.set(agent, controls); return}
        held.delete(agent)
        // A panel (controls sharing a group): one framed box under its title, in the place of its first control. Each
        // control or panel is one place in the card's roll.
        const drawn: HTMLElement[] = []
        const panels = new Map<string, HTMLElement>()
        for (const control of controls) {
            const element = (widgets[control.widget] ?? dial)(control)
            if (control.group === undefined) {
                element.dataset.rollKey = control.ref
                drawn.push(element)
                continue
            }
            const panel: HTMLElement = panels.get(control.group) ?? <div data-testid="takedo-control-panel" data-group={control.group} data-roll-key={`group:${control.group}`}
                    style={{border: "1px solid #444", borderRadius: "6px", padding: "0.3em 0.4em", display: "flex", flexWrap: "wrap", gap: "0.3em 0.2em",
                        alignItems: "flex-start", justifyContent: "space-around"}}>
                    <div style={{flexBasis: "100%", minWidth: "0", display: "flex", alignItems: "center", fontWeight: "bold"}}>
                        {panelTag(control)}<span style={{opacity: "0.85", marginLeft: "0.3em", overflow: "hidden", textOverflow: "ellipsis",
                        whiteSpace: "nowrap", minWidth: "0", flex: "1 1 auto"}}>{control.group}</span>{panelDone(control)}</div>
                </div> as HTMLElement
            if (!panels.has(control.group)) {
                panels.set(control.group, panel)
                drawn.push(panel)
            }
            panel.append(element)
        }
        // A panel with dials: its switches in a knob's place, the toggle over its name, all on the knobs' row
        // (2026-12-07, the producer: an EQ panel's On switch took a row of its own, and the panel didn't fit its card).
        for (const panel of panels.values()) {
            if (panel.querySelector("[data-widget=dial]") === null) {continue}
            panel.querySelectorAll<HTMLElement>("[data-testid=takedo-control][data-widget=switch]").forEach(element => {
                element.style.flexDirection = "column"
                element.style.flexBasis = "auto"
                element.style.width = "52px"
                element.style.rowGap = "0.25em"
                element.style.marginTop = "0.35em"
                const head = element.querySelector<HTMLElement>("[data-role=head]")
                if (head !== null) {head.style.fontSize = "10px"; head.style.maxWidth = "100%"}
            })
        }
        const roll = rolls.get(agent)!
        const keys = drawn.map(element => element.dataset.rollKey!)
        // New ones to the front, newest first, and shown; the one on show gone, the one now in its place.
        const was = roll.order.indexOf(roll.showing ?? "")
        const fresh = keys.filter(key => !roll.order.includes(key))
        roll.order = [...[...fresh].reverse(), ...roll.order.filter(key => keys.includes(key))]
        fresh.forEach(key => roll.unseen.add(key))
        roll.unseen.forEach(key => {if (!keys.includes(key)) {roll.unseen.delete(key)}})
        if (fresh.length > 0) {roll.showing = roll.order[0]}
        else if (roll.showing === null || !keys.includes(roll.showing)) {roll.showing = roll.order[Math.min(Math.max(0, was), roll.order.length - 1)] ?? null}
        const byKey = new Map(drawn.map(element => [element.dataset.rollKey!, element]))
        roll.stage.replaceChildren(...(controls.length === 0
            ? [<div style={{margin: "auto", opacity: "0.45"}}>no controls</div>]
            : roll.order.map(key => byKey.get(key)!)))
        drawRoll(agent)
    }
    // Each card: the member, its area, what it says it's doing, and the controls it offers the producer. One per
    // roster member from the start; an agent outside the roster gets one when it acts.
    const areas = new Map<string, string>()                 // shown agent → its area, from the roster
    const showCard = (card: MemberCard): void => {
        const agent = shown(card.agent)
        const name = agent === card.agent ? card.name : speaker(agent).replace(/^./, letter => letter.toUpperCase())
        const id = agent.replace(/[^a-z_]/g, "")
        const area = areas.get(agent)
        const lead = agent === "agent:team_lead"
        const color = memberColor(agent)
        const ellipsis = {whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis"}
        // Doing nothing, whether said as "" or "idle" (the Team Lead's).
        if (card.doing.trim().toLowerCase() === "idle") {card = {...card, doing: ""}}
        const element: HTMLElement = (
            <div data-testid={`takedo-card-${id}`} data-agent={agent} data-actual={card.agent} data-idle={String(card.doing === "")}
                 style={{padding: "0.5em", border: "1px solid #444", borderLeft: `3px solid ${color}`, borderRadius: "6px",
                     background: "rgba(22, 25, 29, 0.95)", boxSizing: "border-box", minHeight: "0", minWidth: "0", overflow: "hidden",
                     display: "flex", flexDirection: "column", gridColumn: lead ? "1 / -1" : "auto", order: lead ? "-1" : "0"}}>
                <div style={{display: "flex", alignItems: "baseline", columnGap: "0.4em"}}>
                    <span style={{fontWeight: "bold", color, ...ellipsis}}>{name}</span>
                    <span data-testid="takedo-card-new" style={{display: "none", fontSize: "10px", fontWeight: "bold", padding: "0 6px",
                        borderRadius: "8px", background: color, color: "#101214", whiteSpace: "nowrap"}}/>
                    {card.doing === "" ? <span data-role="idle" style={{marginLeft: "auto", fontSize: "10px", opacity: "0.55"}}>idle</span> : null}
                </div>
                {/* One line under its name, the same height busy or idle (2026-12-07, the producer's screenshots: a panel cut
                    off while its member worked): its area in a few words (before the colon), or what it's doing in its place,
                    the area then in the tooltip. */}
                {area === undefined || card.doing !== "" ? null : <div title={area} style={{fontSize: "11px", opacity: "0.6", ...ellipsis}}>{area.split(":")[0]}</div>}
                <div data-testid="takedo-card-doing" title={card.doing === "" ? "idle" : `${card.doing}${area === undefined ? "" : ` (${area})`}`}
                     style={{fontSize: "11px", display: card.doing === "" ? "none" : "block", ...ellipsis}}>{card.doing || "idle"}</div>
                {controlsBox(agent)}
            </div>
        )
        element.style.setProperty("--takedo-glow", `${color}66`)
        element.onpointerenter = () => seeRoll(agent)
        const existing = cards.querySelector(`[data-agent="${agent}"]`)
        if (existing === null) {cards.append(element)} else {existing.replaceWith(element)}
        markCard(agent)
    }
    const showTeam = (members: ReadonlyArray<TeamMember>): void => {
        members.forEach(({role, name, area}) => {
            const agent: Actor = `agent:${role}`
            areas.set(agent, area)
            const doing = cards.querySelector(`[data-agent="${agent}"] [data-testid=takedo-card-doing]`)?.textContent ?? ""
            showCard({agent, name, doing: doing === "idle" ? "" : doing})
        })
    }
    // Every edit, newest first, with who made it and where it is (waiting for a bar, under way, done, not done), live
    // from the page's adapter, so a wait or a refusal shows instead of silence.
    // Every edit of a session, not the last few (2026-11-26: a session's 56 edits, the first ones gone from the list).
    const MaxActivity = 500
    const stateText = ({status}: Activity): [string, string] => {
        switch (status.state) {
            case "scheduled": return [`waits for ${status.landsAt ?? "its bar"}`, "#d8b45a"]
            case "queued": return ["waits: you're holding a control", "#d8b45a"]
            case "running": return ["under way", "#7fc8f8"]
            case "applied": return ["done", "#7fbf7f"]
            case "dropped": return status.reason === "cancelled" ? ["cancelled", "#999999"] : ["not done: you're holding it", "#e08080"]
            case "failed": return [`not done: ${status.detail ?? status.reason ?? "failed"}`, "#e08080"]
        }
    }
    // Who decided each edit (protocol.ts, Decided): 🐢 a model's turn, 🐇 Jev (a judgment in about 100 ms, code filling
    // it in), ⚡ code alone (a rule). Every edit is carried out by code; the icon is what chose it.
    const decidedBy = ({request}: Activity): [string, string] => {
        const decided = request.decided ?? {by: "model"}
        switch (decided.by) {
            case "jev": return ["🐇", `Jev decided this${decided.ms !== undefined ? ` (${decided.ms} ms)` : ""}, code did it`]
            case "code": return ["⚡", "code decided this, no model"]
            default: return ["🐢", "a model (an agent's turn) decided this"]
        }
    }
    // Outside the inverted columns: the tag inverted as they are, so it looks the same here as on the card.
    const activityTag = (id: string | undefined): HTMLElement | null => {
        const tag = directionTag(id, "small")
        if (tag === null) {return null}
        tag.style.filter = "invert(1) hue-rotate(180deg)"
        tag.style.marginLeft = "0.35em"
        return tag
    }
    const showActivity = (activity: Activity): void => {
        const agent = shown(activity.request.from)
        if (cards.querySelector(`[data-agent="${agent}"]`) === null) {
            showCard({agent: activity.request.from, name: speaker(agent), doing: ""})
        }
        const [text, color] = stateText(activity)
        const row: HTMLElement = (
            <li data-request={activity.request.id} data-state={activity.status.state} data-agent={agent}
                data-decided={activity.request.decided?.by ?? "model"}>
                <span title={decidedBy(activity)[1]} style={{cursor: "default"}}>{decidedBy(activity)[0]}</span>{" "}
                <span style={{color, fontWeight: "bold"}}>●</span> <span style={{color: memberColor(agent)}}>{speaker(agent)}</span>
                {" · "}{activity.label}: <span style={{color}}>{text}</span>{activityTag(activity.request.direction)}
            </li>
        )
        const existing = activityList.querySelector(`[data-request="${activity.request.id}"]`)
        if (existing === null) {activityList.prepend(row)} else {existing.replaceWith(row)}
        while (activityList.children.length > MaxActivity) {activityList.lastElementChild?.remove()}
    }

    lifecycle.own(connection.subscribe(show))
    show(connection.state)
    const overview = OverviewBox(lifecycle, connection, () => handle.adapter)
    lifecycle.own(connection.subscribeMessages(message => {
        if (message.type === "chat") {addLine(message.line)}
        if (message.type === "direction") {showDirection(message.card)}
        if (message.type === "card") {showCard(message.card)}
        if (message.type === "controls") {
            const owners = new Set([...controlBoxes.keys(), ...message.controls.map(control => shown(control.owner))])
            owners.forEach(agent => {
                const own = message.controls.filter(control => shown(control.owner) === agent)
                if (own.length > 0 && cards.querySelector(`[data-agent="${agent}"]`) === null) {
                    showCard({agent: own[0].owner, name: speaker(agent), doing: ""})
                }
                showControls(agent, own)
            })
        }
        if (message.type === "overview") {overview.show(message)}
        if (message.type === "team") {
            team = message.members
            aliases = message.aliases
            composer.refresh()
            showTeam(message.members)
        }
    }))

    // The adapter follows the open project, and the backend hears when one opens or closes (also after reconnecting).
    const projectRuntime = lifecycle.own(new Terminator())
    let opening = crypto.randomUUID()
    const announce = (): void => {
        const name = service.projectProfileService.getValue().mapOr(({meta}) => meta.name, null)
        connection.send(name === null ? {type: "project", open: false} : {type: "project", open: true, name, opening})
        // What happened while the backend was away, then the edits still coming: in that order, so one that landed
        // meanwhile isn't taken for lost.
        connection.flush()
        if (handle.adapter !== null) {connection.send({type: "waiting", requests: handle.adapter.waiting()})}
        connection.send({type: "view", open: visible.getValue()})
        if (gate.mode !== null) {connection.send({type: "mode", mode: gate.mode})}
    }
    lifecycle.own(visible.subscribe(owner => connection.send({type: "view", open: owner.getValue()})))
    lifecycle.own(service.projectProfileService.catchupAndSubscribe(optProfile => {
        projectRuntime.terminate()
        handle.adapter = null
        overview.clear()
        lockChat()
        opening = crypto.randomUUID()
        optProfile.ifSome(({project}) => {
            const adapter = projectRuntime.own(new Adapter(project, connection))
            adapter.setMode(gate.mode)
            projectRuntime.own(adapter.subscribeActivity(showActivity))
            handle.adapter = adapter
        })
        announce()
    }))
    let wasOpen = connection.state.status === "open"
    lifecycle.own(connection.subscribe(state => {
        const open = state.status === "open"
        if (open && !wasOpen) {
            overview.clear()
            announce()
        }
        wasOpen = open
    }))

    const heading = (text: string): HTMLElement => (
        <div style={{fontSize: "10px", letterSpacing: "0.08em", textTransform: "uppercase", opacity: "0.6"}}>{text}</div>
    )
    const column = {display: "flex", flexDirection: "column", rowGap: "0.6em", minHeight: "0", minWidth: "0"}
    // The team and the chat are the view's focus (2026-12-06, the producer: "invert takedo theme ... it should be clear
    // that those are the focus of the UI"): their columns' values inverted, light on the dark view, each member's hue kept.
    const focus = {background: "rgb(22, 25, 29)", filter: "invert(1) hue-rotate(180deg)", borderRadius: "8px", padding: "0.8em"}
    // The Sounds bench (SoundBench: the producer filters, tunes and tags instruments) behind a small link in the activity
    // column, the view's full height for its three columns (2026-12-06, the producer: no Team and Sounds buttons).
    const bench = SoundBench({lifecycle, connection, adapter: () => handle.adapter})
    const link = (testId: string, text: string): HTMLButtonElement => <button data-testid={testId} style={{fontSize: "10px",
        padding: "0", border: "none", background: "transparent", color: "#7fb0c8", cursor: "pointer", textDecoration: "underline"}}>{text}</button>
    const soundsTab = link("takedo-tab-sounds", "Sounds"), teamTab = link("takedo-tab-team", "← Back to the team")
    // The team's column widest, the activity's and chat's narrower (2026-12-07, the producer: a panel of three knobs and a
    // switch didn't fit a card; activity and chat can give some width).
    const teamView: HTMLElement = (
        <div data-testid="takedo-panel"
             style={{flex: "1 0 0", display: "grid", gridTemplateColumns: "minmax(0, 0.8fr) minmax(0, 1.4fr) minmax(0, 0.8fr)",
                 columnGap: "1em", padding: "0.8em 1em 1em", minHeight: "0", fontSize: "13px"}}>
            <div data-testid="takedo-column-activity" style={{...column, overflow: "auto", padding: "0.8em 0"}}>
                <div style={{display: "flex", alignItems: "baseline", justifyContent: "space-between"}}>{heading("Activity")}{soundsTab}</div>
                {status}
                {overview.element}
                {activityList}
            </div>
            <div data-testid="takedo-column-team" style={{...column, ...focus, overflow: "hidden"}}>
                {heading("Team")}
                {cards}
            </div>
            <div data-testid="takedo-column-chat" style={{...column, ...focus}}>
                {heading("Chat")}
                {gate.label}
                {gate.picker}
                {chat}
                {composer.element}
            </div>
        </div>
    )
    const showTab = (sounds: boolean): void => {
        teamView.style.display = sounds ? "none" : "grid"
        bench.element.style.display = sounds ? "flex" : "none"
        back.style.display = sounds ? "flex" : "none"
        bench.show(sounds)
    }
    teamTab.onclick = () => showTab(false)
    soundsTab.onclick = () => showTab(true)
    const back: HTMLElement = <div style={{padding: "0.6em 1em 0"}}>{teamTab}</div>
    showTab(false)
    return (
        <div style={{flex: "1 0 0", display: "flex", flexDirection: "column", minHeight: "0"}}>
            {back}
            {teamView}
            {bench.element}
        </div>
    )
}
