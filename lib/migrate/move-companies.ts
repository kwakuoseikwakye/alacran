import { access, mkdir, realpath, rename as fsRename, stat as fsStat, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { COMPANIES_SUBPATH } from "../branding"
import { getRegisteredCompanies, type RegisteredCompany } from "../companies-registry"
import { defaultExecFile } from "../default-exec-file"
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
}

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
  } catch {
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
    // Real paths on both sides: a symlinked home must still match, and a
    // symlink in ~/Alacran pointing elsewhere is not a folder we created there.
    const realRoot = c.kind === "external" || realOld === null ? null : await realOrNull(from)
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
    if (await hasWorktrees(realRoot, deps)) {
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

/** Re-read, change one entry's rootPath, write via temp file + rename. */
async function rewriteRootPath(id: string, to: string, deps: MoveDeps): Promise<void> {
  const fs = deps.fs ?? realFs
  const companies = await getRegisteredCompanies(deps.registryPath)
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
    if (step.skipped || !step.to) {
      out.push(step)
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
      // that fails the folder is at `to` with a stale registry entry — the one
      // state this can't repair, and the notice says rename-failed for it.
      await fs.rename(to, source).catch(() => {})
      out.push({ id, from, skipped: "rename-failed" })
      continue
    }
    await renameTrustedDir(from, to, deps.claudeConfigPath)
    out.push({ id, from, to })
  }
  return out
}

/**
 * Runs the move once per install: the marker (also the notice Phase B's chat
 * shows) is written LAST, so a crash before it means the next launch re-plans,
 * and a moved company re-plans as `not-under-old-folder`. null = already ran.
 */
export async function runCompanyMoveOnce(deps: MoveDeps, markerPath: string): Promise<MoveOutcome[] | null> {
  const fs = deps.fs ?? realFs
  if (await fs.exists(markerPath)) return null
  const companies = await getRegisteredCompanies(deps.registryPath)
  const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, deps), deps)
  await mkdir(path.dirname(markerPath), { recursive: true })
  const ranAt = (deps.now ?? (() => new Date()))().toISOString()
  await writeFile(markerPath, JSON.stringify({ ranAt, outcomes }, null, 2), "utf-8")
  return outcomes
}

/** The real dependencies, for instrumentation.ts. */
export async function defaultMoveDeps(): Promise<MoveDeps> {
  const { dataPath } = await import("../data-dir")
  const { COMPANY_COMMANDS_DATA_DIR } = await import("../company-commands/paths")
  const { checkRunLockStatus } = await import("../company-commands/run-lock")
  return {
    home: homedir(),
    registryPath: dataPath("companies.json"),
    claudeConfigPath: defaultClaudeConfigPath(),
    exec: defaultExecFile,
    // One run lock per company (run-company-command-impl's dataDir).
    lockHeld: async (id) => (await checkRunLockStatus(path.join(COMPANY_COMMANDS_DATA_DIR, id))).running,
  }
}
