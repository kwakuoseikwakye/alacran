import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { defaultExecFile } from "@/lib/default-exec-file"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { trashDir } from "@/lib/file-ops-impl"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import { SEARCH_MAX_QUERY } from "./limits"
import {
  assistantChatsDir,
  chatFile,
  chatTitle,
  clearChatArchived,
  clearChatPinned,
  chatLockFile,
  chatMarksFile,
  chatsRoot,
  clearChatAsking,
  clearChatUnread,
  COMPANY_ID,
  isChatRef,
  markChatArchived,
  markChatPinned,
  chatPinnedFile,
  READ_ALL,
  UNTITLED,
  READ_MAX_BYTES,
  READ_MAX_RECORDS,
  readRecentTurns,
  type ChatRef,
} from "./conversation"
import { readMeta, writeMeta } from "./meta"
import { copyChanges, readOwnCopy, removeCopy, UNKEPT } from "./own-copy"
import { chatQueueFile } from "./queue"
import { isSetUp, profileFrom } from "./profile"
import { TURN_ID } from "./thread"

/**
 * A chat's files as whole things: which chats exist, whether a chat holds more than the page read, Clear and
 * Delete, Archive, Search chats, and the pointer that reopens the app on the chat you had open. App data only, never a company folder.
 * Every function returns a value or a sentence and never throws.
 */
export type ChatFilesDeps = {
  /** The chats root (conversation.ts's `chatsRoot`). */
  dataDir?: string
  /** Where a cleared or deleted chat goes: the app's trash (file-ops-impl's `trashDir`). */
  trashRoot?: string
  stamp?: () => string
  agents?: () => Promise<(Pick<Agent, "id"> & Partial<Pick<Agent, "rootPath">>)[]>
}

/**
 * One readdir and at most one stat. `earlier`: the chat holds more than the default read shows, so the
 * page offers "Show earlier messages". `chats`: the chat ids that still have a file; empty when the
 * company has no chat folder, null when it can't be told.
 */
export async function chatFilesView(ref: { companyId: string; chatId: string }, shown: number, all: boolean, deps: ChatFilesDeps = {}): Promise<{ earlier: boolean; chats: Set<string> | null }> {
  try {
    const dir = assistantChatsDir(ref.companyId, deps)
    const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [] as string[]
      throw err
    })
    const chats = new Set(names.filter((n) => n.endsWith(".jsonl") && TURN_ID.test(n.slice(0, -6))).map((n) => n.slice(0, -6)))
    let earlier = false
    if (!all && ref.chatId !== "new" && chats.has(ref.chatId)) {
      earlier = shown >= READ_MAX_RECORDS || (await stat(path.join(dir, `${ref.chatId}.jsonl`))).size > READ_MAX_BYTES
    }
    return { earlier, chats }
  } catch {
    return { earlier: false, chats: null }
  }
}

export const STILL_ANSWERING_CLEAR = "I'm still answering in this chat, so nothing was cleared. Try again when the answer is done."
export const STILL_ANSWERING_DELETE = "I'm still answering in this chat, so nothing was deleted. Try again when the answer is done."
const NOT_A_CHAT = "That isn't a chat Alacrán keeps."
const NO_COMPANY = "That company isn't on this computer."

/** Every chat action's guard: a real chat id shape, in a company that is on this computer. Null when it passes. */
async function refusal(companyId: unknown, chatId: unknown, deps: ChatFilesDeps): Promise<string | null> {
  if (typeof companyId !== "string" || typeof chatId !== "string" || !isChatRef({ companyId, chatId })) return NOT_A_CHAT
  if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === companyId)) return NO_COMPANY
  return null
}

type TrashWords = { done: string; busy: string; failed: string }
const CLEAR_WORDS: TrashWords = { done: "Chat cleared.", busy: STILL_ANSWERING_CLEAR, failed: "Couldn't clear this chat, so nothing was removed. Try again." }
const DELETE_WORDS: TrashWords = { done: "Chat deleted. It's in Alacrán's trash.", busy: STILL_ANSWERING_DELETE, failed: "Couldn't delete this chat, so nothing was removed. Try again." }

