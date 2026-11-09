import { randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { acquireLock, releaseLock } from "@/lib/file-lock"

export type ToolActionStatus = "pending" | "running" | "done" | "failed" | "discarded"
export type ToolAction = {
  id: string
  botSlug: string
  chatId: string
  toolId: string
  name: string
  arguments: Record<string, unknown>
  summary: string
  /** Drafted in an answer that may have read text from outside the company. */
  outside?: boolean
  createdAt: string
  status: ToolActionStatus
  /** When it went to `running`. */
  startedAt?: string
  result?: string
}
type Store = { v: 1; actions: ToolAction[] }

export type ActionStoreDeps = {
  dir?: string
  now?: () => Date
  newId?: () => string
  sleep?: (ms: number) => Promise<void>
}

/** A run that has been "running" this long never finished (the app quit mid-call). It is shown as failed and never re-run. */
export const STALE_RUNNING_MS = 10 * 60_000
const KEPT_DECIDED = 50
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const STATUSES = ["pending", "running", "done", "failed", "discarded"]
export const DIDNT_FINISH = "Didn't finish. Check the app yourself before asking for it again; it won't run again on its own."

const d = (deps: ActionStoreDeps) => ({
  dir: deps.dir ?? dataPath("tool-actions"),
  now: deps.now ?? (() => new Date()),
  newId: deps.newId ?? randomUUID,
  sleep: deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
})

function parse(raw: string): Store | null {
  try {
    const o = JSON.parse(raw) as Store
    if (o?.v !== 1 || !Array.isArray(o.actions)) return null
    return { v: 1, actions: o.actions.filter((a) => a && typeof a.id === "string" && typeof a.toolId === "string" && STATUSES.includes(a.status) && a.arguments && typeof a.arguments === "object") }
  } catch {
    return null
  }
}

async function load(file: string, newId: () => string): Promise<Store> {
  let raw: string
  try {
    raw = await readFile(file, "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { v: 1, actions: [] }
    throw err
  }
  const store = parse(raw)
  if (store) return store
  // Never overwrite a file we can't read: move it aside.
  await rename(file, `${file}.unreadable-${newId()}`)
  return { v: 1, actions: [] }
}

/** Runs `fn` on the company's store under a file lock and writes the result back (0600, temp + rename). Null when busy or the id is unsafe. */
async function mutate<T>(companyId: string, deps: ActionStoreDeps, fn: (actions: ToolAction[]) => T): Promise<T | null> {
  if (!SAFE_ID.test(companyId)) return null
  const x = d(deps)
  await mkdir(x.dir, { recursive: true, mode: 0o700 })
  const lock = path.join(x.dir, `.${companyId}.lock`)
  let held = false
  for (let i = 0; i < 30 && !(held = await acquireLock(lock)); i++) await x.sleep(100)
  if (!held) return null
  try {
    const file = path.join(x.dir, `${companyId}.json`)
    const store = await load(file, x.newId)
    const out = fn(store.actions)
    const decided = store.actions.filter((a) => a.status !== "pending" && a.status !== "running").slice(-KEPT_DECIDED)
    const keep = new Set([...store.actions.filter((a) => a.status === "pending" || a.status === "running"), ...decided])
    const tmp = `${file}.${x.newId()}.tmp`
    await writeFile(tmp, JSON.stringify({ v: 1, actions: store.actions.filter((a) => keep.has(a)) }), { mode: 0o600 })
    await chmod(tmp, 0o600)
    await rename(tmp, file)
    return out
  } finally {
    await releaseLock(lock)
  }
}

/** A `running` older than STALE_RUNNING_MS reads as failed. Display only; it is never re-run. */
function view(a: ToolAction, now: Date): ToolAction {
  if (a.status === "running" && now.getTime() - Date.parse(a.startedAt ?? a.createdAt) > STALE_RUNNING_MS) return { ...a, status: "failed", result: DIDNT_FINISH }
  return a
}

export async function listToolActions(companyId: string, deps: ActionStoreDeps = {}): Promise<ToolAction[]> {
  if (!SAFE_ID.test(companyId)) return []
  const x = d(deps)
  try {
    const store = parse(await readFile(path.join(x.dir, `${companyId}.json`), "utf-8"))
    return (store?.actions ?? []).map((a) => view(a, x.now()))
  } catch {
    return []
  }
}

export async function addToolAction(
  companyId: string,
  draft: Pick<ToolAction, "botSlug" | "chatId" | "toolId" | "name" | "arguments" | "summary"> & { outside?: boolean },
  deps: ActionStoreDeps = {}
): Promise<ToolAction | null> {
  const x = d(deps)
  const action: ToolAction = { id: x.newId(), ...draft, createdAt: x.now().toISOString(), status: "pending" }
  const ok = await mutate(companyId, deps, (list) => {
    list.push(action)
    return true
  })
  return ok ? action : null
}

/**
 * Moves one action's status under the lock. `from` makes it a compare-and-set: it only changes when the action is
 * in one of those states (stale `running` counts as failed), and returns what it found either way.
 */
export async function transitionToolAction(
  companyId: string,
  id: string,
  from: ToolActionStatus[],
  patch: Partial<Pick<ToolAction, "status" | "result" | "startedAt">>,
  deps: ActionStoreDeps = {}
): Promise<{ changed: boolean; found: ToolAction | null } | null> {
  const x = d(deps)
  return mutate(companyId, deps, (list) => {
    const i = list.findIndex((a) => a.id === id)
    if (i < 0) return { changed: false, found: null }
    const seen = view(list[i], x.now())
    if (!from.includes(seen.status)) return { changed: false, found: seen }
    list[i] = { ...list[i], ...patch }
    return { changed: true, found: list[i] }
  })
}
