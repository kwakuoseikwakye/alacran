import { randomUUID } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { withFileLock } from "@/lib/os/records/write"
import { COMPANY_ID, MAX_MESSAGE_LENGTH } from "@/lib/chat/conversation"
import { readBot } from "./bots"
import { isBotSlug, stripSoulControl } from "./types"

/** A message a bot sends itself on a schedule (Ruling 3). Saved in bot.yaml; whether it runs is per computer. */
export type Routine = { id: string; name: string; prompt: string; time: string; days: number[] }
export const MAX_ROUTINES = 5
export const ROUTINE_NAME_MAX = 60
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })

/**
 * Every field except the id, treated as attacker-controlled (a Server Action or a hand-edited bot.yaml).
 * `days` absent means every day; present it must be a non-empty subset of 0–6 (0 = Sunday).
 */
export function checkRoutineFields(raw: unknown): { ok: true; value: Omit<Routine, "id"> } | Fail {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return fail("That isn't a routine.")
  const r = raw as Record<string, unknown>
  const name = typeof r.name === "string" ? r.name.trim() : ""
  if (!name) return fail("Give the routine a name.")
  if (name.length > ROUTINE_NAME_MAX) return fail(`Keep the name to ${ROUTINE_NAME_MAX} characters or fewer.`)
  if (/[\u0000-\u001f\u007f]/.test(name)) return fail("The name must be a single line.")
  const prompt = typeof r.prompt === "string" ? r.prompt.trim() : ""
  if (!prompt) return fail("Write the message the routine sends.")
  if (prompt.length > MAX_MESSAGE_LENGTH) return fail(`Keep the message to ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters or fewer.`)
  if (stripSoulControl(prompt) !== prompt) return fail("The message contains characters that can't be saved. Remove them and try again.")
  if (typeof r.time !== "string" || !TIME.test(r.time)) return fail("Pick a time between 00:00 and 23:59.")
  let days = EVERY_DAY
  if (r.days !== undefined) {
    if (!Array.isArray(r.days) || !r.days.length || !r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return fail("Pick at least one day.")
    days = [...new Set(r.days as number[])].sort((a, b) => a - b)
  }
  return { ok: true, value: { name, prompt, time: r.time, days } }
}

/** bot.yaml's `routines:` as the app can use it. Never throws: an entry that doesn't pass is skipped and counted. */
export function parseRoutines(raw: unknown): { routines: Routine[]; skipped: number } {
  if (!Array.isArray(raw)) return { routines: [], skipped: 0 }
  const routines: Routine[] = []
  let skipped = 0
  for (const entry of raw) {
    const id = entry && typeof entry === "object" ? (entry as { id?: unknown }).id : undefined
    const v = checkRoutineFields(entry)
    if (!v.ok || !isBotSlug(id) || routines.some((r) => r.id === id) || routines.length >= MAX_ROUTINES) skipped++
    else routines.push({ id, ...v.value })
  }
  return { routines, skipped }
}

// ---- Per-computer state (Ruling 4): app data, never the repo. Absent = paused. ----

/** Written by the runner (F4). `claimed` is stamped before an answer starts, so overlapping ticks never fire twice. */
export type RoutineOutcome = "claimed" | "done" | "failed" | "missed" | "skipped"
export type RoutineLastRun = { date: string; chatId?: string; outcome: RoutineOutcome }
export type RoutineState = { on: Record<string, true>; lastRun: Record<string, RoutineLastRun> }
type Company = { id: string; rootPath: string; kind: string }
export type RoutineStateDeps = { dataDir?: string; agents?: () => Promise<Company[]> }

export const ROUTINES_ON_FILE = "routines-on.json"
export const ROUTINES_LAST_RUN_FILE = "routines-last-run.json"
const OUTCOMES: ReadonlySet<string> = new Set<RoutineOutcome>(["claimed", "done", "failed", "missed", "skipped"])
const stateFile = (name: string, deps: RoutineStateDeps) => path.join(deps.dataDir ?? dataPath(), name)

/** `<company>:<bot>:<routine>`, or null when any part isn't a shape this app makes (none of them can hold a colon). */
export function routineKey(companyId: string, botSlug: string, routineId: string): string | null {
  return COMPANY_ID.test(companyId) && isBotSlug(botSlug) && isBotSlug(routineId) ? `${companyId}:${botSlug}:${routineId}` : null
}
const isKey = (k: string) => {
  const p = k.split(":")
  return p.length === 3 && routineKey(p[0], p[1], p[2]) === k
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
  for (const [k, v] of Object.entries(await readJsonMap(stateFile(ROUTINES_ON_FILE, deps)))) if (v === true && isKey(k)) on[k] = true
  const lastRun: RoutineState["lastRun"] = {}
  for (const [k, v] of Object.entries(await readJsonMap(stateFile(ROUTINES_LAST_RUN_FILE, deps)))) {
    const r = v as Partial<RoutineLastRun> | null
    if (!isKey(k) || !r || typeof r.date !== "string" || typeof r.outcome !== "string" || !OUTCOMES.has(r.outcome)) continue
    lastRun[k] = { date: r.date, outcome: r.outcome, ...(typeof r.chatId === "string" ? { chatId: r.chatId } : {}) }
  }
  return { on, lastRun }
}

export const isRoutineOn = (state: RoutineState, companyId: string, botSlug: string, routineId: string) => {
  const key = routineKey(companyId, botSlug, routineId)
  return key !== null && state.on[key] === true
}

/** Temp file + rename, owner-only. */
async function writeJsonAtomic(file: string, value: unknown) {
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

/** The one writer of routines-on.json; serialised in-process so two quick toggles can't lose each other. */
async function updateOn(key: string, on: boolean, deps: RoutineStateDeps) {
  const file = stateFile(ROUTINES_ON_FILE, deps)
  await withFileLock(file, async () => {
    const current = (await readRoutineState(deps)).on
    if (on) current[key] = true
    else delete current[key]
    await writeJsonAtomic(file, current)
  })
}

/** Switch a routine on or off on this computer. Only app data changes. Never throws. */
export async function setRoutineOnImpl(companyId: string, botSlug: string, routineId: string, on: boolean, deps: RoutineStateDeps = {}): Promise<{ ok: true } | Fail> {
  try {
    const key = routineKey(companyId, botSlug, routineId)
    if (!key) return fail("That isn't a routine.")
    if (typeof on !== "boolean") return fail("Choose on or off.")
    const company = (await (deps.agents ?? getEffectiveAgents)()).find((a) => a.id === companyId)
    if (!company) return fail(`Company not found: ${companyId}`)
    if (company.kind !== "command-set") return fail("Alacrán doesn't manage this folder, so it has no routines.")
    const bot = await readBot(company.rootPath, botSlug)
    if (!bot) return fail("That bot doesn't exist, or its bot.yaml can't be read.")
    if (!bot.routines.some((r) => r.id === routineId)) return fail("That routine doesn't exist, or can't be read.")
    await updateOn(key, on, deps)
    return { ok: true }
  } catch (err) {
    return fail(`Couldn't change the routine: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Drops a deleted routine's switch. No existence check: the definition is already gone. */
export async function forgetRoutineOn(companyId: string, botSlug: string, routineId: string, deps: RoutineStateDeps = {}) {
  const key = routineKey(companyId, botSlug, routineId)
  if (key) await updateOn(key, false, deps)
}
