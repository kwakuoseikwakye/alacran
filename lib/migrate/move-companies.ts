import { access, mkdir, readFile, realpath, rename as fsRename, stat as fsStat, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { COMPANIES_SUBPATH } from "../branding"
import { getRegisteredCompanies, type RegisteredCompany } from "../companies-registry"
import { runLockPath } from "../company-commands/run-lock"
import { stripOperatingGuide, type StripResult } from "./strip-operating-guide"
import { GIT_CALL_TIMEOUT_MS, GitTimeoutError, MOVE_STEP_CAP_MS, nonInteractiveExec, withTimeout } from "./git-exec"
import type { ExecFileFn } from "../terminal-launch-command"
import { defaultClaudeConfigPath, renameTrustedDir } from "../trust-company-dir"

/**
 * 1.0 moves the companies the app created under `~/Alacran/<slug>` into
 * `~/.alacran/companies/<slug>`, once, on the first production launch.
 *
 * These are the user's real folders, so every doubt leaves a company where it
 * is: it stays registered and working at its old path, and the notice file
 * names why. Only a plain `rename` is ever attempted — never copy-then-delete,
 * which is how a half-finished move loses data — so a folder on another disk
 * simply stays put (`different-disk`).
 */
export type MoveSkipReason =
  | "not-under-old-folder"
  | "old-folder-is-a-repo"
  | "has-worktrees"
  | "run-in-progress"
  | "target-exists"
  | "different-disk"
  | "rename-failed"
  // A git call (worktree list) didn't answer within its limit. Stays put.
  | "git-timeout"
  // The move step hit its overall cap before reaching this company; no marker
  // is written, so the next launch tries again.
  | "out-of-time"
  // Folder is already at `to` but the registry still says `from`. In a plan it
  // means "finish this"; in a result it means the next launch will.
  | "moved-registry-pending"
export type MoveOutcome = { id: string; from: string; to?: string; skipped?: MoveSkipReason }
export type MoveDeps = {
  home: string
  registryPath: string
  claudeConfigPath: string
  exec: ExecFileFn
  fs?: {
    rename: (from: string, to: string) => Promise<void>
    exists: (p: string) => Promise<boolean>
    stat: (p: string) => Promise<{ isFile(): boolean }>
  }
  lockHeld: (companyId: string) => Promise<boolean>
  now?: () => Date
  /** Per git call, and for the whole awaited move step. Defaults: 15 s and 60 s. */
  limits?: { gitCallMs?: number; moveStepMs?: number }
  clock?: () => number
  /** Set by runCompanyMoveOnce: past this instant, remaining companies are skipped. */
  deadline?: number
  /** Where `{id,from,to}` is recorded before each rename. Default: beside the registry. */
  journalPath?: string
}

type JournalEntry = { id: string; from: string; to: string }
const journalPathOf = (deps: MoveDeps) =>
  deps.journalPath ?? path.join(path.dirname(deps.registryPath), "migration-1.0-journal.json")

async function readJournal(deps: MoveDeps): Promise<JournalEntry[]> {
  try {
    const parsed = JSON.parse(await readFile(journalPathOf(deps), "utf-8"))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const outOfTime = (deps: MoveDeps) => deps.deadline !== undefined && (deps.clock ?? Date.now)() >= deps.deadline

const realFs: NonNullable<MoveDeps["fs"]> = {
  rename: fsRename,
  exists: (p) => access(p).then(() => true, () => false),
  stat: fsStat,
}

const realOrNull = (p: string) => realpath(p).catch(() => null)

async function hasWorktrees(root: string, deps: MoveDeps): Promise<boolean> {
  const fs = deps.fs ?? realFs
  // A `.git` FILE means this folder is itself a linked worktree of some other
  // repo, which records this path; moving it orphans that record.
  const gitStat = await fs.stat(path.join(root, ".git")).catch(() => null)
  if (gitStat?.isFile()) return true
  try {
    const { stdout } = await deps.exec("git", ["-C", root, "worktree", "list", "--porcelain"])
    return stdout.split("\n").filter((l) => l.startsWith("worktree ")).length > 1
  } catch (err) {
    if (err instanceof GitTimeoutError) throw err
    // git can't answer (not installed, odd repo). Linked worktrees store an
    // absolute path to this repo's .git, so fail closed if any are recorded.
    return fs.exists(path.join(root, ".git", "worktrees"))
  }
}

export async function planCompanyMoves(companies: RegisteredCompany[], deps: MoveDeps): Promise<MoveOutcome[]> {
  const fs = deps.fs ?? realFs
  const oldFolder = path.join(deps.home, "Alacran")
  const realOld = await realOrNull(oldFolder)
  const oldIsRepo = realOld !== null && (await fs.exists(path.join(oldFolder, ".git")))

  const plan: MoveOutcome[] = []
  for (const c of companies) {
    const from = c.rootPath
    if (outOfTime(deps)) {
      plan.push({ id: c.id, from, skipped: "out-of-time" })
      continue
    }
    // Real paths on both sides: a symlinked home must still match, and a
    // symlink in ~/Alacran pointing elsewhere is not a folder we created there.
    const realRoot = c.kind === "external" || realOld === null ? null : await realOrNull(from)
    if (realRoot === null && c.kind !== "external" && (await isHalfDone(c, companies, deps))) {
      const to = path.join(deps.home, ...COMPANIES_SUBPATH, path.basename(from))
      plan.push({ id: c.id, from, to, skipped: "moved-registry-pending" })
      continue
    }
    if (realRoot === null || path.dirname(realRoot) !== realOld) {
      plan.push({ id: c.id, from, skipped: "not-under-old-folder" })
      continue
    }
    if (oldIsRepo) {
      // ~/Alacran is itself tracked by git: moving its children would show up
      // as deletions in someone's repo. Leave the whole folder alone.
      plan.push({ id: c.id, from, skipped: "old-folder-is-a-repo" })
      continue
    }
    let worktrees: boolean
    try {
      worktrees = await hasWorktrees(realRoot, deps)
    } catch {
      plan.push({ id: c.id, from, skipped: "git-timeout" })
      continue
    }
    if (worktrees) {
      plan.push({ id: c.id, from, skipped: "has-worktrees" })
      continue
    }
    if (await deps.lockHeld(c.id)) {
      plan.push({ id: c.id, from, skipped: "run-in-progress" })
      continue
    }
    const to = path.join(deps.home, ...COMPANIES_SUBPATH, path.basename(realRoot))
    if (await fs.exists(to)) {
      plan.push({ id: c.id, from, skipped: "target-exists" })
      continue
    }
    plan.push({ id: c.id, from, to })
  }
  return plan
}

/**
 * A previous run renamed the folder and then died (or failed twice) before the
 * registry said so: `from` is gone, it was directly in ~/Alacran,
 * ~/.alacran/companies/<same name> exists, no other company claims it, AND the
 * journal says this run moved exactly that `from` to that `to`. Without the
 * journal entry a same-named folder could be someone else's, and adopting it
 * would also move this company's trust key onto it.
 */
async function isHalfDone(c: RegisteredCompany, companies: RegisteredCompany[], deps: MoveDeps): Promise<boolean> {
  const fs = deps.fs ?? realFs
  const oldFolder = path.join(deps.home, "Alacran")
  const parent = path.dirname(c.rootPath)
  const parentIsOld =
    parent === oldFolder || ((await realOrNull(parent)) ?? parent) === ((await realOrNull(oldFolder)) ?? oldFolder)
  if (!parentIsOld || (await fs.exists(c.rootPath))) return false
  const to = path.join(deps.home, ...COMPANIES_SUBPATH, path.basename(c.rootPath))
  if (!(await fs.exists(to))) return false
  const journal = await readJournal(deps)
  if (!journal.some((e) => e.id === c.id && e.from === c.rootPath && e.to === to)) return false
  const realTo = await realOrNull(to)
  for (const other of companies) {
    if (other.id === c.id) continue
    if (other.rootPath === to || (realTo !== null && (await realOrNull(other.rootPath)) === realTo)) return false
  }
  return true
}

/** Re-read, change one entry's rootPath, write via temp file + rename. */
async function rewriteRootPath(id: string, to: string, deps: MoveDeps): Promise<void> {
  const fs = deps.fs ?? realFs
  const companies = await getRegisteredCompanies(deps.registryPath)
  // getRegisteredCompanies returns [] on a read or parse error; writing that
  // back would unregister every company. Throw into the caller's rollback.
  if (!companies.some((c) => c.id === id)) throw new Error(`company ${id} not in the re-read registry`)
  const next = companies.map((c) => (c.id === id ? { ...c, rootPath: to } : c))
  const tmp = `${deps.registryPath}.move-${process.pid}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(next, null, 2), "utf-8")
    await fs.rename(tmp, deps.registryPath)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
}

export async function applyCompanyMoves(plan: MoveOutcome[], deps: MoveDeps): Promise<MoveOutcome[]> {
  const fs = deps.fs ?? realFs
  const out: MoveOutcome[] = []
  for (const step of plan) {
    if (step.skipped === "moved-registry-pending" && step.to) {
      const { id, from, to } = step
      try {
        await rewriteRootPath(id, to, deps)
      } catch {
        out.push(step)
        continue
      }
      await renameTrustedDir(from, to, deps.claudeConfigPath)
      out.push({ id, from, to })
      continue
    }
    if (step.skipped || !step.to) {
      out.push(step)
      continue
    }
    if (outOfTime(deps)) {
      out.push({ id: step.id, from: step.from, skipped: "out-of-time" })
      continue
    }
    const { id, from, to } = step
    // Checked again here, not just in the plan: rename(2) silently replaces an
    // EMPTY directory on Linux, so a target that appeared since must stop us.
    if (await fs.exists(to)) {
      out.push({ id, from, skipped: "target-exists" })
      continue
    }
    const source = (await realOrNull(from)) ?? from
    try {
      // Recorded BEFORE the rename, so a kill between the two leaves proof that
      // the folder at `to` is the one we moved (isHalfDone requires it).
      const journal = await readJournal(deps)
      await writeJsonAtomic(journalPathOf(deps), [...journal, { id, from, to }])
    } catch {
      out.push({ id, from, skipped: "rename-failed" })
      continue
    }
    try {
      await mkdir(path.dirname(to), { recursive: true })
      await fs.rename(source, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      out.push({ id, from, skipped: code === "EXDEV" ? "different-disk" : "rename-failed" })
      continue
    }
    try {
      await rewriteRootPath(id, to, deps)
    } catch {
      // The registry still says `from`, so put the folder back there. If even
      // that fails, say so with `to`: no marker is written and the next
      // launch's plan finishes the registry half (isHalfDone).
      const back = await fs.rename(to, source).then(() => true, () => false)
      out.push(back ? { id, from, skipped: "rename-failed" } : { id, from, to, skipped: "moved-registry-pending" })
      continue
    }
    await renameTrustedDir(from, to, deps.claudeConfigPath)
    out.push({ id, from, to })
  }
  return out
}

/**
 * The registry, or null when it exists but can't be read or parsed — a
 * transient failure must not be recorded as "nothing to move". Missing is [].
 */
async function readRegistryStrict(registryPath: string): Promise<RegisteredCompany[] | null> {
  let raw: string
  try {
    raw = await readFile(registryPath, "utf-8")
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "ENOENT" ? [] : null
  }
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, JSON.stringify(value, null, 2), "utf-8")
  await fsRename(tmp, file)
}

/**
 * Runs the move once per install: the marker (also the notice Phase B's chat
 * shows) is written LAST, so a crash before it means the next launch re-plans,
 * and a moved company re-plans as `not-under-old-folder`. null = already ran.
 *
 * This is awaited before the server serves (paths must be right before any
 * schedule fires), so every git call is bounded and so is the whole step.
 */
export async function runCompanyMoveOnce(deps: MoveDeps, markerPath: string): Promise<MoveOutcome[] | null> {
  const fs = deps.fs ?? realFs
  if (await fs.exists(markerPath)) return null
  const companies = await readRegistryStrict(deps.registryPath)
  if (companies === null) return [] // unreadable: no marker, try next launch
  const clock = deps.clock ?? Date.now
  const deadline = clock() + (deps.limits?.moveStepMs ?? MOVE_STEP_CAP_MS)
  const gitCallMs = deps.limits?.gitCallMs ?? GIT_CALL_TIMEOUT_MS
  const bounded: MoveDeps = {
    ...deps,
    deadline,
    exec: withTimeout(deps.exec, () => Math.min(gitCallMs, deadline - clock())),
  }
  const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, bounded), bounded)
  // A half-done move must be retried, and the marker would block that; so must
  // anything the time cap cut off.
  if (outcomes.some((o) => o.skipped === "moved-registry-pending" || o.skipped === "out-of-time")) return outcomes
  const ranAt = (deps.now ?? (() => new Date()))().toISOString()
  await writeJsonAtomic(markerPath, { ranAt, outcomes })
  return outcomes
}

export const STRIP_GRACE_MS = 2_000

const RETRY_STRIP: ReadonlySet<StripResult> = new Set(["busy", "commit-failed"])

/**
 * Removes the old operating-guide block from each company's AGENTS.md, after
 * the move marker exists (so at the path the company now lives at) and NOT
 * awaited before the server starts — a commit hook can be slow. Results go into
 * the marker's `guide`, the notice. The first run covers every registered
 * company; later runs retry only `busy`/`commit-failed`, never adding a company
 * registered since. null = nothing to do (or the move hasn't finished yet).
 */
export async function runGuideStripOnce(deps: MoveDeps, markerPath: string): Promise<Record<string, StripResult> | null> {
  let marker: { guide?: Record<string, StripResult> } & Record<string, unknown>
  try {
    marker = JSON.parse(await readFile(markerPath, "utf-8"))
  } catch {
    return null
  }
  const companies = await readRegistryStrict(deps.registryPath)
  if (companies === null) return null
  const guide: Record<string, StripResult> = { ...(marker.guide ?? {}) }
  const todo = companies.filter(
    (c) => c.kind !== "external" && (marker.guide === undefined || RETRY_STRIP.has(guide[c.id]))
  )
  if (marker.guide !== undefined && todo.length === 0) return null
  const gitCallMs = deps.limits?.gitCallMs ?? GIT_CALL_TIMEOUT_MS
  // The inner exec SIGTERMs git at gitCallMs and git then removes its own
  // index.lock. The outer limit waits STRIP_GRACE_MS longer, so the restore's
  // `git reset` never races a still-dying git for that lock.
  const exec = withTimeout(deps.exec, () => gitCallMs + STRIP_GRACE_MS)
  for (const c of todo) guide[c.id] = await stripOperatingGuide(c.rootPath, exec, () => deps.lockHeld(c.id))
  await writeJsonAtomic(markerPath, { ...marker, guide })
  return guide
}

/** The real dependencies, for instrumentation.ts. */
export async function defaultMoveDeps(): Promise<MoveDeps> {
  const { dataPath } = await import("../data-dir")
  const { COMPANY_COMMANDS_DATA_DIR } = await import("../company-commands/paths")
  return {
    home: homedir(),
    registryPath: dataPath("companies.json"),
    claudeConfigPath: defaultClaudeConfigPath(),
    exec: nonInteractiveExec(),
    lockHeld: lockHeldIn(COMPANY_COMMANDS_DATA_DIR),
  }
}

/**
 * One run lock per company (run-company-command-impl's dataDir). ANY lock file
 * counts, stale or not: the pid in it is the old server's, and a detached
 * `claude -p` can outlive that server across the update restart. Skipping a
 * move costs nothing; moving a folder under a live agent does.
 */
export function lockHeldIn(dataRoot: string, fs: Pick<NonNullable<MoveDeps["fs"]>, "exists"> = realFs) {
  return (id: string) => fs.exists(runLockPath(path.join(dataRoot, id)))
}
