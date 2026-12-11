"use server"

import { forkChatImpl } from "./fork"
import { clearChatImpl, rememberOpenChatImpl } from "./chat-files"

const FAILED = "That didn't go through. Try again in a moment."

// Thin boundaries, domain parameters only. The Impls shape-check every argument and never throw; the
// try/catch is here anyway so a surprise reaches the page as a sentence, never a redacted digest (v91).

/** Clear chat: the chat's file goes to Alacrán's trash, under the chat's lock. */
export async function clearChat(companyId: string, chatId: string): Promise<{ ok: boolean; message: string }> {
  try {
    return await clearChatImpl(companyId, chatId)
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
