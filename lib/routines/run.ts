import { randomUUID } from "node:crypto"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { dataPath } from "@/lib/data-dir"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { localStamp } from "@/lib/schedules/schedules-impl"
import { readAssistantSettings } from "@/lib/assistant/settings"
import type { Routine, RoutineOutcome } from "@/lib/assistant/routine-def"
import { readRoutineState, routineKey, stampRoutineRun } from "@/lib/assistant/routines"
import { FULL_MESSAGE, hasRoom, startChat, type ChatStart, type EngineDeps } from "@/lib/chat-engine/sessions"
import { appendTurn, markChatUnread, type ChatRef } from "@/lib/chat/conversation"

/**
 * The assistant's routines: each ON routine whose time has passed today, on one
 * of its days, runs once as a NEW assistant chat, through startChat
 * unattended — the same session, scope and fences as a typed message, except
 * that anything which would ask the person is refused, since nobody is there.
 *
 * Claim before start: today's last-run stamp is written before the chat or the
 * answer exists, so overlapping ticks can never fire one twice, and a failure is
 * stamped and not retried that day. The runner lock covers only claiming and
 * starting, never the answer.
 *
 * There is no limit on how many a company has (owner, 2026-12-25), so what is
 * due waits its turn: at most MAX_ROUTINES_AT_ONCE answers are being written,
 * and only while a chat slot is free. A routine that has to wait is not stamped;
 * the next minute's tick looks again, however long that takes.
 */
export type RoutineRunDeps = {
  now?: () => Date
  /** The app's data folder: routine state and the runner lock. Chats go in `<dataDir>/chats`. */
  dataDir?: string
  start?: typeof startChat
  /** The chat's own deps; `chat.agents` is also where the runner finds companies. */
  chat?: EngineDeps
  newId?: () => string
  /** Whether a new chat could start answering now (the chat engine's own answer). */
  hasRoom?: typeof hasRoom
}

/** Leaves most chat slots to the person, whatever is due at 8 o'clock. */
export const MAX_ROUTINES_AT_ONCE = 3
/** Later than this past its time on first sight today (the app was closed): missed, not run late. */
export const MISSED_AFTER_MINUTES = 180

const resolve = (deps: RoutineRunDeps) => {
  const dataDir = deps.dataDir ?? dataPath(".")
  return {
    now: deps.now ?? (() => new Date()),
    dataDir,
    chatsDir: deps.chat?.dataDir ?? (deps.dataDir ? path.join(deps.dataDir, "chats") : dataPath("chats")),
    start: deps.start ?? startChat,
    chat: deps.chat ?? {},
    agents: deps.chat?.agents ?? getEffectiveAgents,
    newId: deps.newId ?? randomUUID,
    hasRoom: deps.hasRoom ?? hasRoom,
  }
}
type Deps = ReturnType<typeof resolve>
type Target = { agent: Agent; routine: Routine }

/** Per process, on globalThis: the minute tick and "Run now" are separate bundles. */
type Turns = { /** Keys whose answer is being written. */ running: Set<string>; /** Due and waiting for a slot: key to the day, so a wait is never taken for "the app was closed". */ waiting: Map<string, string> }
const TURNS = Symbol.for("alacran.routineTurns")
const turns = (): Turns => {
  const g = globalThis as typeof globalThis & { [TURNS]?: Turns }
  return (g[TURNS] ??= { running: new Set(), waiting: new Map() })
}
export const _resetRoutinesForTests = () => {
  turns().running.clear()
  turns().waiting.clear()
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** null when another tick or a "Run now" holds it. The file lock records the server's pid, so a crash never wedges it. */
async function takeRunnerLock(d: Deps, tries = 1): Promise<(() => Promise<void>) | null> {
  const lock = path.join(d.dataDir, "routines.lock")
  for (let i = 0; i < tries; i++) {
    if (await acquireLock(lock)) return () => releaseLock(lock)
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 100))
  }
  return null
}

/** Gone, or a folder Alacrán doesn't manage: no routine to run. */
async function findTarget(agents: Agent[], companyId: string, routineId: string): Promise<Target | null> {
  const agent = agents.find((a) => a.id === companyId)
  if (!agent || agent.kind !== "command-set") return null
  const routine = (await readAssistantSettings(agent.rootPath)).routines.find((r) => r.id === routineId)
  return routine ? { agent, routine } : null
}

/**
 * Claim, then a new chat whose first message is the routine's prompt, then the
 * answer. `finished` never rejects: it writes the unread marker and the final
 * stamp however the answer ends, so a failed run still shows up as a chat.
 */
