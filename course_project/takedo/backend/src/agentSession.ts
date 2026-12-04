import {existsSync} from "node:fs"
import type {Query, SDKMessage, SDKUserMessage} from "@anthropic-ai/claude-agent-sdk"
import type {Actor} from "../../shared/protocol.ts"
import type {WorkerContext} from "./context.ts"

// What the Team Lead (captain.ts) and the workers (utility.ts) share as Agent SDK sessions: the inbox their messages go
// through, reading a turn to its result (logged as the gateway's model calls are), and the folder they run in.

export type Session = { inbox: Inbox, query: Query }

// Messages fed to a session as they come (streaming input), so it stays open between them.
export class Inbox implements AsyncIterable<SDKUserMessage> {
    readonly #waiting: SDKUserMessage[] = []
    #wake: (() => void) | null = null
    #closed = false

    push(text: string): void {
        this.#waiting.push({type: "user", message: {role: "user", content: text}, parent_tool_use_id: null})
        this.#wake?.()
    }

    close(): void {
        this.#closed = true
        this.#wake?.()
    }

    async* [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
        while (true) {
            const next = this.#waiting.shift()
            if (next !== undefined) {
                yield next
                continue
            }
            if (this.#closed) {return}
            await new Promise<void>(resolve => {this.#wake = resolve})
            this.#wake = null
        }
    }
}

// Reads a session's messages up to its turn's result: the model's last words, or an error for a failed turn. Each
// message is shown to `seen` first (a session id to keep, a card to update). The turn is logged as a model call.
export const readResult = async (session: Session, context: Pick<WorkerContext, "gateway" | "modelLog">, job: "captain" | "utility",
                                 agent: Actor, seen: (message: SDKMessage) => void = () => {}): Promise<string> => {
    const {model} = context.gateway.agent(job)
    while (true) {
        const next = await session.query.next()
        if (next.done === true) {throw new Error(`the ${job === "captain" ? "captain's" : "agent's"} session ended`)}
        const message = next.value
        seen(message)
        if (message.type !== "result") {continue}
        const {usage} = message
        context.modelLog()({job, provider: "anthropic", model, ms: message.duration_ms, session: message.session_id,
            inputTokens: usage.input_tokens, outputTokens: usage.output_tokens,
            cacheRead: usage.cache_read_input_tokens, cacheWrite: usage.cache_creation_input_tokens,
            turns: message.num_turns, costUsd: message.total_cost_usd, agent,
            ...(message.subtype === "success" && !message.is_error ? {} : {error: message.subtype === "success"
                ? message.result : `${message.subtype}: ${message.errors.join("; ")}`})})
        if (message.subtype !== "success") {throw new Error(`${message.subtype}: ${message.errors.join("; ")}`)}
        if (message.is_error) {throw new Error(message.result)}
        return message.result
    }
}

// The folder a session runs in: openDAW's source tree, for the agents that read it, else the backend's own.
export const workingDir = (source: string): string => existsSync(source) ? source : process.cwd()
