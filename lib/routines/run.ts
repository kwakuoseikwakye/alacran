import { randomUUID } from "node:crypto"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { dataPath } from "@/lib/data-dir"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { localStamp } from "@/lib/schedules/schedules-impl"
import { readBot, type BotDef } from "@/lib/bots/bots"
import type { Routine } from "@/lib/bots/routine-def"
import { readRoutineState, routineKey, stampRoutineRun, type RoutineOutcome } from "@/lib/bots/routines"
import { startChatAnswer, type ChatDeps, type ChatStart } from "@/lib/chat/answer"
import { appendTurn, markChatUnread, type ChatRef } from "@/lib/chat/conversation"

/**
 * Bot routines (Ruling 5): each ON routine whose time has passed today, on one
 * of its days, runs once as a NEW chat of its bot, through startChatAnswer
 * unchanged — the same read-only argv, executor and fences as a typed message.
 *
 * Claim before start: today's last-run stamp is written before the chat or the
 * answer exists, so overlapping ticks can never fire one twice, and a failure is
 * stamped and not retried that day. One runner lock for the whole app: routines
 * run one at a time, and "Run now" waits its turn rather than running beside one.
 *
 * ponytail: one global lock, so a slow answer delays every later routine (at
 * most 10 per tick, each bounded by the chat's own 5-minute limit). Per-bot
 * locks if people ever stack enough routines at one time for that to matter.
 */
export type RoutineRunDeps = {
  now?: () => Date
  /** The app's data folder: routine state and the runner lock. Chats go in `<dataDir>/chats`. */
  dataDir?: string
  start?: typeof startChatAnswer
  /** The chat's own deps; `chat.agents` is also where the runner finds companies. */
  chat?: ChatDeps
  newId?: () => string
}

export const MAX_ROUTINE_RUNS_PER_TICK = 10
/** Later than this past its time on first sight today (the app was closed): missed, not run late. */
export const MISSED_AFTER_MINUTES = 180

const resolve = (deps: RoutineRunDeps) => {
  const dataDir = deps.dataDir ?? dataPath(".")
  return {
    now: deps.now ?? (() => new Date()),
    dataDir,
    chatsDir: deps.chat?.dataDir ?? (deps.dataDir ? path.join(deps.dataDir, "chats") : dataPath("chats")),
    start: deps.start ?? startChatAnswer,
    chat: deps.chat ?? {},
    agents: deps.chat?.agents ?? getEffectiveAgents,
    newId: deps.newId ?? randomUUID,
  }
}
type Deps = ReturnType<typeof resolve>
type Target = { agent: Agent; bot: BotDef; routine: Routine }

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/** null when another tick or a "Run now" holds it. The file lock records the server's pid, so a crash never wedges it. */
async function takeRunnerLock(d: Deps): Promise<(() => Promise<void>) | null> {
  const lock = path.join(d.dataDir, "routines.lock")
  return (await acquireLock(lock)) ? () => releaseLock(lock) : null
}

/** Gone, or a folder Alacrán doesn't manage: no routine to run. */
async function findTarget(agents: Agent[], companyId: string, botSlug: string, routineId: string): Promise<Target | null> {
  const agent = agents.find((a) => a.id === companyId)
  if (!agent || agent.kind !== "command-set") return null
  const bot = await readBot(agent.rootPath, botSlug).catch(() => null)
  const routine = bot?.routines.find((r) => r.id === routineId)
  return bot && routine ? { agent, bot, routine } : null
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
  // Throws before anything ran when the claim can't be recorded: an unrecorded run could fire twice.
  await stampRoutineRun(key, { date, chatId, outcome: "claimed" }, state)
  const ref: ChatRef = { companyId: t.agent.id, botSlug: t.bot.slug, chatId }
  const convo = { dataDir: d.chatsDir }
  const finish = async (outcome: RoutineOutcome) => {
    await markChatUnread(ref, convo).catch(() => {})
    await stampRoutineRun(key, { date, chatId, outcome }, state).catch(() => {})
  }
  let started: ChatStart
  try {
    // Saved first, tagged: startChatAnswer finds it as the existing message (its Try-again path) and never adds a second copy.
    await appendTurn(ref, { v: 1, id: turnId, role: "user", text: t.routine.prompt, at: d.now().toISOString(), routine: { id: t.routine.id, name: t.routine.name } }, convo)
    started = await d.start({ ...ref, turnId, text: t.routine.prompt }, { ...d.chat, dataDir: d.chatsDir })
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

/** On the server's minute tick and at launch (instrumentation.ts). An overlapping call returns at once. */
export async function runDueRoutines(deps: RoutineRunDeps = {}): Promise<void> {
  const d = resolve(deps)
  const release = await takeRunnerLock(d)
  if (!release) return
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
    let runs = 0
    for (const key of keys) {
      if (runs >= MAX_ROUTINE_RUNS_PER_TICK) break
      if (state.lastRun[key]?.date === date) continue
      // Switched on (or retimed) after its time today: waits for tomorrow, and nothing is stamped.
      const on = state.on[key]
      if (on !== true && on.skipDate === date) continue
      const [companyId, botSlug, routineId] = key.split(":")
      const t = await findTarget(agents, companyId, botSlug, routineId)
      if (!t) {
        await stampRoutineRun(key, { date, outcome: "skipped" }, stateDeps)
        continue
      }
      if (!t.routine.days.includes(now.getDay()) || time < t.routine.time) continue
      if (minutes(time) - minutes(t.routine.time) > MISSED_AFTER_MINUTES) {
        await stampRoutineRun(key, { date, outcome: "missed" }, stateDeps)
        continue
      }
      runs++
      try {
        await (await runOne(d, key, t, date)).finished
      } catch {
        // The claim couldn't be written, so nothing ran; the next tick tries again.
      }
    }
  } finally {
    await release()
  }
}

/**
 * "Run now": the same claim-first path, ignoring the switch, the time and the
 * day. It counts as today's run, so the scheduled one won't also fire today.
 * Returns once the answer has started; the runner lock is held until it ends.
 */
export async function runRoutineNow(companyId: string, botSlug: string, routineId: string, deps: RoutineRunDeps = {}): Promise<{ ok: true; chatId: string } | { ok: false; message: string; chatId?: string }> {
  const fail = (message: string, chatId?: string) => ({ ok: false as const, message, ...(chatId ? { chatId } : {}) })
  const key = routineKey(companyId, botSlug, routineId)
  if (!key) return fail("That isn't a routine.")
  const d = resolve(deps)
  let release: (() => Promise<void>) | null
  try {
    release = await takeRunnerLock(d)
  } catch (err) {
    return fail(`Couldn't start the routine: ${err instanceof Error ? err.message.split("\n")[0].replaceAll(d.dataDir, "…").slice(0, 120) : "unknown error"}`)
  }
  if (!release) return fail("A routine is running right now. Try again when it has finished.")
  let handedOff = false
  try {
    const t = await findTarget(await d.agents(), companyId, botSlug, routineId)
    if (!t) return fail("That routine doesn't exist any more, or this folder has no routines.")
    const run = await runOne(d, key, t, localStamp(d.now()).date)
    handedOff = true
    void run.finished.finally(release).catch(() => {})
    return run.started.ok ? { ok: true, chatId: run.chatId } : fail(`It couldn't run. ${run.started.message}`, run.chatId)
  } catch (err) {
    return fail(`Couldn't run the routine: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    if (!handedOff) await release()
  }
}
