import { closeSync, constants as fsConstants, fstatSync, openSync, readSync, writeSync } from "node:fs"
import { appendFile, mkdir, open, readdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { isChatIcon, type ChatIconId } from "./profile"
import type { AskingKind } from "./asking"
import { isChatTurn, TURN_ID, type ChatTurn } from "./thread"

/**
 * Each of the assistant's chats, one JSON line per turn, at
 * <root>/<company>/assistant/<chatId>.jsonl in the app's data folder —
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
export { MAX_MESSAGE_LENGTH } from "./limits"
export const READ_MAX_BYTES = 256 * 1024
export const READ_MAX_RECORDS = 200
/** The whole chat, every record: `readRecentTurns(ref, READ_ALL)`. */
export const READ_ALL = { maxBytes: Infinity, maxRecords: Infinity }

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

export type ChatRef = { companyId: string; chatId: string }
/** Same shape the answer path accepts for a company id. */
export const COMPANY_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
export const isChatRef = (ref: ChatRef) => COMPANY_ID.test(ref.companyId) && TURN_ID.test(ref.chatId)

/**
 * The folder every chat lives in. It is the name 1.0's default bot already used, so every chat saved before
 * there was one assistant is already where this reads; folders under other old bot names stay on disk, unlisted.
 */
export const ASSISTANT_DIR = "assistant"

export const chatsRoot = (deps: ConversationDeps = {}) => deps.dataDir ?? dataPath("chats")
/** Every segment that becomes a path is shape-checked here, so no caller can build an escaping one. */
export function assistantChatsDir(companyId: string, deps: ConversationDeps = {}): string {
  if (!COMPANY_ID.test(companyId)) throw new Error("Not a chat this app keeps.")
  return path.join(chatsRoot(deps), companyId, ASSISTANT_DIR)
}
function checked(ref: ChatRef, deps: ConversationDeps): string {
  if (!isChatRef(ref)) throw new Error("Not a chat this app keeps.")
  return assistantChatsDir(ref.companyId, deps)
}
export const chatFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.jsonl`)
/** Held while an answer is being written in this chat — by the route and by send-later alike. */
export const chatLockFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.lock`)

/**
 * The chat's marks and stored title (meta.ts owns it); its own lock, so a toggle never waits on a running answer.
 * Not `<chat>.meta.json`: that is the chat's AI choice (chat-engine/selection.ts), and each side rewrites its whole file.
 */
export const chatMarksFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.marks.json`)
export const chatMarksLockFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.marks.lock`)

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

/** Marker beside the chat: its last answer left something waiting for the person. The file says what kind (asking.ts). */
export const chatAskingFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.asking`)

/** The newest answer's kind replaces an older one. */
export async function markChatAsking(ref: ChatRef, kind: AskingKind, deps: ConversationDeps = {}): Promise<void> {
  await ensureChatDir(ref, deps)
  await writeFile(chatAskingFile(ref, deps), kind, { mode: 0o600 })
}

/** Idempotent. With `only`, a marker of the other kind stays. True when a marker was actually removed. */
export async function clearChatAsking(ref: ChatRef, deps: ConversationDeps = {}, only?: AskingKind): Promise<boolean> {
  const file = chatAskingFile(ref, deps)
  try {
    if (only && (await readFile(file, "utf-8")) !== only) return false
    await unlink(file)
    return true
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err
    return false
  }
}

/** Empty marker beside the chat: the person archived it, so it leaves the normal list. App data only. */
export const chatArchivedFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.archived`)

/** Idempotent. Never makes a folder: only a chat that is there can be archived. */
export async function markChatArchived(ref: ChatRef, deps: ConversationDeps = {}): Promise<void> {
  await writeFile(chatArchivedFile(ref, deps), "", { flag: "wx", mode: 0o600 }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") throw err
  })
}

/** Idempotent: no marker is already unarchived. True when a marker was actually removed. */
export async function clearChatArchived(ref: ChatRef, deps: ConversationDeps = {}): Promise<boolean> {
  return unlink(chatArchivedFile(ref, deps)).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err
      return false
    },
  )
}

/** Empty marker beside the chat: the person pinned the CHAT to the top of the sidebar (a pinned card is in the marks file). */
export const chatPinnedFile = (ref: ChatRef, deps: ConversationDeps = {}) => path.join(checked(ref, deps), `${ref.chatId}.pinned`)