/**
 * Clear chat and Delete chat: the chat's file moves to the app's trash (never deleted), and its unread and
 * archived markers go. Under the chat's own lock, which every answer holds (typed, routine, send-later and
 * Summarize alike), so nothing is removed mid-answer. A file already gone counts as removed. Its marks
 * (reactions, pins, a fork's title) go too, since their cards are gone. Nothing else is touched: the chat's AI
 * choice, the chat model, the usage readings, the send-later queue and the open-chat pointer stay as they are.
 * `keep` (Clear only): a chat the person set up or pinned stays, empty, with its name, setup and pin.
 */
async function trashChat(companyId: string, chatId: string, words: TrashWords, deps: ChatFilesDeps, keep = false): Promise<{ ok: boolean; message: string; kept?: true }> {
  try {
    const refused = await refusal(companyId, chatId, deps)
    if (refused) return { ok: false, message: refused }
    const ref: ChatRef = { companyId, chatId }
    const convo = { dataDir: deps.dataDir }
    const lock = chatLockFile(ref, convo)
    if (!(await acquireLock(lock))) return { ok: false, message: words.busy }
    try {
      // A chat's own copy (own-copy.ts) goes with it only when there is nothing in it to lose.
      const copy = await readOwnCopy(ref, convo).catch(() => undefined)
      if (copy === undefined) return { ok: false, message: UNKEPT }
      if (copy) {
        const root = (await (deps.agents ?? getEffectiveAgents)()).find((a) => a.id === companyId)?.rootPath
        const changes = root ? await copyChanges(ref, copy, root, defaultExecFile, convo).catch(() => null) : null
        if (!root || !changes || changes.files.length > 0) return { ok: false, message: UNKEPT }
        await removeCopy(ref, copy, root, defaultExecFile, convo)
      }
      const meta = await readMeta(ref, convo)
      const kept = keep && (isSetUp(meta) || (await stat(chatPinnedFile(ref, convo)).then(() => true, () => false)))
      // Read before the messages go: an unnamed chat is called by its first one, and it keeps that name.
      const title = kept ? await chatTitle(ref, convo) : ""
      const trash = deps.trashRoot ?? trashDir()
      await mkdir(trash, { recursive: true, mode: 0o700 })
      const stamp = (deps.stamp ?? (() => new Date().toISOString().replace(/[:.]/g, "-")))()
      await rename(chatFile(ref, convo), path.join(trash, `${stamp}-chat-${companyId}-${chatId}.jsonl`)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err
      })
      await clearChatUnread(ref, convo)
      await clearChatAsking(ref, convo)
      await clearChatArchived(ref, convo)
      // Queued messages go with the conversation they were meant for.
      await unlink(chatQueueFile(ref, convo)).catch(() => {})
      if (kept) {
        await writeFile(chatFile(ref, convo), "", { flag: "a", mode: 0o600 })
        await writeMeta(ref, { v: 1, ...(title && title !== UNTITLED ? { title } : {}), ...profileFrom(meta), reactions: {}, pins: [], reactedSince: [] }, convo)
        return { ok: true, message: words.done, kept: true }
      }
      await clearChatPinned(ref, convo)
      await unlink(chatMarksFile(ref, convo)).catch(() => {})
      return { ok: true, message: words.done }
    } finally {
      await releaseLock(lock)
    }
  } catch {
    return { ok: false, message: words.failed }
  }
}

/** Clear chat, from the open chat's ⋯ menu. */
export function clearChatImpl(companyId: string, chatId: string, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message: string; kept?: true }> {
  return trashChat(companyId, chatId, CLEAR_WORDS, deps, true)
}

/** Delete…, from the sidebar's chat menu: the same move to the trash as Clear, in its own words. */
export function deleteChatImpl(companyId: string, chatId: string, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message: string }> {
  return trashChat(companyId, chatId, DELETE_WORDS, deps)
}

/**
 * Archive: the chat leaves the normal list and waits under "Archived". Only its empty marker is written, so the
 * chat's file and marks are untouched. No lock: an answer being written carries on and lands in the archived chat.
 */
