import type {Catalog} from "./catalog.ts"
import type {Coordinator} from "./coordinator.ts"
import type {Captain} from "./captain.ts"
import type {SessionLog} from "./sessionLog.ts"
import type {LlmMember} from "./members.ts"
import type {Knowledge} from "./knowledge.ts"
import {type Anchor, type Direction, type Piece, pieceLine} from "./board.ts"
import {Utility} from "./utility.ts"

// The Team Lead's pieces of work (jobs): each to a fresh worker (the utility in job mode) running at once, its timed
// edits sent from the direction's anchor, its report (and edits failing later) told to the Team Lead together.

const ReportWaitMs = 6000                  // how long a job's report waits for its staged edits to land or fail

// What the jobs need of the Coordinator beyond its public surface.
export type JobsHost = {
    team: ReadonlyArray<LlmMember>
    catalog: Catalog
    source: string
    knowledge: Knowledge | null
    captain: Captain
    log: SessionLog
}

type Report = { kind: "job_finished" | "job_failed" | "job_failed_later", text: string, direction?: Direction }

export class Jobs {
    readonly #c: Coordinator
    readonly #host: JobsHost
    readonly #workers = new Set<Utility>()                          // workers on a job now, closed with the session
    // Job reports not yet told to the captain, and whether a turn to tell it is queued (several are told together).
    readonly #reports: Report[] = []
    #reporting = false
    readonly changedBy = new Set<string>()      // jobs with an edit applied (board.ts, sameAs)

    constructor(coordinator: Coordinator, host: JobsHost) {
        this.#c = coordinator
        this.#host = host
    }

    // The team's sessions end: workers on a job stop with them.
    close(): void {
        this.#workers.forEach(worker => worker.close())
        this.#workers.clear()
    }

    // Hands a piece of a direction to a fresh worker (the utility in job mode), which runs at once, alongside any
    // others; its timed steps join the direction's plan from the same anchor. Its report goes to the captain.
    assign(direction: Direction, anchor: Anchor | null, task: Piece): string {
        const piece = pieceLine(task)
        const same = this.#c.board.sameAs(direction.id, task)
        if (same !== undefined) {
            return `Not started: ${same.id} ${same.state === "running" ? "is making" : "made"} this change (${same.piece})` +
                `${same.summary !== undefined ? `; it reported: ${same.summary}` : ""}. Its edits are its own: a second job would add ` +
                "a second part on top. To change what it made, give a piece on the track it made (its ref from the project), saying what to change."
        }
        const job = this.#c.board.job(direction.id, piece, task)
        const worker = new Utility(this.#host.team, this.#host.catalog, this.#host.source, this.#host.knowledge, task.member ?? null)
        this.#workers.add(worker)
        void (async () => {
            const snapshot = await this.#c.snapshot()
            if (snapshot === null) {throw new Error("no project is open")}
            return worker.job(this.#c, {id: job.id, piece, task, message: direction.text, direction, anchor}, snapshot)
                .finally(() => this.#workers.delete(worker))
        })().then(async report => {
            this.#c.board.jobDone(job.id, "done", report, this.changedBy.has(job.id) || this.#c.board.staged(direction.id).some(step => step.job === job.id))
            // Its staged edits go out now; the report waits a little for them, so it carries what was refused (2026-12-03,
            // session bd682b90: 32 crush jumps refused at once, and the Team Lead, told only the worker's "staged 32 jumps",
            // said they were in). Ones landing bars later are reported if they fail (jobLate).
            const sent = await this.#sendJob(worker, direction, anchor, job.id)
            if (sent !== null) {await Promise.race([sent.settled, new Promise(resolve => setTimeout(resolve, ReportWaitMs))])}
            const failed = sent?.late.splice(0).map(line => line.replace(/\.+$/, "")) ?? []
            this.#report({kind: "job_finished", text: `${job.id} (${piece}): ${report}` +
                (failed.length > 0 ? `\nNOT DONE, after it reported (say so; don't call these done): ${failed.join("; ")}` : ""), direction})
        }, async error => {
            this.#c.board.jobDone(job.id, "failed", String(error))
            await this.#sendJob(worker, direction, anchor, job.id)
            this.#report({kind: "job_failed", text: `${job.id} (${piece}): stopped with an error: ${String(error)}`, direction})
        }).catch(error => this.#host.log.write("board", {event: "job_report_failed", job: job.id, error: String(error)}))
        return `Started ${job.id}. Its report comes back as job_finished.`
    }

    // A job's part goes out as soon as it's planned, from the direction's anchor (moved past the playhead by whole loop
    // passes, so a part planned late keeps its own order and spacing). Parts aren't in lockstep: waiting for the
    // slowest held a whole plan back 2 minutes in one session (2026-11-23), and the producer chose speed.
    async #sendJob(worker: Utility, direction: Direction, anchor: Anchor | null, job: string): Promise<{ settled: Promise<unknown>, late: string[] } | null> {
        if (!this.#c.board.staged(direction.id).some(step => step.job === job)) {return null}
        return worker.send(this.#c, direction, anchor, job).catch(error => {
            this.#host.log.write("board", {event: "send_failed", error: String(error)})
            return null
        })
    }

    // A job's edits (or a direction's sent plan's: id null) that failed after the job reported.
    jobLate(id: string | null, text: string, direction?: Direction): void {
        const job = id === null ? undefined : this.#c.board.jobOf(id)
        this.#report({kind: "job_failed_later", text: `${id ?? "the plan"}: failed after planning: ${text}`,
            direction: direction ?? (job === undefined ? undefined : this.#c.board.directionOf(job.direction))})
    }

    // Job reports reach the captain together, in one turn built when its time comes.
    #report(report: Report): void {
        const captain = this.#host.captain
        this.#reports.push(report)
        if (this.#reporting) {return}
        this.#reporting = true
        captain.later(this.#c, async () => {
            this.#reporting = false
            const reports = this.#reports.splice(0)
            const snapshot = reports.length === 0 ? null : await this.#c.snapshot()
            if (snapshot === null) {return null}
            const kind = reports.some(report => report.kind !== "job_finished") ? reports.find(report => report.kind !== "job_finished")!.kind : "job_finished"
            return {turn: {kind, text: reports.map(report => report.text).join("\n"), direction: reports[0].direction}, snapshot}
        }).catch(error => this.#c.say("agent:team_lead", `Something went wrong: ${String(error)}`))
    }
}
