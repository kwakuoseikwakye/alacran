import { appendFile, mkdir, open, readdir, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { isBotSlug } from "@/lib/bots/types"
import { isChatTurn, TURN_ID, type ChatTurn } from "./thread"

/**
 * Each bot chat, one JSON line per turn, at <root>/<company>/<bot>/<chatId>.jsonl
 * in the app's data folder —
 * never inside the company folder, so talking changes nothing the company's
 * git can see. Owner-only.
 *
 * Append-only: a turn is written once and never rewritten, so a crash can at
 * worst tear the line being written, and the reader skips a torn line.
 *
 * ponytail: the file grows without bound; reads stay cheap because only the
 * tail is read. Rotate it when a real file gets big enough to matter on disk.
 */
export const MAX_TURN_TEXT = 40_000
/** The longest message a person (or a routine) sends in one go. Lives here, not in answer.ts, so bot routines can share it without loading the chat runner. */
export const MAX_MESSAGE_LENGTH = 4_000
export const READ_MAX_BYTES = 256 * 1024
export const READ_MAX_RECORDS = 200

export type OpenedFile = { size: number; read: (position: number, length: number) => Promise<Buffer>; close: () => Promise<void> }
export type ConversationDeps = {
  dataDir?: string
  /** Opens a file for reading, or null when there is none. The tail reader only ever asks for what it needs. */
  openFile?: (file: string) => Promise<OpenedFile | null>
}

async function defaultOpenFile(file: string): Promise<OpenedFile | null> {
  let handle
  try {
    handle = await open(file, "r")
  } catch {
    return null
  }
  const { size } = await handle.stat()
  return {
    size,
    read: async (position, length) => {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buffer, 0, length, position)
      return buffer.subarray(0, bytesRead)
    },
    close: () => handle.close(),
  }
}

export type ChatRef = { companyId: string; botSlug: string; chatId: string }
/** Same shape the answer path accepts for a company id. */
export const COMPANY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
export const isChatRef = (ref: ChatRef) => COMPANY_ID.test(ref.companyId) && isBotSlug(ref.botSlug) && TURN_ID.test(ref.chatId)

export const chatsRoot = (deps: ConversationDeps = {}) => deps.dataDir ?? dataPath("chats")
/** Every segment that becomes a path is shape-checked here, so no caller can build an escaping one. */
export function botChatsDir(companyId: string, botSlug: string, deps: ConversationDeps = {}): string {
  if (!COMPANY_ID.test(companyId) || !isBotSlug(botSlug)) throw new Error("Not a chat this app keeps.")
  return path.join(chatsRoot(deps), companyId, botSlug)
}
function checked(ref: ChatRef, deps: ConversationDeps): string {
  if (!isChatRef(ref)) throw new Error("Not a chat this app keeps.")
  return botChatsDir(ref.companyId, ref.botSlug, deps)
}
export const chatFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.jsonl`)
/** Held while an answer is being written in this chat — by the route and by send-later alike. */
export const chatLockFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.lock`)