/** Idempotent. Never makes a folder: only a chat that is there can be pinned. */
export async function markChatPinned(ref: ChatRef, deps: ConversationDeps = {}): Promise<void> {
  await writeFile(chatPinnedFile(ref, deps), "", { mode: 0o600 })
}

/** Idempotent: no marker is already unpinned. */
export async function clearChatPinned(ref: ChatRef, deps: ConversationDeps = {}): Promise<void> {
  await rm(chatPinnedFile(ref, deps), { force: true })
}

/** Whether any chat that still has a file is archived: one readdir, no file opened. Never throws. */
export async function hasArchivedChats(companyId: string, deps: ConversationDeps = {}): Promise<boolean> {
  try {
    const names = new Set(await readdir(assistantChatsDir(companyId, deps)))
    return [...names].some((n) => n.endsWith(".archived") && names.has(`${n.slice(0, -9)}.jsonl`))
  } catch {
    return false
  }
}

export async function ensureChatDir(ref: ChatRef, deps: ConversationDeps = {}): Promise<string> {
  const dir = checked(ref, deps)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** One record's line: the text capped, and a newline first when the file's last line was torn. */
function recordLine(turn: ChatTurn, torn: boolean): string {
  const capped = turn.text.length > MAX_TURN_TEXT ? { ...turn, text: turn.text.slice(0, MAX_TURN_TEXT) } : turn
  return `${torn ? "\n" : ""}${JSON.stringify(capped)}\n`
}

/**
 * Adds one turn. A file whose last line was torn (no final newline) gets one
 * first, so the torn line never swallows this record and every earlier
 * readable turn stays readable.
 *
 * `mustExist`: only into a chat that is still there. No folder is made and no
 * file is created, so a chat that was cleared stays cleared (send-later's
 * "couldn't send" line).
 */
export async function appendTurn(ref: ChatRef, turn: ChatTurn, deps: ConversationDeps = {}, opts: { mustExist?: boolean } = {}): Promise<void> {
  if (!opts.mustExist) await ensureChatDir(ref, deps)
  const file = chatFile(ref, deps)
  const opened = await (deps.openFile ?? defaultOpenFile)(file)
  if (!opened && opts.mustExist) return
  let torn = false
  if (opened) {
    try {
      torn = opened.size > 0 && (await opened.read(opened.size - 1, 1)).toString("utf-8") !== "\n"
    } finally {
      await opened.close()
    }
  }
  // O_APPEND without O_CREAT: a chat cleared between the check and this write is not recreated.
  const flag = opts.mustExist ? fsConstants.O_WRONLY | fsConstants.O_APPEND : "a"
  await appendFile(file, recordLine(turn, torn), { encoding: "utf-8", mode: 0o600, flag })
}

/**
 * The same, synchronously, for the last moment of a quitting server (answer.ts's exit flush): one file
 * descriptor, opened to append and never to create, so a chat that is gone stays gone and no folder is
 * made. Never throws.
 */
export function appendTurnSync(ref: ChatRef, turn: ChatTurn, deps: Pick<ConversationDeps, "dataDir"> = {}): boolean {
  let fd: number | null = null
  try {
    fd = openSync(chatFile(ref, deps), fsConstants.O_RDWR | fsConstants.O_APPEND)
    const { size } = fstatSync(fd)
    let torn = false
    if (size > 0) {
      const last = Buffer.alloc(1)
      readSync(fd, last, 0, 1, size - 1)
      torn = last.toString("utf-8") !== "\n"
    }
    writeSync(fd, recordLine(turn, torn))
    return true
  } catch {
    return false
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // Already closed.
      }
    }
  }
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

export type ChatSummary = { chatId: string; title: string; updatedAt: string; unread: boolean; pinned?: true; icon?: ChatIconId }
/** Every routine run is a chat of its own and routines have no limit, so this is days of them, not the person's own chats pushed out. */
export const LIST_MAX_CHATS = 200
export const TITLE_MAX_CHARS = 60
/** A chat with no message and no name yet. */
export const UNTITLED = "New chat"
/** A user message is at most 4,000 characters, so its JSON line fits well inside this. */
const FIRST_LINE_BYTES = 32 * 1024

