import { readFile, rm } from "node:fs/promises"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import { chatFile, type ChatRef } from "./conversation"
import { CARD_ID, TURN_ID, type QueuedMessage } from "./thread"

/**
 * Messages typed while the chat is answering, in the order they will be sent. One small file beside the chat, so
 * leaving the page or quitting the app never loses what was typed. Only this process writes it: every change runs
 * through one chain per chat, so an add and a send can't drop each other.
 */
export const QUEUE_MAX = 20
type Deps = { dataDir?: string }

export const chatQueueFile = (ref: ChatRef, deps: Deps = {}) => chatFile(ref, deps).replace(/\.jsonl$/, ".queue.json")

const isQueued = (o: unknown): o is QueuedMessage => {
  const q = o as QueuedMessage | null
  return !!q && typeof q === "object" && typeof q.id === "string" && TURN_ID.test(q.id) && typeof q.text === "string" && q.text !== "" && (q.replyTo === undefined || (typeof q.replyTo === "string" && CARD_ID.test(q.replyTo)))
}

async function read(file: string): Promise<QueuedMessage[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"))
    return Array.isArray(parsed) ? parsed.filter(isQueued).slice(0, QUEUE_MAX) : []
  } catch {
    return []
  }
}

// On globalThis: each route is its own bundle, and they must share one chain.
const KEY = Symbol.for("alacran.chatQueues")
const chains = (): Map<string, Promise<unknown>> => ((globalThis as typeof globalThis & { [KEY]?: Map<string, Promise<unknown>> })[KEY] ??= new Map())

/** Reads the queue, or changes it when `change` returns a new list. `seen` runs inside the chain, so what it says is never older than what was said before. */
export function withQueue(ref: ChatRef, deps: Deps, change: (items: QueuedMessage[]) => QueuedMessage[], seen?: (items: QueuedMessage[]) => void): Promise<QueuedMessage[]> {
  const file = chatQueueFile(ref, deps)
  const all = chains()
  const run = (all.get(file) ?? Promise.resolve()).then(async () => {
    const before = await read(file)
    const after = change(before)
    if (after !== before) {
      if (after.length === 0) await rm(file, { force: true })
      else await writeJsonAtomic(file, after)
    }
    seen?.(after)
    return after
  })
  const settled = run.catch(() => {})
  all.set(file, settled)
  void settled.then(() => all.get(file) === settled && all.delete(file))
  return run
}

export const readQueue = (ref: ChatRef, deps: Deps = {}) => withQueue(ref, deps, (q) => q)
