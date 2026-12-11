import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { chatMetaFile, chatMetaLockFile, isChatRef, readRecentTurns, READ_ALL, type ChatRef, type ConversationDeps } from "./conversation"
import { cardsOf, TURN_ID } from "./thread"

/**
 * A chat's marks, beside its record file: reactions and pins per card, the reactions the AI has not yet
 * been told about, and a stored title. Its own lock, never the chat's, so a toggle succeeds while an
 * answer is being written. Lock order: chat lock (if the caller holds it), then this one.
 */
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🙏"] as const
export type Reaction = (typeof REACTIONS)[number]
export type ChatMeta = { v: 1; title?: string; reactions: Record<string, Reaction[]>; pins: string[]; reactedSince: Array<{ cardId: string; emoji: Reaction; at: string }> }
/** `<answer id>#<card index>` */
export const CARD_ID = new RegExp(`^${TURN_ID.source.slice(1, -1)}#\\d{1,3}$`, "i")

export type MetaDeps = ConversationDeps & { rename?: typeof rename; now?: () => string }
type Result = { ok: boolean; message?: string; meta?: ChatMeta }

const BUSY = "That's busy for a moment. Try again."
const NOT_A_CARD = "That isn't a card in this chat."
const empty = (): ChatMeta => ({ v: 1, reactions: {}, pins: [], reactedSince: [] })
const isReaction = (e: unknown): e is Reaction => (REACTIONS as readonly string[]).includes(e as string)

export async function readMeta(ref: ChatRef, deps: MetaDeps = {}): Promise<ChatMeta> {
  try {
    const p = JSON.parse(await readFile(chatMetaFile(ref, deps), "utf-8"))
    if (!p || p.v !== 1) return empty()
    const reactions: ChatMeta["reactions"] = {}
    for (const [id, list] of Object.entries(p.reactions ?? {})) {
      const kept = Array.isArray(list) ? list.filter(isReaction) : []
      if (CARD_ID.test(id) && kept.length) reactions[id] = kept
    }
    return {
      v: 1,
      ...(typeof p.title === "string" ? { title: p.title } : {}),
      reactions,
      pins: Array.isArray(p.pins) ? p.pins.filter((x: unknown) => typeof x === "string" && CARD_ID.test(x)) : [],
      reactedSince: Array.isArray(p.reactedSince)
        ? p.reactedSince.filter((x: { cardId?: unknown; emoji?: unknown; at?: unknown }) => x && typeof x.cardId === "string" && CARD_ID.test(x.cardId) && isReaction(x.emoji) && typeof x.at === "string")
        : [],
    }
  } catch {
    return empty()
  }
}

/** Temp file then rename, so a failed write leaves the old file whole and no partial one behind. */
export async function writeMeta(ref: ChatRef, meta: ChatMeta, deps: MetaDeps = {}): Promise<void> {
  const file = chatMetaFile(ref, deps)
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  try {
    await writeFile(tmp, JSON.stringify(meta), { mode: 0o600 })
    await (deps.rename ?? rename)(tmp, file)
  } catch (err) {
    await unlink(tmp).catch(() => {})
    throw err
  }
}

/** Card ids that exist right now: the latest answer per message, one id per card. */
async function validCards(ref: ChatRef, deps: MetaDeps): Promise<Set<string>> {
  const latest = new Map<string, { id: string; text: string; breaks?: number[] }>()
  for (const t of await readRecentTurns(ref, READ_ALL, deps)) if (t.role === "assistant") latest.set(t.replyTo, t)
  const ids = new Set<string>()
  for (const a of latest.values()) cardsOf(a).forEach((_, i) => ids.add(`${a.id}#${i}`))
  return ids
}

function prune(meta: ChatMeta, valid: Set<string>): ChatMeta {
  return {
    ...meta,
    reactions: Object.fromEntries(Object.entries(meta.reactions).filter(([id]) => valid.has(id))),
    pins: meta.pins.filter((id) => valid.has(id)),
    reactedSince: meta.reactedSince.filter((e) => valid.has(e.cardId)),
  }
}

async function withMetaLock<T>(ref: ChatRef, deps: MetaDeps, fn: () => Promise<T>): Promise<T | null> {
  const lock = chatMetaLockFile(ref, deps)
  for (let i = 0; i < 5; i++) {
    if (await acquireLock(lock)) {
      try {
        return await fn()
      } finally {
        await releaseLock(lock)
      }
    }
    if (i < 4) await new Promise((r) => setTimeout(r, 200))
  }
  return null
}

async function change(ref: ChatRef, cardId: string, deps: MetaDeps, edit: (m: ChatMeta) => void): Promise<Result> {
  try {
    if (!isChatRef(ref) || typeof cardId !== "string" || !CARD_ID.test(cardId)) return { ok: false, message: NOT_A_CARD }
    const out = await withMetaLock(ref, deps, async (): Promise<Result> => {
      const valid = await validCards(ref, deps)
      if (!valid.has(cardId)) return { ok: false, message: NOT_A_CARD }
      const meta = prune(await readMeta(ref, deps), valid)
      edit(meta)
      await writeMeta(ref, meta, deps)
      return { ok: true, meta }
    })
    return out ?? { ok: false, message: BUSY }
  } catch {
    return { ok: false, message: "Couldn't save that. Try again." }
  }
}

export function toggleReaction(ref: ChatRef, cardId: string, emoji: string, deps: MetaDeps = {}): Promise<Result> {
  if (!isReaction(emoji)) return Promise.resolve({ ok: false, message: "That reaction isn't one this app offers." })
  return change(ref, cardId, deps, (m) => {
    const has = (m.reactions[cardId] ?? []).includes(emoji)
    const next = has ? m.reactions[cardId].filter((e) => e !== emoji) : [...(m.reactions[cardId] ?? []), emoji]
    if (next.length) m.reactions[cardId] = next
    else delete m.reactions[cardId]
    m.reactedSince = m.reactedSince.filter((e) => !(e.cardId === cardId && e.emoji === emoji))
    if (!has) m.reactedSince.push({ cardId, emoji, at: (deps.now ?? (() => new Date().toISOString()))() })
  })
}

export function togglePin(ref: ChatRef, cardId: string, deps: MetaDeps = {}): Promise<Result> {
  return change(ref, cardId, deps, (m) => {
    m.pins = m.pins.includes(cardId) ? m.pins.filter((id) => id !== cardId) : [...m.pins, cardId]
  })
}

/** The reactions still on that the AI has not been told about; the list is cleared. */
export async function takeReactedSince(ref: ChatRef, deps: MetaDeps = {}): Promise<Array<{ cardId: string; emoji: Reaction }>> {
  try {
    if (!isChatRef(ref)) return []
    return (
      (await withMetaLock(ref, deps, async () => {
        const meta = prune(await readMeta(ref, deps), await validCards(ref, deps))
        const taken = meta.reactedSince.filter((e) => meta.reactions[e.cardId]?.includes(e.emoji)).map(({ cardId, emoji }) => ({ cardId, emoji }))
        if (meta.reactedSince.length) await writeMeta(ref, { ...meta, reactedSince: [] }, deps)
        return taken
      })) ?? []
    )
  } catch {
    return []
  }
}
