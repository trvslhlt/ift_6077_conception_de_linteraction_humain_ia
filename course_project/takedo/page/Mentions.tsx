import {createElement} from "@opendaw/lib-jsx"
import type {TeamMember} from "@/takedo_shared/protocol"

// @mentions in the team view: who can be mentioned (the backend's "team" message), mentions styled in chat lines and
// in the input while typing, and an autocomplete list that opens on "@". The input draws its own text; behind it a mirror
// lays out the same text, transparent, to put a highlight under each mention. The input's text was once transparent over
// a mirror drawing it, but the page's stylesheet gave the mirror a lighter weight, so typed text drifted from the caret
// (the producer, 2026-12-07): a mismatch now only moves a highlight. It starts two lines tall and grows with the text
// (up to MaxInputPx, then scrolls), so a long message can be read whole before it's sent (the producer, 2026-12-03).

const MentionStyle = {color: "#7fd", background: "rgba(127, 255, 221, 0.14)", borderRadius: "3px"}
const Token = /@(\w+)/g
const MaxInputPx = 200
const MinInputPx = 60   // two lines of 20 px, the padding and the border

// Text with each @role of a team member as a styled span; other text (and unknown @names) as is.
export const withMentions = (text: string, team: ReadonlyArray<TeamMember>): Array<Node> => {
    const roles = new Set(team.map(member => member.role))
    const nodes: Array<Node> = []
    let last = 0
    for (const match of text.matchAll(Token)) {
        if (!roles.has(match[1])) {continue}
        nodes.push(document.createTextNode(text.slice(last, match.index)))
        nodes.push(<span data-testid="takedo-mention" data-role={match[1]} style={MentionStyle}>{match[0]}</span>)
        last = match.index + match[0].length
    }
    nodes.push(document.createTextNode(text.slice(last)))
    return nodes
}

type Construct = { team: () => ReadonlyArray<TeamMember>, onSend: (text: string) => void }

export const MentionInput = ({team, onSend}: Construct) => {
    const font = {fontFamily: "inherit", fontSize: "15px", fontWeight: "400", lineHeight: "20px", letterSpacing: "normal",
        textRendering: "auto", fontKerning: "normal"}
    const box = {padding: "0.6em 0.75em", border: "1px solid transparent", borderRadius: "4px", boxSizing: "border-box",
        width: "100%", whiteSpace: "pre-wrap", overflowWrap: "break-word", ...font} as const
    const mirror: HTMLElement = (
        <div aria-hidden="true" style={{...box, position: "absolute", inset: "0", overflow: "hidden",
            color: "transparent", pointerEvents: "none"}}/>
    )
    const input: HTMLTextAreaElement = (
        <textarea data-testid="takedo-input" rows={2} placeholder="Message the team (@ to mention someone)"
               autocomplete="off" spellcheck={false}
               style={{...box, display: "block", position: "relative", background: "transparent", color: "inherit",
                   minHeight: `${MinInputPx}px`, border: "1px solid #444", resize: "none", overflowY: "hidden"}}/>
    )
    const list: HTMLElement = (
        <ul data-testid="takedo-mention-list" role="listbox"
            style={{position: "absolute", bottom: "calc(100% + 4px)", left: "0", margin: "0", padding: "4px 0",
                listStyle: "none", minWidth: "220px", background: "#1d2126", border: "1px solid #444",
                borderRadius: "6px", boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)", display: "none", zIndex: "1"}}/>
    )
    const element: HTMLElement = (
        <div style={{position: "relative", background: "#101214", borderRadius: "4px"}}>{mirror}{input}{list}</div>
    )
    let matches: ReadonlyArray<TeamMember> = []
    let selected = 0

    const render = (): void => {
        // Hidden (the chat locked until a mode is picked), it has no layout to measure: a ResizeObserver renders it once shown.
        if (input.clientWidth === 0) {return}
        mirror.replaceChildren(...withMentions(input.value, team()), document.createTextNode("\u200b"))
        mirror.querySelectorAll("span").forEach(span => span.style.color = "transparent")
        input.style.height = "auto"
        const height = Math.max(MinInputPx, Math.min(input.scrollHeight + 2, MaxInputPx))
        input.style.height = `${height}px`
        input.style.overflowY = input.scrollHeight + 2 > MaxInputPx ? "auto" : "hidden"
        mirror.scrollTop = input.scrollTop
    }
    // The "@partial" just before the caret, if the caret is in one.
    const partial = (): { start: number, text: string } | null => {
        const before = input.value.slice(0, input.selectionStart ?? input.value.length)
        const match = /(^|\s)@(\w*)$/.exec(before)
        return match === null ? null : {start: before.length - match[2].length - 1, text: match[2].toLowerCase()}
    }
    const close = (): void => {
        matches = []
        list.style.display = "none"
    }
    const show = (): void => {
        list.replaceChildren(...matches.map((member, index) => {
            const item: HTMLElement = (
                <li data-testid="takedo-mention-option" data-role={member.role} role="option"
                    style={{padding: "4px 10px", cursor: "pointer", background: index === selected ? "#2a3a40" : "transparent"}}>
                    <span style={MentionStyle}>@{member.role}</span>
                    <div style={{fontSize: "10px", opacity: "0.7", whiteSpace: "normal"}}>{member.area}</div>
                </li>
            )
            item.onmousedown = (event: MouseEvent) => {
                event.preventDefault()
                accept(member)
            }
            return item
        }))
        list.style.display = matches.length === 0 ? "none" : "block"
    }
    const update = (): void => {
        render()
        const current = partial()
        if (current === null) {return close()}
        matches = team().filter(member => member.role.startsWith(current.text)
            || member.name.toLowerCase().includes(current.text))
        selected = Math.min(selected, Math.max(0, matches.length - 1))
        show()
    }
    const accept = (member: TeamMember): void => {
        const current = partial()
        if (current === null) {return}
        const caret = input.selectionStart ?? input.value.length
        const after = input.value.slice(caret).replace(/^\w*/, "")
        const inserted = `@${member.role} `
        input.value = input.value.slice(0, current.start) + inserted + after.replace(/^\s/, "")
        const position = current.start + inserted.length
        input.setSelectionRange(position, position)
        close()
        render()
    }

    // Shown, or its width changed (the text wraps differently): lay it out again.
    let width = 0
    new ResizeObserver(() => {
        if (input.clientWidth === width) {return}
        width = input.clientWidth
        render()
    }).observe(input)
    input.oninput = update
    input.onclick = update
    input.onscroll = () => mirror.scrollTop = input.scrollTop
    input.onblur = close
    input.onkeydown = (event: KeyboardEvent) => {
        if (matches.length > 0) {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault()
                selected = (selected + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length
                return show()
            }
            if (event.key === "Tab" || event.key === "Enter") {
                event.preventDefault()
                return accept(matches[selected])
            }
            if (event.key === "Escape") {
                event.preventDefault()
                return close()
            }
        }
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault()
            if (input.value.trim() === "") {return}
            onSend(input.value.trim())
            input.value = ""
            render()
        }
    }
    input.onkeyup = (event: KeyboardEvent) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {update()}
    }
    return {element, input, refresh: render}
}
