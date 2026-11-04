import { appendFile, mkdir, open } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { isChatTurn, type ChatTurn } from "./thread"

/**
 * Each company's chat, one JSON line per turn, in the app's data folder —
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

const chatRoot = (deps: ConversationDeps) => deps.dataDir ?? dataPath("chat")
export const companyChatDir = (companyId: string, deps: ConversationDeps = {}) => path.join(chatRoot(deps), companyId)
export const conversationFile = (companyId: string, deps: ConversationDeps = {}) => path.join(companyChatDir(companyId, deps), "conversation.jsonl")
/** Held while an answer is being written for this company — by the route and by send-later alike. */
export const answerLockFile = (companyId: string, deps: ConversationDeps = {}) => path.join(companyChatDir(companyId, deps), "answer.lock")

export async function ensureChatDir(companyId: string, deps: ConversationDeps = {}): Promise<string> {
  const dir = companyChatDir(companyId, deps)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return dir
}

/**
 * Adds one turn. A file whose last line was torn (no final newline) gets one
 * first, so the torn line never swallows this record and every earlier
 * readable turn stays readable.
 */
export async function appendTurn(companyId: string, turn: ChatTurn, deps: ConversationDeps = {}): Promise<void> {
  await ensureChatDir(companyId, deps)
  const file = conversationFile(companyId, deps)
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
  companyId: string,
  opts: { maxBytes?: number; maxRecords?: number } = {},
  deps: ConversationDeps = {}
): Promise<ChatTurn[]> {
  const { maxBytes = READ_MAX_BYTES, maxRecords = READ_MAX_RECORDS } = opts
  let opened: OpenedFile | null = null
  try {
    opened = await (deps.openFile ?? defaultOpenFile)(conversationFile(companyId, deps))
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
