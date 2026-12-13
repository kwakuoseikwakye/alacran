import { randomUUID } from "node:crypto"
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises"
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

export async function writeRun(run: TeamRun, deps: StoreDeps = {}): Promise<void> {
  const dir = runDir(run.companyId, run.id, deps)
  await mkdir(dir, { recursive: true })
  // Unique per write: the run's loop and a route action can write the same run at once.
  const tmp = path.join(dir, `run.json.${randomUUID()}.tmp`)
  await writeFile(tmp, JSON.stringify(run), { mode: 0o600 })
  await rename(tmp, path.join(dir, "run.json"))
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