export async function archiveChatImpl(companyId: string, chatId: string, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const refused = await refusal(companyId, chatId, deps)
    if (refused) return { ok: false, message: refused }
    const ref: ChatRef = { companyId, chatId }
    const convo = { dataDir: deps.dataDir }
    if (!(await stat(chatFile(ref, convo)).then(() => true, () => false))) return { ok: false, message: "That chat isn't there any more." }
    await markChatArchived(ref, convo)
    await clearChatPinned(ref, convo)
    return { ok: true, message: "Chat archived. Find it under Archived." }
  } catch {
    return { ok: false, message: "Couldn't archive this chat. Try again." }
  }
}

/** Unarchive: the marker goes, and the chat is back in the list at its own last-updated place. */
export async function unarchiveChatImpl(companyId: string, chatId: string, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const refused = await refusal(companyId, chatId, deps)
    if (refused) return { ok: false, message: refused }
    await clearChatArchived({ companyId, chatId }, { dataDir: deps.dataDir })
    return { ok: true, message: "Chat moved back to your chats." }
  } catch {
    return { ok: false, message: "Couldn't move this chat back. Try again." }
  }
}

/** Pin and Unpin: the chat leads the sidebar, outside its cap. Only an empty marker is written, so an answer carries on. */
export async function pinChatImpl(companyId: string, chatId: string, pinned: boolean, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const refused = await refusal(companyId, chatId, deps)
    if (refused) return { ok: false, message: refused }
    const ref: ChatRef = { companyId, chatId }
    const convo = { dataDir: deps.dataDir }
    if (pinned !== true) {
      await clearChatPinned(ref, convo)
      return { ok: true, message: "Chat unpinned." }
    }
    if (!(await stat(chatFile(ref, convo)).then(() => true, () => false))) return { ok: false, message: "That chat isn't there any more." }
    await markChatPinned(ref, convo)
    return { ok: true, message: "Chat pinned to the top." }
  } catch {
    return { ok: false, message: "Couldn't change that. Try again." }
  }
}

export type ChatSearchResult = { chatId: string; title: string; snippet: string; archived: boolean }
export const SEARCH_MAX_RESULTS = 30
const SNIPPET_BEFORE = 30
const SNIPPET_AFTER = 70

