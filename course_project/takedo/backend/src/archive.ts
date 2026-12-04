// Packs old session records into one compressed file: sessions/archive/sessions-before-<date>.tar.gz.
// Old means started (a session folder's name) or last written (an agent transcript) before the cutoff, which defaults to
// two days ago. A transcript a project still resumes (named in sessions/notebooks/*.agent.json) stays, so no
// project loses its Team Lead's memory. Notebooks and the agent SDK's own settings are never touched.
// Usage: node src/archive.ts [sessions dir] [YYYY-MM-DD]
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const dir = process.argv[2] ?? "../sessions"
const cutoff = process.argv[3] ?? new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
const before = Date.parse(`${cutoff}T00:00:00Z`)
if (Number.isNaN(before)) throw new Error(`not a date: ${cutoff}`)

const SessionFolder = /^\d{4}-\d{2}-\d{2}T/
const folders = readdirSync(dir).filter(name => SessionFolder.test(name) && name.slice(0, 10) < cutoff)

const resumed = new Set<string>()
const notebooks = join(dir, "notebooks")
if (existsSync(notebooks)) for (const name of readdirSync(notebooks).filter(name => name.endsWith(".agent.json"))) {
  for (const id of readFileSync(join(notebooks, name), "utf8").match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? []) resumed.add(id)
}
const transcripts: string[] = []
const projects = join(dir, "claude", "projects")
if (existsSync(projects)) for (const project of readdirSync(projects)) {
  for (const name of readdirSync(join(projects, project))) {
    const id = name.replace(/\.jsonl$/, "")
    const path = join("claude", "projects", project, name)
    if (resumed.has(id) || statSync(join(dir, path)).mtimeMs >= before) continue
    transcripts.push(path)
  }
}

const paths = [...folders, ...transcripts]
if (paths.length === 0) {
  console.log(`nothing before ${cutoff} to archive`)
  process.exit(0)
}
mkdirSync(join(dir, "archive"), { recursive: true })
const archive = join("archive", `sessions-before-${cutoff}.tar.gz`)
if (existsSync(join(dir, archive))) throw new Error(`${archive} exists already: pick another date`)
const list = join(dir, "archive", `.list-${cutoff}`)
writeFileSync(list, paths.join("\n") + "\n")
execFileSync("tar", ["-czf", archive, "-T", `archive/.list-${cutoff}`], { cwd: dir, stdio: "inherit" })
execFileSync("tar", ["-tzf", archive], { cwd: dir, stdio: "ignore" })
for (const path of paths) rmSync(join(dir, path), { recursive: true, force: true })
rmSync(list)
const size = (statSync(join(dir, archive)).size / 1e6).toFixed(0)
console.log(`archived ${folders.length} session folders and ${transcripts.length} transcripts into sessions/${archive} (${size} MB); kept ${resumed.size} resumed transcripts`)