/**
 * The assistant's chats, newest first, at most LIST_MAX_CHATS. The title is derived, never stored:
 * the routine's name for a routine's chat, else the first message's first 60
 * characters. `unread` and archived come from the same readdir, so they cost no file open.
 * Plain reads only. Never throws.
 * `limit` caps how many are returned, and so how many files are opened for a title.
 * `archived`: false (the normal list) leaves archived chats out BEFORE the cap, so the list still fills;
 * true lists only the archived ones, newest first by their own last update.
 * `pinnedFirst` is the sidebar's order: every pinned chat leads and none counts toward the cap, so pins never push
 * the newest chats out. Every other caller gets plain newest-first (`/chat` opens the newest, pinned or not).
 */
export async function listChats(companyId: string, deps: ConversationDeps = {}, limit = LIST_MAX_CHATS, archived = false, pinnedFirst = false): Promise<ChatSummary[]> {
  try {
    const dir = assistantChatsDir(companyId, deps)
    const names = await readdir(dir)
    const unread = new Set(names.filter((n) => n.endsWith(".unread")).map((n) => n.slice(0, -7)))
    const archivedIds = new Set(names.filter((n) => n.endsWith(".archived")).map((n) => n.slice(0, -9)))
    const pinnedIds = new Set(names.filter((n) => n.endsWith(".pinned")).map((n) => n.slice(0, -7)))
    const ids = names
      .filter((n) => n.endsWith(".jsonl") && TURN_ID.test(n.slice(0, -6)))
      .map((n) => n.slice(0, -6))
      .filter((chatId) => archivedIds.has(chatId) === archived)
    const dated = await Promise.all(
      ids.map(async (chatId) => ({ chatId, mtime: await stat(path.join(dir, `${chatId}.jsonl`)).then((s) => s.mtimeMs, () => -1) }))
    )
    const sorted = dated.filter((c) => c.mtime >= 0).sort((a, b) => b.mtime - a.mtime)
    const leads = (c: { chatId: string }) => pinnedFirst && pinnedIds.has(c.chatId)
    const listed = [...sorted.filter(leads), ...sorted.filter((c) => !leads(c)).slice(0, Math.min(limit, LIST_MAX_CHATS))]
    return await Promise.all(
      listed.map(async ({ chatId, mtime }) => {
        const { title, icon } = await titleAndIcon({ companyId, chatId }, deps)
        return { chatId, title, updatedAt: new Date(mtime).toISOString(), unread: unread.has(chatId), ...(pinnedIds.has(chatId) ? { pinned: true as const } : {}), ...(icon ? { icon } : {}) }
      })
    )
  } catch {
    return []
  }
}

/** The title as the list shows it, and the icon the person gave the chat: one read of its marks file. */
async function titleAndIcon(ref: ChatRef, deps: ConversationDeps): Promise<{ title: string; icon?: ChatIconId }> {
  // A stored title (Fork's) wins over the derived one. Read inline so meta.ts can import this file, never the reverse.
  try {
    const stored = JSON.parse(await readFile(chatMarksFile(ref, deps), "utf-8"))
    const icon = isChatIcon(stored.icon) ? { icon: stored.icon } : {}
    if (typeof stored.title === "string" && stored.title.trim()) return { title: stored.title.trim().slice(0, TITLE_MAX_CHARS), ...icon }
    return { title: await derivedTitle(ref, deps), ...icon }
  } catch {
    // No marks file, or unreadable: derive it.
    return { title: await derivedTitle(ref, deps) }
  }
}

export const chatTitle = async (ref: ChatRef, deps: ConversationDeps): Promise<string> => (await titleAndIcon(ref, deps)).title

async function derivedTitle(ref: ChatRef, deps: ConversationDeps): Promise<string> {
  let opened: OpenedFile | null = null
  try {
    opened = await (deps.openFile ?? defaultOpenFile)(chatFile(ref, deps))
    if (!opened) return UNTITLED
    const first = (await opened.read(0, Math.min(opened.size, FIRST_LINE_BYTES))).toString("utf-8").split("\n")[0]
    const turn = JSON.parse(first)
    const user = isChatTurn(turn) && turn.role === "user" ? turn : null
    const named = typeof user?.routine?.name === "string" ? user.routine.name : ""
    const text = (named || (user?.text ?? "")).replace(/\s+/g, " ").trim()
    return text ? text.slice(0, TITLE_MAX_CHARS) : UNTITLED
  } catch {
    return UNTITLED
  } finally {
    await opened?.close().catch(() => {})
  }
}
