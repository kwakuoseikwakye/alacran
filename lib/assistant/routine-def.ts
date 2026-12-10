import { MAX_MESSAGE_LENGTH } from "@/lib/chat/limits"
import { isSlug, stripControl } from "./basics"

/** A message the assistant sends itself on a schedule. Saved in the assistant-settings file; whether it runs is per computer. */
export type Routine = { id: string; name: string; prompt: string; time: string; days: number[] }
export const MAX_ROUTINES = 5
export const ROUTINE_NAME_MAX = 60
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })

/**
 * Every field except the id, treated as attacker-controlled (a Server Action or a hand-edited settings file).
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
  if (stripControl(prompt) !== prompt) return fail("The message contains characters that can't be saved. Remove them and try again.")
  if (typeof r.time !== "string" || !TIME.test(r.time)) return fail("Pick a time between 00:00 and 23:59.")
  let days = EVERY_DAY
  if (r.days !== undefined) {
    if (!Array.isArray(r.days) || !r.days.length || !r.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) return fail("Pick at least one day.")
    days = [...new Set(r.days as number[])].sort((a, b) => a - b)
  }
  return { ok: true, value: { name, prompt, time: r.time, days } }
}

/** The settings file's `routines:` as the app can use it. Never throws: an entry that doesn't pass is skipped and counted. */
export function parseRoutines(raw: unknown): { routines: Routine[]; skipped: number } {
  if (!Array.isArray(raw)) return { routines: [], skipped: 0 }
  const routines: Routine[] = []
  let skipped = 0
  for (const entry of raw) {
    const id = entry && typeof entry === "object" ? (entry as { id?: unknown }).id : undefined
    const v = checkRoutineFields(entry)
    if (!v.ok || !isSlug(id) || routines.some((r) => r.id === id) || routines.length >= MAX_ROUTINES) skipped++
    else routines.push({ id, ...v.value })
  }
  return { routines, skipped }
}

/** Written by the runner. `claimed` is stamped before an answer starts, so overlapping ticks never fire twice. */
export type RoutineOutcome = "claimed" | "done" | "failed" | "missed" | "skipped"
export type RoutineLastRun = { date: string; chatId?: string; outcome: RoutineOutcome }