/** About 30 characters before the match and 70 after, on whitespace-flattened text, with "…" where it was cut. */
export function snippetAround(flat: string, at: number, length: number): string {
  const start = Math.max(0, at - SNIPPET_BEFORE)
  const end = Math.min(flat.length, at + length + SNIPPET_AFTER)
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`
}

/**
 * Search chats: the company's chats whose title or any user or assistant message holds the query, case-insensitive,
 * newest first, at most 30. Every chat file of that company's folder, archived ones and those past the 50-chat list
 * cap included. Plain file reads only: no git, no CLI, no agent, nothing off the machine. Never throws.
 * ponytail: a linear read of every chat file with no index, stopping at 30 matches; the ceiling on a folder of
 * hundreds of long chats is unmeasured. Add a byte budget or an index when a real folder is slow.
 */
export async function searchChatsImpl(companyId: string, query: string, deps: ChatFilesDeps = {}): Promise<{ ok: true; results: ChatSearchResult[] } | { ok: false; message: string }> {
  try {
    if (typeof companyId !== "string" || typeof query !== "string" || !COMPANY_ID.test(companyId)) return { ok: false, message: NOT_A_CHAT }
    if (query.length > SEARCH_MAX_QUERY) return { ok: false, message: `Search for ${SEARCH_MAX_QUERY} characters or fewer.` }
    const q = query.replace(/\s+/g, " ").trim().toLowerCase()
    if (!q) return { ok: true, results: [] }
    if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === companyId)) return { ok: false, message: NO_COMPANY }
    const convo = { dataDir: deps.dataDir }
    const dir = assistantChatsDir(companyId, convo)
    const names = await readdir(dir).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [] as string[]
      throw err
    })
    const archived = new Set(names.filter((n) => n.endsWith(".archived")).map((n) => n.slice(0, -9)))
    const ids = names.filter((n) => n.endsWith(".jsonl") && TURN_ID.test(n.slice(0, -6))).map((n) => n.slice(0, -6))
    const dated = await Promise.all(ids.map(async (chatId) => ({ chatId, mtime: await stat(path.join(dir, `${chatId}.jsonl`)).then((s) => s.mtimeMs, () => -1) })))
    const results: ChatSearchResult[] = []
    for (const { chatId } of dated.filter((c) => c.mtime >= 0).sort((a, b) => b.mtime - a.mtime)) {
      if (results.length >= SEARCH_MAX_RESULTS) break
      const ref: ChatRef = { companyId, chatId }
      let snippet: string | null = null
      for (const turn of await readRecentTurns(ref, READ_ALL, convo)) {
        const flat = turn.text.replace(/\s+/g, " ").trim()
        const at = flat.toLowerCase().indexOf(q)
        if (at >= 0) {
          snippet = snippetAround(flat, at, q.length)
          break
        }
      }
      const title = await chatTitle(ref, convo)
      if (snippet === null && title.toLowerCase().includes(q)) snippet = ""
      if (snippet !== null) results.push({ chatId, title, snippet, archived: archived.has(chatId) })
    }
    return { ok: true, results }
  } catch {
    return { ok: false, message: "Couldn't search your chats. Try again." }
  }
}

/** The chat that was open last: `chatId` is an id or "new" (a chat with no messages yet, whose draft is kept). */
export type OpenChat = { companyId: string; chatId: string }
const OPEN_CHAT_FILE = "open-chat.json"
const openChatFile = (deps: ChatFilesDeps) => path.join(chatsRoot({ dataDir: deps.dataDir }), OPEN_CHAT_FILE)
const isOpenChat = (o: unknown): o is OpenChat => {
  const p = o as OpenChat
  return !!p && typeof p === "object" && typeof p.companyId === "string" && COMPANY_ID.test(p.companyId) && typeof p.chatId === "string" && (p.chatId === "new" || TURN_ID.test(p.chatId))
}

export async function readOpenChat(deps: ChatFilesDeps = {}): Promise<OpenChat | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(openChatFile(deps), "utf-8"))
    return isOpenChat(parsed) ? { companyId: parsed.companyId, chatId: parsed.chatId } : null
  } catch {
    return null
  }
}

/** The pointer's one writer, called only from a mounted chat (never at render, never on a prefetch). */
export async function rememberOpenChatImpl(companyId: string, chatId: string, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message?: string }> {
  try {
    const pointer = { companyId, chatId }
    if (!isOpenChat(pointer)) return { ok: false, message: NOT_A_CHAT }
    if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === companyId)) return { ok: false, message: NO_COMPANY }
    await writeJsonAtomic(openChatFile(deps), pointer)
    return { ok: true }
  } catch {
    return { ok: false, message: "Couldn't remember this chat." }
  }
}

/**
 * Where a launch lands: the chat that was open, a new chat's draft, the company's newest chat when that
 * chat is gone, or nowhere (the picker) when the company is gone or nothing was open.
 */
export function launchTarget(pointer: OpenChat | null, companyIds: string[], chatExists: boolean): string | null {
  if (!pointer || !companyIds.includes(pointer.companyId)) return null
  const company = `/c/${encodeURIComponent(pointer.companyId)}/chat`
  if (pointer.chatId === "new") return `${company}/new`
  return chatExists ? `${company}/${pointer.chatId}` : company
}

export async function resolveLaunchTarget(companyIds: string[], deps: ChatFilesDeps = {}): Promise<string | null> {
  try {
    const pointer = await readOpenChat(deps)
    if (!pointer || !companyIds.includes(pointer.companyId)) return null
    const exists = pointer.chatId !== "new" && (await stat(chatFile(pointer, { dataDir: deps.dataDir })).then(() => true, () => false))
    return launchTarget(pointer, companyIds, exists)
  } catch {
    return null
  }
}

export const LAUNCHED_KEY = "alacran.launched"

/**
 * Appended to the root layout's blocking pre-paint script. Only the first document a window loads is a
 * launch: each launch opens a new window, so its sessionStorage starts empty. Reload, the switcher's "All
 * companies" (a client navigation, which never re-runs a head script) and a readiness poll (no scripts)
 * all leave the picker alone. `<` is escaped so the target can never close the script.
 */
export function launchResumeScript(target: string | null): string {
  const t = JSON.stringify(target).replace(/</g, "\\u003c")
  const k = JSON.stringify(LAUNCHED_KEY)
  return `try{if(!sessionStorage.getItem(${k})){sessionStorage.setItem(${k},"1");var t=${t};if(t&&location.pathname==="/")location.replace(t)}}catch(e){}`
}
