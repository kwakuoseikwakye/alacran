import { randomUUID } from "node:crypto"
import { appendFile, mkdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises"
import path from "node:path"
import { COMPANY_ID } from "@/lib/chat/conversation"
import { TURN_ID, type ChatTurn } from "@/lib/chat/thread"
import { dataPath } from "@/lib/data-dir"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { TERMINAL, type TeamRun, type TeamStatus } from "./types"

export type StoreDeps = { dataDir?: string }

const root = (deps: StoreDeps) => deps.dataDir ?? dataPath("team-runs")
const companyDir = (companyId: string, deps: StoreDeps) => {
  if (!COMPANY_ID.test(companyId)) throw new Error("Not a company this app keeps.")
  return path.join(root(deps), companyId)
}
const checkId = (id: string) => { if (!TURN_ID.test(id)) throw new Error("Not an id this app keeps.") }

export const runDir = (companyId: string, runId: string, deps: StoreDeps = {}) => {
  checkId(runId)
  return path.join(companyDir(companyId, deps), runId)
}
export const isTerminal = (s: TeamStatus) => TERMINAL.includes(s)

/** A whole file or none: written beside it, then renamed over it. */
async function writeAtomic(dir: string, name: string, data: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  // Unique per write: the run's loop and a route action can write the same run at once.
  const tmp = path.join(dir, `${name}.${randomUUID()}.tmp`)
  await writeFile(tmp, data, { mode: 0o600 })
  await rename(tmp, path.join(dir, name))
}

export async function writeRun(run: TeamRun, deps: StoreDeps = {}): Promise<void> {
  await writeAtomic(runDir(run.companyId, run.id, deps), "run.json", JSON.stringify(run))
}

/**
 * The folder as a builder turn found it, kept until the turn's changes are in run.json: a quit mid-turn then still
 * knows what that turn changed (readRun's recovery).
 */
const TURN_BEFORE = "turn-before.json"
export async function writeTurnBefore(companyId: string, runId: string, state: Map<string, string | null>, deps: StoreDeps = {}): Promise<void> {
  await writeAtomic(runDir(companyId, runId, deps), TURN_BEFORE, JSON.stringify([...state.entries()]))
}
/** Null when there is none (or it can't be read: nothing to recover from). */
export async function readTurnBefore(companyId: string, runId: string, deps: StoreDeps = {}): Promise<Map<string, string | null> | null> {
  try {
    const raw = JSON.parse(await readFile(path.join(runDir(companyId, runId, deps), TURN_BEFORE), "utf-8"))
    return Array.isArray(raw) ? new Map(raw as [string, string | null][]) : null
  } catch {
    return null
  }
}
/** While the turn runs its file is touched every few seconds, so a recovery knows when the app was last alive. */
export async function touchTurnBefore(companyId: string, runId: string, at: Date, deps: StoreDeps = {}): Promise<void> {
  await utimes(path.join(runDir(companyId, runId, deps), TURN_BEFORE), at, at)
}
/** When the app last touched the turn's file (its last sign of life mid-turn). Null when there is none. */
export async function turnBeforeAliveAt(companyId: string, runId: string, deps: StoreDeps = {}): Promise<Date | null> {
  return stat(path.join(runDir(companyId, runId, deps), TURN_BEFORE)).then((s) => s.mtime, () => null)
}
export async function clearTurnBefore(companyId: string, runId: string, deps: StoreDeps = {}): Promise<void> {
  await rm(path.join(runDir(companyId, runId, deps), TURN_BEFORE), { force: true })
}

export async function loadRun(companyId: string, runId: string, deps: StoreDeps = {}): Promise<TeamRun | null> {
  try {
    return JSON.parse(await readFile(path.join(runDir(companyId, runId, deps), "run.json"), "utf-8")) as TeamRun
  } catch {
    return null
  }
}

export async function appendRoleTurn(companyId: string, runId: string, chatId: string, turn: ChatTurn, deps: StoreDeps = {}): Promise<void> {
  checkId(chatId)
  const dir = path.join(runDir(companyId, runId, deps), "turns")
  await mkdir(dir, { recursive: true })
  await appendFile(path.join(dir, `${chatId}.jsonl`), JSON.stringify(turn) + "\n", { encoding: "utf-8", mode: 0o600 })
}

const lockFile = (companyId: string, deps: StoreDeps) => path.join(companyDir(companyId, deps), "active.lock")
export async function takeCompanyLock(companyId: string, deps: StoreDeps = {}): Promise<boolean> {
  await mkdir(companyDir(companyId, deps), { recursive: true })
  return acquireLock(lockFile(companyId, deps))
}
export async function releaseCompanyLock(companyId: string, deps: StoreDeps = {}): Promise<void> {
  await mkdir(companyDir(companyId, deps), { recursive: true })
  await releaseLock(lockFile(companyId, deps))
}
