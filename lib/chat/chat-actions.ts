"use server"

import { refreshSession } from "@/lib/chat-engine/sessions"
import { forkChatImpl } from "./fork"
import { archiveChatImpl, clearChatImpl, deleteChatImpl, pinChatImpl, rememberOpenChatImpl, searchChatsImpl, unarchiveChatImpl, type ChatSearchResult } from "./chat-files"

const FAILED = "That didn't go through. Try again in a moment."

// Thin boundaries, domain parameters only. The Impls shape-check every argument and never throw; the
// try/catch is here anyway so a surprise reaches the page as a sentence, never a redacted digest (v91).

/** Clear chat: the chat's file goes to Alacrán's trash, under the chat's lock. `kept`: it was set up or pinned, so the chat stays, empty. */
export async function clearChat(companyId: string, chatId: string): Promise<{ ok: boolean; message: string; kept?: true }> {
  try {
    const result = await clearChatImpl(companyId, chatId)
    // The chat goes on under the same id: its agent must not remember what was just cleared.
    if (result.kept) await refreshSession({ companyId, chatId })
    return result
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** The chat on screen, so the next launch opens on it. Called by a mounted chat only. */
export async function rememberOpenChat(companyId: string, chatId: string): Promise<{ ok: boolean; message?: string }> {
  try {
    return await rememberOpenChatImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Fork from here: a new chat holding this one up to and including the card. */
export async function forkChat(companyId: string, chatId: string, cardId: string): Promise<{ ok: true; chatId: string } | { ok: false; message: string }> {
  try {
    return await forkChatImpl(companyId, chatId, cardId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Delete…, from the sidebar: the same move to Alacrán's trash as Clear, under the chat's lock. */
export async function deleteChat(companyId: string, chatId: string): Promise<{ ok: boolean; message: string }> {
  try {
    return await deleteChatImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Archive: out of the normal list, into "Archived". Never waits on or stops an answer. */
export async function archiveChat(companyId: string, chatId: string): Promise<{ ok: boolean; message: string }> {
  try {
    return await archiveChatImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Pin to top, or Unpin, from the sidebar's chat menu. */
export async function pinChat(companyId: string, chatId: string, pinned: boolean): Promise<{ ok: boolean; message: string }> {
  try {
    return await pinChatImpl(companyId, chatId, pinned)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Unarchive: back into the normal list at its own place. */
export async function unarchiveChat(companyId: string, chatId: string): Promise<{ ok: boolean; message: string }> {
  try {
    return await unarchiveChatImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Search chats: plain reads of this company's chat files, capped. */
export async function searchChats(companyId: string, query: string): Promise<{ ok: true; results: ChatSearchResult[] } | { ok: false; message: string }> {
  try {
    return await searchChatsImpl(companyId, query)
  } catch {
    return { ok: false, message: FAILED }
  }
}