/** Empty marker beside the chat: an answer nobody has opened yet (a routine's). */
export const chatUnreadFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.unread`)

/** Idempotent: an existing marker is left as it is. */
export async function markChatUnread(ref: ChatRef, deps: ConversationDeps = {}): Promise<void> {
  await ensureChatDir(ref, deps)
  await writeFile(chatUnreadFile(ref, deps), "", { flag: "wx", mode: 0o600 }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err
  })
}

/** Idempotent: no marker is already read. True when a marker was actually removed. */
export async function clearChatUnread(ref: ChatRef, deps: ConversationDeps = {}): Promise<boolean> {
  return unlink(chatUnreadFile(ref, deps)).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err
      return false
    },
  )
}

export async function ensureChatDir(ref: ChatRef, deps: ConversationDeps = {}): Promise<string> {
  const dir = checked(ref, deps)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return dir
}

/**
 * Adds one turn. A file whose last line was torn (no final newline) gets one
 * first, so the torn line never swallows this record and every earlier
 * readable turn stays readable.
 */
export async function appendTurn(ref: ChatRef, turn: ChatTurn, deps: ConversationDeps = {}): Promise<void> {
  await ensureChatDir(ref, deps)
  const file = chatFile(ref, deps)
  const opened = await (deps.openFile ?? defaultOpenFile)(file)
  let lead = ""
  if (opened) {
    try {
      if (opened.size > 0 && (await opened.read(opened.size - 1, 1)).toString("utf-8") !== "\n") lead = "\n"
    } finally {
      await opened.close()
    }
  }
  const capped = turn.text.length > MAX_TURN_TEXT ? { ...turn, text: turn.text.slice(0, MAX_TURN_TEXT) } : turn
  await appendFile(file, `${lead}${JSON.stringify(capped)}\n`, { encoding: "utf-8", mode: 0o600 })
}

/**
 * The most recent turns, oldest first: at most the last `maxBytes` of the file
 * and the last `maxRecords` readable records in it. Unreadable and torn lines
 * are skipped; a missing file is an empty conversation. Never throws.
 */
export async function readRecentTurns(
  ref: ChatRef,
  opts: { maxBytes?: number; maxRecords?: number } = {},
  deps: ConversationDeps = {}
): Promise<ChatTurn[]> {
  const { maxBytes = READ_MAX_BYTES, maxRecords = READ_MAX_RECORDS } = opts
  let opened: OpenedFile | null = null
  try {
    opened = await (deps.openFile ?? defaultOpenFile)(chatFile(ref, deps))
    if (!opened || opened.size === 0) return []
    const start = Math.max(0, opened.size - maxBytes)
    let text = (await opened.read(start, opened.size - start)).toString("utf-8")
    // Starting mid-file lands mid-line: that first fragment is not a record.
    if (start > 0) text = text.slice(text.indexOf("\n") + 1)
    const turns: ChatTurn[] = []
    for (const line of text.split("\n")) {
      if (!line.trim()) continue
      try {
        const parsed = JSON.parse(line)
        if (isChatTurn(parsed)) turns.push(parsed)
      } catch {
        // Torn or garbage: skipped, never fatal.
      }
    }
    return turns.slice(-maxRecords)
  } catch {
    return []
  } finally {
    await opened?.close().catch(() => {})
  }
}

export type ChatSummary = { chatId: string; title: string; updatedAt: string; unread: boolean }
export const LIST_MAX_CHATS = 50
const TITLE_MAX_CHARS = 60
/** A user message is at most 4,000 characters, so its JSON line fits well inside this. */
const FIRST_LINE_BYTES = 32 * 1024

/**
 * A bot's chats, newest first, at most 50. The title is derived, never stored:
 * the routine's name for a routine's chat, else the first message's first 60
 * characters. `unread` comes from the same readdir, so it costs no file open.
 * Plain reads only. Never throws.
 * `limit` caps how many are returned, and so how many files are opened for a title.
 */
export async function listChats(companyId: string, botSlug: string, deps: ConversationDeps = {}, limit = LIST_MAX_CHATS): Promise<ChatSummary[]> {
  try {
    const dir = botChatsDir(companyId, botSlug, deps)
    const names = await readdir(dir)
    const unread = new Set(names.filter((n) => n.endsWith(".unread")).map((n) => n.slice(0, -7)))
    const ids = names.filter((n) => n.endsWith(".jsonl") && TURN_ID.test(n.slice(0, -6))).map((n) => n.slice(0, -6))
    const dated = await Promise.all(
      ids.map(async (chatId) => ({ chatId, mtime: await stat(path.join(dir, `${chatId}.jsonl`)).then((s) => s.mtimeMs, () => -1) }))
    )
    const newest = dated.filter((c) => c.mtime >= 0).sort((a, b) => b.mtime - a.mtime).slice(0, Math.min(limit, LIST_MAX_CHATS))
    return await Promise.all(
      newest.map(async ({ chatId, mtime }) => ({ chatId, title: await chatTitle({ companyId, botSlug, chatId }, deps), updatedAt: new Date(mtime).toISOString(), unread: unread.has(chatId) }))
    )
  } catch {
    return []
  }
}

async function chatTitle(ref: ChatRef, deps: ConversationDeps): Promise<string> {
  let opened: OpenedFile | null = null
  try {
    opened = await (deps.openFile ?? defaultOpenFile)(chatFile(ref, deps))
    if (!opened) return "New chat"
    const first = (await opened.read(0, Math.min(opened.size, FIRST_LINE_BYTES))).toString("utf-8").split("\n")[0]
    const turn = JSON.parse(first)
    const user = isChatTurn(turn) && turn.role === "user" ? turn : null
    const named = typeof user?.routine?.name === "string" ? user.routine.name : ""
    const text = (named || (user?.text ?? "")).replace(/\s+/g, " ").trim()
    return text ? text.slice(0, TITLE_MAX_CHARS) : "New chat"
  } catch {
    return "New chat"
  } finally {
    await opened?.close().catch(() => {})
  }
}
