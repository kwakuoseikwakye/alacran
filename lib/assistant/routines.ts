import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { withFileLock } from "@/lib/os/records/write"
import { localStamp } from "@/lib/schedules/schedules-impl"
import { COMPANY_ID } from "@/lib/chat/conversation"
import { readAssistantSettings } from "./settings"
import { isSlug } from "./basics"
import type { RoutineLastRun, RoutineOutcome } from "./routine-def"

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })

// ---- Per-computer state: app data, never the repo. Absent = paused. ----

export type { RoutineLastRun, RoutineOutcome }
/**
 * On. `skipDate` is the registry scheduler's v84 rule: switched on (or retimed) after today's time has
 * passed, it waits for tomorrow instead of firing at the next tick — nobody asked for a run right now.
 */
export type RoutineOn = true | { skipDate: string }
export type RoutineState = { on: Record<string, RoutineOn>; lastRun: Record<string, RoutineLastRun> }
type Company = { id: string; rootPath: string; kind: string }
export type RoutineStateDeps = { dataDir?: string; agents?: () => Promise<Company[]>; now?: () => Date }

export const ROUTINES_ON_FILE = "routines-on.json"
export const ROUTINES_LAST_RUN_FILE = "routines-last-run.json"
const OUTCOMES: ReadonlySet<string> = new Set<RoutineOutcome>(["claimed", "done", "failed", "missed", "skipped"])
const DATE = /^\d{4}-\d{2}-\d{2}$/
/** One raw routines-on.json value as the app reads it, or undefined when it isn't one. */
function readOn(v: unknown): RoutineOn | undefined {
  if (v === true) return true
  const skipDate = (v as { skipDate?: unknown } | null)?.skipDate
  return typeof skipDate === "string" && DATE.test(skipDate) ? { skipDate } : undefined
}
const stateFile = (name: string, deps: RoutineStateDeps) => path.join(deps.dataDir ?? dataPath(), name)

/**
 * `<company>:<routine>`, or null when either part isn't a shape this app makes (neither can hold a colon).
 * A three-part key from when routines were per bot fails `isKey`, so it reads as paused and is left on disk untouched.
 */
export function routineKey(companyId: string, routineId: string): string | null {
  return COMPANY_ID.test(companyId) && isSlug(routineId) ? `${companyId}:${routineId}` : null
}
const isKey = (k: string) => {
  const p = k.split(":")
  return p.length === 2 && routineKey(p[0], p[1]) === k
}

async function readJsonMap(file: string): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse(await fs.readFile(file, "utf8"))
    return v && typeof v === "object" && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

/** Both files, junk dropped. Never throws. */
export async function readRoutineState(deps: RoutineStateDeps = {}): Promise<RoutineState> {
  const on: RoutineState["on"] = {}
  for (const [k, v] of Object.entries(await readJsonMap(stateFile(ROUTINES_ON_FILE, deps)))) {
    const entry = isKey(k) ? readOn(v) : undefined
    if (entry) on[k] = entry
  }
  const lastRun: RoutineState["lastRun"] = {}
  for (const [k, v] of Object.entries(await readJsonMap(stateFile(ROUTINES_LAST_RUN_FILE, deps)))) {
    const r = v as Partial<RoutineLastRun> | null
    if (!isKey(k) || !r || typeof r.date !== "string" || typeof r.outcome !== "string" || !OUTCOMES.has(r.outcome)) continue
    lastRun[k] = { date: r.date, outcome: r.outcome, ...(typeof r.chatId === "string" ? { chatId: r.chatId } : {}) }
  }
  return { on, lastRun }
}

export const isRoutineOn = (state: RoutineState, companyId: string, routineId: string) => {
  const key = routineKey(companyId, routineId)
  return key !== null && Object.hasOwn(state.on, key)
}

/** What switching on (or retiming) at `now` writes: wait for tomorrow when today's time has already come. */
export function onEntryFor(time: string, now: Date): RoutineOn {
  const stamp = localStamp(now)
  return time <= stamp.time ? { skipDate: stamp.date } : true
}

/** Temp file + rename, owner-only. */
export async function writeJsonAtomic(file: string, value: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" })
    await fs.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

/**
 * The one writer of routines-on.json; serialised in-process so two quick toggles can't lose each other.
 * `next` sees the current entry and returns the new one, false to drop it, or undefined to leave the file alone.
 */
async function updateOn(key: string, next: (current: RoutineOn | undefined) => RoutineOn | false | undefined, deps: RoutineStateDeps) {
  const file = stateFile(ROUTINES_ON_FILE, deps)
  await withFileLock(file, async () => {
    // The raw map, not the parsed state: keys this version doesn't read (old per-bot ones) are left as they are.
    const current = await readJsonMap(file)
    const value = next(readOn(current[key]))
    if (value === undefined) return
    if (value === false) delete current[key]
    else current[key] = value
    await writeJsonAtomic(file, current)
  })
}

/** The one writer of routines-last-run.json (the runner, lib/routines/run.ts). Same lock + atomic write as the switches. */
export async function stampRoutineRun(key: string, run: RoutineLastRun, deps: RoutineStateDeps = {}) {
  const file = stateFile(ROUTINES_LAST_RUN_FILE, deps)
  await withFileLock(file, async () => {
    const current = await readJsonMap(file)
    current[key] = run
    await writeJsonAtomic(file, current)
  })
}

/** Switch a routine on or off on this computer. Only app data changes. Never throws. */
export async function setRoutineOnImpl(companyId: string, routineId: string, on: boolean, deps: RoutineStateDeps = {}): Promise<{ ok: true } | Fail> {
  try {
    const key = routineKey(companyId, routineId)
    if (!key) return fail("That isn't a routine.")
    if (typeof on !== "boolean") return fail("Choose on or off.")
    const company = (await (deps.agents ?? getEffectiveAgents)()).find((a) => a.id === companyId)
    if (!company) return fail(`Company not found: ${companyId}`)
    if (company.kind !== "command-set") return fail("Alacrán doesn't manage this folder, so it has no routines.")
    const routine = (await readAssistantSettings(company.rootPath)).routines.find((r) => r.id === routineId)
    if (!routine) return fail("That routine doesn't exist, or can't be read.")
    const entry = on ? onEntryFor(routine.time, (deps.now ?? (() => new Date()))()) : false
    await updateOn(key, () => entry, deps)
    return { ok: true }
  } catch (err) {
    return fail(`Couldn't change the routine: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Drops a deleted routine's switch. No existence check: the definition is already gone. */
export async function forgetRoutineOn(companyId: string, routineId: string, deps: RoutineStateDeps = {}) {
  const key = routineKey(companyId, routineId)
  if (key) await updateOn(key, () => false, deps)
}

/** A routine retimed while ON on this computer: re-applies the switch-on rule for its new time. Off stays off. */
export async function refreshRoutineOn(companyId: string, routineId: string, time: string, deps: RoutineStateDeps = {}) {
  const key = routineKey(companyId, routineId)
  const now = (deps.now ?? (() => new Date()))()
  if (key) await updateOn(key, (current) => (current === undefined ? undefined : onEntryFor(time, now)), deps)
}
