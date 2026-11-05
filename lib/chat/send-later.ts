import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { appendTurn, readRecentTurns } from "./conversation"
import { startChatAnswer, type ChatDeps } from "./answer"
import { TURN_ID, type AssistantTurn, type ChatTurn } from "./thread"

/**
 * "Send it at 3:00 pm": a message held back because the AI's allowance ran out,
 * sent once after the time the AI itself printed.
 *
 * The time comes from the stored failure, never from the browser. A due entry
 * is taken OUT of the queue before any AI starts, which is what records the
 * attempt: it cannot be sent twice, and a failure is never retried on its own.
 * A message queued while the app was closed goes at the first check after the
 * time — the person's "send it then".
 */
export type QueuedSend = { companyId: string; turnId: string; sendAt: string; label: string; queuedAt: string }
type Queue = { v: 1; entries: QueuedSend[] }

export type SendLaterDeps = {
  dataDir?: string
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  newId?: () => string
  /** What sends it — the chat's own engine. */
  start?: typeof startChatAnswer
  chat?: ChatDeps
}

const resolve = (deps: SendLaterDeps = {}) => ({
  dataDir: deps.dataDir ?? dataPath("chat"),
  now: deps.now ?? (() => new Date()),
  sleep: deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
  newId: deps.newId ?? randomUUID,
  start: deps.start ?? startChatAnswer,
  chat: deps.chat ?? {},
})
type Deps = ReturnType<typeof resolve>

/** Margin after the printed time, so the first attempt lands after the allowance is back. */
const AFTER_RESET_MS = 60_000
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

const queueFile = (d: Deps) => path.join(d.dataDir, "send-later.json")

async function readQueue(d: Deps): Promise<Queue> {
  try {
    const o = JSON.parse(await readFile(queueFile(d), "utf-8")) as Queue
    if (o && o.v === 1 && Array.isArray(o.entries)) {
      return { v: 1, entries: o.entries.filter((e) => e && typeof e.companyId === "string" && typeof e.turnId === "string" && typeof e.sendAt === "string") }
    }
  } catch {
    // Missing or unreadable: nothing queued. A write moves an unreadable file aside below.
  }
  return { v: 1, entries: [] }
}

async function writeQueue(d: Deps, queue: Queue): Promise<void> {
  const tmp = `${queueFile(d)}.${d.newId()}.tmp`
  await writeFile(tmp, JSON.stringify(queue), { mode: 0o600 })
  await rename(tmp, queueFile(d))
}

async function withQueueLock<T>(d: Deps, fn: () => Promise<T>): Promise<T | null> {
  await mkdir(d.dataDir, { recursive: true, mode: 0o700 })
  const lock = path.join(d.dataDir, "send-later.lock")
  let held = false
  for (let i = 0; i < 30 && !(held = await acquireLock(lock)); i++) await d.sleep(100)
  if (!held) return null
  try {
    return await fn()
  } finally {
    await releaseLock(lock)
  }
}

const latestAnswer = (turns: ChatTurn[], turnId: string) =>
  turns.filter((t): t is AssistantTurn => t.role === "assistant" && t.replyTo === turnId).pop()

export type SendLaterResult = { ok: true; message: string; sendAt: string; label: string } | { ok: false; message: string }

export async function queueChatSend(companyId: string, turnId: string, deps?: SendLaterDeps): Promise<SendLaterResult> {
  const d = resolve(deps)
  if (!SAFE_ID.test(companyId) || !TURN_ID.test(turnId)) return { ok: false, message: "That message isn't in this conversation any more." }
  const turns = await readRecentTurns(companyId, {}, { dataDir: d.dataDir })
  if (!turns.some((t) => t.role === "user" && t.id === turnId)) return { ok: false, message: "That message isn't in this conversation any more." }
  const failure = latestAnswer(turns, turnId)?.failure
  if (failure?.kind !== "out-of-usage" || !failure.resetAt || !failure.resetLabel) {
    return { ok: false, message: "There's no reset time to wait for, so use Try again instead." }
  }
  const entry: QueuedSend = { companyId, turnId, sendAt: failure.resetAt, label: failure.resetLabel, queuedAt: d.now().toISOString() }
  const done = await withQueueLock(d, async () => {
    const queue = await readQueue(d)
    if (!queue.entries.some((e) => e.turnId === turnId)) {
      queue.entries.push(entry)
      await writeQueue(d, queue)
    }
  })
  if (done === null) return { ok: false, message: "That didn't go through, so press Send again in a moment." }
  return { ok: true, message: `It will go at ${entry.label}.`, sendAt: entry.sendAt, label: entry.label }
}

export async function cancelChatSend(companyId: string, turnId: string, deps?: SendLaterDeps): Promise<{ ok: boolean; message: string }> {
  const d = resolve(deps)
  const removed = await withQueueLock(d, async () => {
    const queue = await readQueue(d)
    const left = queue.entries.filter((e) => !(e.companyId === companyId && e.turnId === turnId))
    if (left.length === queue.entries.length) return false
    await writeQueue(d, { v: 1, entries: left })
    return true
  })
  if (removed === null) return { ok: false, message: "That didn't go through, so press Cancel again in a moment." }
  return removed ? { ok: true, message: "Cancelled. Your message is still here." } : { ok: false, message: "It's already been sent." }
}

/** One file read, no subprocess: safe on every render. */
export async function listQueuedSends(companyId: string, deps?: SendLaterDeps): Promise<QueuedSend[]> {
  return (await readQueue(resolve(deps))).entries.filter((e) => e.companyId === companyId)
}

/** Runs on the server's minute tick and at launch. */
export async function runDueChatSends(deps?: SendLaterDeps): Promise<void> {
  const d = resolve(deps)
  const due = await withQueueLock(d, async () => {
    const queue = await readQueue(d)
    const now = d.now().getTime()
    const ready = queue.entries.filter((e) => now >= Date.parse(e.sendAt) + AFTER_RESET_MS)
    if (ready.length > 0) await writeQueue(d, { v: 1, entries: queue.entries.filter((e) => !ready.includes(e)) })
    return ready
  })
  for (const entry of due ?? []) {
    const convo = { dataDir: d.dataDir }
    const turns = await readRecentTurns(entry.companyId, {}, convo)
    const user = turns.find((t) => t.role === "user" && t.id === entry.turnId)
    const latest = latestAnswer(turns, entry.turnId)
    // Gone, or answered again since it was queued (Try again worked): nothing to send.
    if (!user || (latest && (latest.status !== "failed" || latest.at > entry.queuedAt))) continue
    const started = await d.start({ companyId: entry.companyId, turnId: entry.turnId, text: user.text }, { ...d.chat, dataDir: d.dataDir })
    if (started.ok) {
      await started.done
      continue
    }
    // Busy, or the company is gone: the outcome still lands in the conversation, and nothing retries it.
    await appendTurn(
      entry.companyId,
      {
        v: 1,
        id: d.newId(),
        role: "assistant",
        replyTo: entry.turnId,
        status: "failed",
        text: "",
        sources: [],
        cards: [],
        failure: { kind: "other", message: `I couldn't send this at ${entry.label}. ${started.message} Your message is still here.`, detail: `Send later: ${started.status}` },
        executorId: "send-later",
        at: d.now().toISOString(),
      },
      convo
    ).catch(() => {})
  }
}
