import {createElement} from "@opendaw/lib-jsx"
import {DefaultObservableValue, Lifecycle} from "@opendaw/lib-std"
import {IconSymbol} from "@opendaw/studio-enums"
import {Icon} from "@/ui/components/Icon"
import type {StudioService} from "@/service/StudioService"
import {TakeDoPanel} from "./TakeDoPanel"

// Floats above the whole studio, outside openDAW's layout: a robot button that opens and closes TakeDo's team view, with
// a small button on each of its corners that moves it to that corner of the window. The team view covers everything
// below openDAW's header (its navigation and transport row, still in reach), the robot on top of it (2026-12-06, the
// producer). The robot's values are inverted, light on the dark studio, to stand apart from openDAW's own controls. The
// corner survives reloads (localStorage, per browser); the view starts closed.

type Construct = { lifecycle: Lifecycle, service: StudioService }
type Vertical = "top" | "bottom"
type Horizontal = "left" | "right"
type Corner = `${Vertical}-${Horizontal}`
type State = { corner: Corner, open: boolean }

const Corners: ReadonlyArray<Corner> = ["top-left", "top-right", "bottom-left", "bottom-right"]
const Arrows: Record<Corner, string> = {"top-left": "↖", "top-right": "↗", "bottom-left": "↙", "bottom-right": "↘"}
// The robot's distance from the view's edges (the top one below openDAW's header).
const Inset: Record<Vertical | Horizontal, number> = {top: 12, bottom: 16, left: 16, right: 16}
const WidgetSize = 64
// Above openDAW's own layers: its chat overlay (5000) and its clip header's resizer (9999), which took the clicks in
// the view's top left once the view covered the timeline.
const ZIndex = "10000"
const RobotZIndex = "10001"
// Where openDAW's header (navigation and transport) ends, measured: 40 px until it's there.
const headerBottom = (): number => {
    const header = document.querySelector("header[data-app-header]")
    const bottom = header === null ? 0 : header.getBoundingClientRect().bottom
    return bottom > 0 ? Math.round(bottom) : 40
}
const StorageKey = "takedo-view"

const load = (): State => {
    try {
        const stored = JSON.parse(localStorage.getItem(StorageKey) ?? "null")
        // Always closed on load: the studio comes first; the robot button opens the view.
        if (Corners.includes(stored?.corner)) {return {corner: stored.corner, open: false}}
    } catch {/* no storage: defaults */}
    return {corner: "bottom-right", open: false}
}

const save = (state: State): void => {
    try {localStorage.setItem(StorageKey, JSON.stringify(state))} catch {/* no storage: not remembered */}
}

const sides = (corner: Corner) => corner.split("-") as [Vertical, Horizontal]

const place = (element: HTMLElement, corner: Corner, top: number): void => {
    const [vertical, horizontal] = sides(corner)
    Object.assign(element.style, {top: "", bottom: "", left: "", right: ""})
    element.style[vertical] = `${Inset[vertical] + (vertical === "top" ? top : 0)}px`
    element.style[horizontal] = `${Inset[horizontal]}px`
}

// The view covers the window below openDAW's header, edge to edge; the robot sits on top of it.
const fill = (element: HTMLElement, top: number): void => {
    Object.assign(element.style, {top: `${top}px`, bottom: "0", left: "0", right: "0"})
}

export const TakeDoOverlay = ({lifecycle, service}: Construct): HTMLElement => {
    const state = load()
    const visible = lifecycle.own(new DefaultObservableValue<boolean>(state.open))
    const robot: HTMLButtonElement = (
        <button data-testid="takedo-toggle" title="TakeDo"
                style={{
                    width: "100%", height: "100%", borderRadius: "50%", cursor: "pointer", fontSize: "30px",
                    display: "flex", alignItems: "center", justifyContent: "center", padding: "0",
                    background: "#e4e9ec", color: "#16191d", boxShadow: "0 4px 16px rgba(0, 0, 0, 0.6)"
                }}>
            <Icon symbol={IconSymbol.Robot} style={{width: "1em", height: "1em"}}/>
        </button>
    )
    const moveButtons = Corners.map(corner => {
        const [vertical, horizontal] = sides(corner)
        const button: HTMLButtonElement = (
            <button data-testid={`takedo-move-${corner}`} title={`Move to ${corner.replace("-", " ")}`}
                    style={{
                        position: "absolute", [vertical]: "-6px", [horizontal]: "-6px",
                        width: "20px", height: "20px", padding: "0", borderRadius: "50%", cursor: "pointer",
                        fontSize: "12px", lineHeight: "18px", background: "#d5dce0", color: "#16191d",
                        border: "1px solid #9aa4aa"
                    }}>{Arrows[corner]}</button>
        )
        button.onclick = () => {
            state.corner = corner
            update()
        }
        return button
    })
    const widget: HTMLElement = (
        <div data-testid="takedo-widget"
             style={{position: "fixed", zIndex: RobotZIndex, width: `${WidgetSize}px`, height: `${WidgetSize}px`}}>
            {robot}
            {moveButtons}
        </div>
    )
    const view: HTMLElement = (
        <div data-testid="takedo-view"
             style={{
                 position: "fixed", zIndex: ZIndex, flexDirection: "column",
                 background: "rgb(22, 25, 29)", borderTop: "1px solid #444", color: "#cfd8dc"
             }}>
            <TakeDoPanel lifecycle={lifecycle} service={service} visible={visible}/>
        </div>
    )
    robot.onclick = () => {
        state.open = !state.open
        update()
    }
    const update = (): void => {
        const top = headerBottom()
        place(widget, state.corner, top)
        fill(view, top)
        view.style.display = state.open ? "flex" : "none"
        visible.setValue(state.open)
        robot.style.border = state.open ? "3px solid #0e8f7c" : "2px solid #9aa4aa"
        moveButtons.forEach((button, index) =>
            button.style.visibility = Corners[index] === state.corner ? "hidden" : "visible")
        save(state)
    }
    update()
    // The header's height can change (a resize, fonts loading, a route that hides it): placed again when it does.
    const resized = () => update()
    window.addEventListener("resize", resized)
    const header = document.querySelector("header[data-app-header]")
    const observer = header === null ? null : new ResizeObserver(resized)
    if (header !== null) {observer?.observe(header)}
    lifecycle.own({terminate: () => {
        window.removeEventListener("resize", resized)
        observer?.disconnect()
    }})
    return (<div style={{display: "contents"}}>{widget}{view}</div>)
}
