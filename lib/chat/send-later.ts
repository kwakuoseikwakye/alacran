import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { appendTurn, chatsRoot, isChatRef, READ_ALL, readRecentTurns, type ChatRef } from "./conversation"
import { startChat, type EngineDeps } from "@/lib/chat-engine/sessions"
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
export type QueuedSend = { companyId: string; chatId: string; turnId: string; sendAt: string; label: string; queuedAt: string }
type Queue = { v: 1; entries: QueuedSend[] }

export type SendLaterDeps = {
  /** The chats root; the queue and its lock live in it. */
  dataDir?: string
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  newId?: () => string
  /** What sends it — the chat's own engine. */
  start?: typeof startChat
  chat?: EngineDeps
}

const resolve = (deps: SendLaterDeps = {}) => ({
  dataDir: chatsRoot({ dataDir: deps.dataDir }),
  now: deps.now ?? (() => new Date()),
  sleep: deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))),
  newId: deps.newId ?? randomUUID,
  start: deps.start ?? startChat,
  chat: deps.chat ?? {},
})
type Deps = ReturnType<typeof resolve>

/** Margin after the printed time, so the first attempt lands after the allowance is back. */
const AFTER_RESET_MS = 60_000

const queueFile = (d: Deps) => path.join(d.dataDir, "send-later.json")

async function readQueue(d: Deps): Promise<Queue> {
  try {
    const o = JSON.parse(await readFile(queueFile(d), "utf-8")) as Queue
    if (o && o.v === 1 && Array.isArray(o.entries)) {
      // An entry from before chats had ids has no chatId: dropped here, never thrown on (the 1.0 migration rewrites them first).
      // One saved with a `botSlug` is the assistant's: the field is ignored, and a chat that isn't the assistant's is "gone" when it comes due.
      return {
        v: 1,
        entries: o.entries.filter(
          (e) => e && typeof e.companyId === "string" && typeof e.chatId === "string" && typeof e.turnId === "string" && typeof e.sendAt === "string" && isChatRef(e)
        ),
      }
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

/** Adds entries whose turn is not queued yet, under the queue's own lock (the 1.0 chat migration). Returns false if the lock never came free. */
export async function mergeQueuedSends(entries: QueuedSend[], deps?: SendLaterDeps): Promise<boolean> {
  const d = resolve(deps)
  const done = await withQueueLock(d, async () => {
    const queue = await readQueue(d)
    const fresh = entries.filter((e) => !queue.entries.some((q) => q.turnId === e.turnId && q.companyId === e.companyId && q.chatId === e.chatId))
    if (fresh.length) await writeQueue(d, { v: 1, entries: [...queue.entries, ...fresh] })
  })
  return done !== null
}

export type SendLaterResult = { ok: true; message: string; sendAt: string; label: string } | { ok: false; message: string }

const sameChat = (e: QueuedSend, ref: ChatRef) => e.companyId === ref.companyId && e.chatId === ref.chatId

export async function queueChatSend(ref: ChatRef, turnId: string, deps?: SendLaterDeps): Promise<SendLaterResult> {
  const d = resolve(deps)
  if (!isChatRef(ref) || !TURN_ID.test(turnId)) return { ok: false, message: "That message isn't in this conversation any more." }
  const turns = await readRecentTurns(ref, READ_ALL, { dataDir: d.dataDir })
  if (!turns.some((t) => t.role === "user" && t.id === turnId)) return { ok: false, message: "That message isn't in this conversation any more." }
  const failure = latestAnswer(turns, turnId)?.failure
  if (failure?.kind !== "out-of-usage" || !failure.resetAt || !failure.resetLabel) {
    return { ok: false, message: "There's no reset time to wait for, so use Try again instead." }
  }
  const entry: QueuedSend = { companyId: ref.companyId, chatId: ref.chatId, turnId, sendAt: failure.resetAt, label: failure.resetLabel, queuedAt: d.now().toISOString() }
  const done = await withQueueLock(d, async () => {
    const queue = await readQueue(d)
    if (!queue.entries.some((e) => e.turnId === turnId && sameChat(e, ref))) {
      queue.entries.push(entry)
      await writeQueue(d, queue)
    }
  })
  if (done === null) return { ok: false, message: "That didn't go through, so press Send again in a moment." }
  return { ok: true, message: `It will go at ${entry.label}.`, sendAt: entry.sendAt, label: entry.label }
}

export async function cancelChatSend(ref: ChatRef, turnId: string, deps?: SendLaterDeps): Promise<{ ok: boolean; message: string }> {
  const d = resolve(deps)
  const removed = await withQueueLock(d, async () => {
    const queue = await readQueue(d)
    const left = queue.entries.filter((e) => !(sameChat(e, ref) && e.turnId === turnId))
    if (left.length === queue.entries.length) return false
    await writeQueue(d, { v: 1, entries: left })
    return true
  })
  if (removed === null) return { ok: false, message: "That didn't go through, so press Cancel again in a moment." }
  return removed ? { ok: true, message: "Cancelled. Your message is still here." } : { ok: false, message: "It's already been sent." }
}

/** One file read, no subprocess: safe on every render. */
export async function listQueuedSends(ref: ChatRef, deps?: SendLaterDeps): Promise<QueuedSend[]> {
  return (await readQueue(resolve(deps))).entries.filter((e) => sameChat(e, ref))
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
    const ref: ChatRef = { companyId: entry.companyId, chatId: entry.chatId }
    const turns = await readRecentTurns(ref, READ_ALL, convo)
    const user = turns.find((t) => t.role === "user" && t.id === entry.turnId)
    const latest = latestAnswer(turns, entry.turnId)
    // Gone, or answered again since it was queued (Try again worked): nothing to send.
    if (!user || (latest && (latest.status !== "failed" || latest.at > entry.queuedAt))) continue
    // `resend`: under the chat's lock, a message no longer in the chat (it was cleared) is refused, and nothing is written.
    // `unattended`: nobody is there to approve, so anything that would ask is refused instead of waiting.
    const started = await d.start({ ...ref, turnId: entry.turnId, text: user.text, resend: true, unattended: true }, { ...d.chat, dataDir: d.dataDir })
    if (started.ok) {
      await started.done
      continue
    }
    if (started.status === 410) continue
    // Busy, or the company is gone: the outcome still lands in the chat, and nothing retries it.
    await appendTurn(
      ref,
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
      convo,
      // A chat cleared meanwhile stays cleared: this line is never what recreates it.
      { mustExist: true }
    ).catch(() => {})
  }
}
