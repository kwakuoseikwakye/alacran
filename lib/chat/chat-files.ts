import { mkdir, readFile, readdir, rename, stat, unlink } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { trashDir } from "@/lib/file-ops-impl"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import {
  assistantChatsDir,
  chatFile,
  chatLockFile,
  chatMarksFile,
  chatsRoot,
  clearChatUnread,
  COMPANY_ID,
  isChatRef,
  READ_MAX_BYTES,
  READ_MAX_RECORDS,
  type ChatRef,
} from "./conversation"
import { TURN_ID } from "./thread"

/**
 * A chat's files as whole things: which chats exist, whether a chat holds more than the page read, Clear,
 * and the pointer that reopens the app on the chat you had open. App data only, never a company folder.
 * Every function returns a value or a sentence and never throws.
 */
export type ChatFilesDeps = {
  /** The chats root (conversation.ts's `chatsRoot`). */
  dataDir?: string
  /** Where a cleared chat goes: the app's trash (file-ops-impl's `trashDir`). */
  trashRoot?: string
  stamp?: () => string
  agents?: () => Promise<Pick<Agent, "id">[]>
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
const NOT_A_CHAT = "That isn't a chat Alacrán keeps."
const NO_COMPANY = "That company isn't on this computer."

/**
 * Clear chat: the chat's file moves to the app's trash (never deleted), and its unread marker goes. Under
 * the chat's own lock, which every answer holds (typed, routine, send-later and Summarize alike), so
 * nothing is cleared mid-answer. A file already gone counts as cleared. Its marks (reactions, pins, a fork's
 * title) go too, since their cards are gone. Nothing else is touched: the chat's AI choice, the chat
 * model, the usage readings, the send-later queue and the open-chat pointer stay as they are.
 */
export async function clearChatImpl(companyId: string, chatId: string, deps: ChatFilesDeps = {}): Promise<{ ok: boolean; message: string }> {
  try {
    const ref: ChatRef = { companyId, chatId }
    if (typeof companyId !== "string" || typeof chatId !== "string" || !isChatRef(ref)) return { ok: false, message: NOT_A_CHAT }
    if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === companyId)) return { ok: false, message: NO_COMPANY }
    const convo = { dataDir: deps.dataDir }
    const lock = chatLockFile(ref, convo)
    if (!(await acquireLock(lock))) return { ok: false, message: STILL_ANSWERING_CLEAR }
    try {
      const trash = deps.trashRoot ?? trashDir()
      await mkdir(trash, { recursive: true, mode: 0o700 })
      const stamp = (deps.stamp ?? (() => new Date().toISOString().replace(/[:.]/g, "-")))()
      await rename(chatFile(ref, convo), path.join(trash, `${stamp}-chat-${companyId}-${chatId}.jsonl`)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err
      })
      await clearChatUnread(ref, convo)
      await unlink(chatMarksFile(ref, convo)).catch(() => {})
      return { ok: true, message: "Chat cleared." }
    } finally {
      await releaseLock(lock)
    }
  } catch {
    return { ok: false, message: "Couldn't clear this chat, so nothing was removed. Try again." }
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