async function runOne(d: Deps, key: string, t: Target, date: string): Promise<{ chatId: string; started: ChatStart; finished: Promise<void> }> {
  const chatId = d.newId()
  const turnId = d.newId()
  const state = { dataDir: d.dataDir }
  const { running, waiting } = turns()
  // Throws before anything ran when the claim can't be recorded: an unrecorded run could fire twice.
  await stampRoutineRun(key, { date, chatId, outcome: "claimed" }, state)
  running.add(key)
  waiting.delete(key)
  const ref: ChatRef = { companyId: t.agent.id, chatId }
  const convo = { dataDir: d.chatsDir }
  const finish = async (outcome: RoutineOutcome) => {
    running.delete(key)
    await markChatUnread(ref, convo).catch(() => {})
    await stampRoutineRun(key, { date, chatId, outcome }, state).catch(() => {})
  }
  let started: ChatStart
  try {
    // Saved first, tagged: startChat finds it as the existing message (its Try-again path) and never adds a second copy.
    await appendTurn(ref, { v: 1, id: turnId, role: "user", text: t.routine.prompt, at: d.now().toISOString(), routine: { id: t.routine.id, name: t.routine.name } }, convo)
    started = await d.start({ ...ref, turnId, text: t.routine.prompt, unattended: true }, { ...d.chat, dataDir: d.chatsDir })
  } catch (err) {
    started = { ok: false, status: 500, message: `Something went wrong starting it (${err instanceof Error ? err.message : String(err)}).` }
  }
  if (!started.ok) {
    const refusal = started
    await appendTurn(
      ref,
      {
        v: 1,
        id: d.newId(),
        role: "assistant",
        replyTo: turnId,
        status: "failed",
        text: "",
        sources: [],
        cards: [],
        failure: { kind: "other", message: `The routine "${t.routine.name}" couldn't run. ${refusal.message}`, detail: `Routine: ${refusal.status}` },
        executorId: "routine",
        at: d.now().toISOString(),
      },
      convo
    ).catch(() => {})
    await finish("failed")
    return { chatId, started, finished: Promise.resolve() }
  }
  const finished = started.done.then(
    (a) => finish(a.status === "finished" ? "done" : "failed"),
    () => finish("failed")
  )
  return { chatId, started, finished }
}

/**
 * On the server's minute tick and at launch (instrumentation.ts). An overlapping call that finds another one
 * starting routines returns at once. Resolves when the answers it started have ended.
 */
export async function runDueRoutines(deps: RoutineRunDeps = {}): Promise<void> {
  const d = resolve(deps)
  const release = await takeRunnerLock(d)
  if (!release) return
  const started: Promise<void>[] = []
  try {
    const stateDeps = { dataDir: d.dataDir }
    const state = await readRoutineState(stateDeps)
    const keys = Object.keys(state.on)
    if (keys.length === 0) return
    // Read once per tick: a tick that crosses midnight stamps the earlier date. Harmless — that run belongs to the
    // day the tick judged it by, and the next tick sees the new date, so no routine is blocked or run twice.
    const now = d.now()
    const { date, time } = localStamp(now)
    const agents = await d.agents()
    const { running, waiting } = turns()
    for (const key of keys) {
      if (state.lastRun[key]?.date === date) continue
      // Switched on (or retimed) after its time today: waits for tomorrow, and nothing is stamped.
      const on = state.on[key]
      if (on !== true && on.skipDate === date) continue
      const [companyId, routineId] = key.split(":")
      const t = await findTarget(agents, companyId, routineId)
      if (!t) {
        await stampRoutineRun(key, { date, outcome: "skipped" }, stateDeps)
        continue
      }
      if (!t.routine.days.includes(now.getDay()) || time < t.routine.time) continue
      if (waiting.get(key) !== date && minutes(time) - minutes(t.routine.time) > MISSED_AFTER_MINUTES) {
        await stampRoutineRun(key, { date, outcome: "missed" }, stateDeps)
        continue
      }
      if (running.size >= MAX_ROUTINES_AT_ONCE || !d.hasRoom({ companyId, chatId: "" })) {
        waiting.set(key, date)
        continue
      }
      try {
        started.push((await runOne(d, key, t, date)).finished)
      } catch {
        // The claim couldn't be written, so nothing ran; the next tick tries again.
      }
    }
  } finally {
    await release()
  }
  await Promise.all(started)
}

/**
 * "Run now": the same claim-first path, ignoring the switch, the time and the
 * day. It counts as today's run, so the scheduled one won't also fire today.
 * Returns once the answer has started. With every chat slot taken it says so and
 * stamps nothing.
 */
export async function runRoutineNow(companyId: string, routineId: string, deps: RoutineRunDeps = {}): Promise<{ ok: true; chatId: string } | { ok: false; message: string; chatId?: string }> {
  const fail = (message: string, chatId?: string) => ({ ok: false as const, message, ...(chatId ? { chatId } : {}) })
  const key = routineKey(companyId, routineId)
  if (!key) return fail("That isn't a routine.")
  const d = resolve(deps)
  let release: (() => Promise<void>) | null
  try {
    release = await takeRunnerLock(d, 20)
  } catch (err) {
    return fail(`Couldn't start the routine: ${err instanceof Error ? err.message.split("\n")[0].replaceAll(d.dataDir, "…").slice(0, 120) : "unknown error"}`)
  }
  if (!release) return fail("Other routines are starting. Try again in a moment.")
  try {
    if (turns().running.has(key)) return fail("That routine is running right now. Try again when it has finished.")
    const t = await findTarget(await d.agents(), companyId, routineId)
    if (!t) return fail("That routine doesn't exist any more, or this folder has no routines.")
    if (!d.hasRoom({ companyId, chatId: "" })) return fail(FULL_MESSAGE)
    const run = await runOne(d, key, t, localStamp(d.now()).date)
    return run.started.ok ? { ok: true, chatId: run.chatId } : fail(`It couldn't run. ${run.started.message}`, run.chatId)
  } catch (err) {
    return fail(`Couldn't run the routine: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await release()
  }
}
