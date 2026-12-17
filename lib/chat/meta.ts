import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { chatFile, chatMarksFile, chatMarksLockFile, isChatRef, readRecentTurns, READ_ALL, TITLE_MAX_CHARS, type ChatRef, type ConversationDeps } from "./conversation"
import { hidesText } from "@/lib/hidden-text"
import { profileFrom, type ChatProfile } from "./profile"
import { CARD_ID, cardsOf, REACTIONS, type Reaction } from "./thread"

/**
 * A chat's marks, beside its record file (`<chat>.marks.json`): reactions and pins per card, the reactions the AI has not yet
 * been told about, a stored title, and what "Set up" gave the chat (profile.ts). Its own lock, never the chat's, so a toggle succeeds while an
 * answer is being written. Lock order: chat lock (if the caller holds it), then this one.
 */
export type ChatMeta = ChatProfile & { v: 1; title?: string; reactions: Record<string, Reaction[]>; pins: string[]; reactedSince: Array<{ cardId: string; emoji: Reaction; at: string }> }
export { CARD_ID, REACTIONS }
export type { Reaction }

export type MetaDeps = ConversationDeps & { rename?: typeof rename; now?: () => string }
type Result = { ok: boolean; message?: string; meta?: ChatMeta }

const BUSY = "That's busy for a moment. Try again."
const NOT_A_CARD = "That isn't a card in this chat."
const GONE = "That chat isn't there any more."
const cleanTitle = (title: string) => title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX_CHARS)
const empty = (): ChatMeta => ({ v: 1, reactions: {}, pins: [], reactedSince: [] })
const isReaction = (e: unknown): e is Reaction => (REACTIONS as readonly string[]).includes(e as string)

export async function readMeta(ref: ChatRef, deps: MetaDeps = {}): Promise<ChatMeta> {
  try {
    const p = JSON.parse(await readFile(chatMarksFile(ref, deps), "utf-8"))
    if (!p || p.v !== 1) return empty()
    const reactions: ChatMeta["reactions"] = {}
    for (const [id, list] of Object.entries(p.reactions ?? {})) {
      const kept = Array.isArray(list) ? list.filter(isReaction) : []
      if (CARD_ID.test(id) && kept.length) reactions[id] = kept
    }
    return {
      v: 1,
      ...(typeof p.title === "string" ? { title: p.title } : {}),
      ...profileFrom(p),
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
  const file = chatMarksFile(ref, deps)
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
  const lock = chatMarksLockFile(ref, deps)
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

/**
 * Rename, from the sidebar's chat menu: the title is stored in the marks file, where `chatTitle` reads it first (a
 * fork's title lives there too). Whitespace collapses and it is cut to the list's 60 characters; an empty title
 * removes the stored one, so the chat goes back to its first message. Text that hides characters is refused.
 */
export async function renameChat(ref: ChatRef, title: string, deps: MetaDeps = {}): Promise<Result> {
  try {
    if (!isChatRef(ref) || typeof title !== "string") return { ok: false, message: "That isn't a chat Alacrán keeps." }
    const clean = cleanTitle(title)
    if (hidesText(clean)) return { ok: false, message: "That name has hidden characters in it. Type it again." }
    if (!(await stat(chatFile(ref, deps)).then(() => true, () => false))) return { ok: false, message: GONE }
    const out = await withMetaLock(ref, deps, async (): Promise<Result> => {
      const meta = await readMeta(ref, deps)
      if (clean) meta.title = clean
      else delete meta.title
      await writeMeta(ref, meta, deps)
      return { ok: true, message: clean ? "Chat renamed." : "Chat name reset.", meta }
    })
    return out ?? { ok: false, message: BUSY }
  } catch {
    return { ok: false, message: "Couldn't rename this chat. Try again." }
  }
}

/** "Set up": the name (cleaned as Rename does) and the whole setup at once; a field left out is removed. setup.ts validates it. */
export async function setChatProfile(ref: ChatRef, profile: ChatProfile & { title: string }, deps: MetaDeps = {}): Promise<Result> {
  if (!(await stat(chatFile(ref, deps)).then(() => true, () => false))) return { ok: false, message: GONE }
  const title = cleanTitle(profile.title)
  const out = await withMetaLock(ref, deps, async (): Promise<Result> => {
    const { reactions, pins, reactedSince } = await readMeta(ref, deps)
    const meta: ChatMeta = { v: 1, ...(title ? { title } : {}), ...profileFrom(profile), reactions, pins, reactedSince }
    await writeMeta(ref, meta, deps)
    return { ok: true, meta }
  })
  return out ?? { ok: false, message: BUSY }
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
