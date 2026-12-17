"use server"

import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { isChatRef } from "./conversation"
import { chatSetupImpl, saveChatSetupImpl, type ChatSetupInput, type ChatSetupView } from "./setup"
import { readMeta, renameChat as renameChatImpl, togglePin, toggleReaction, type ChatMeta } from "./meta"

const FAILED = "That didn't go through. Try again in a moment."
type Result = { ok: boolean; message?: string; meta?: ChatMeta }

// Domain parameters only; never throws (a throw reaches the page as a redacted digest).
async function known(companyId: string, chatId: string): Promise<string | null> {
  if (typeof companyId !== "string" || typeof chatId !== "string" || !isChatRef({ companyId, chatId })) return "That isn't a chat Alacrán keeps."
  return (await getEffectiveAgents()).some((a) => a.id === companyId) ? null : "That company isn't on this computer."
}

export async function reactToCard(companyId: string, chatId: string, cardId: string, emoji: string): Promise<Result> {
  try {
    const bad = await known(companyId, chatId)
    return bad ? { ok: false, message: bad } : await toggleReaction({ companyId, chatId }, cardId, emoji)
  } catch {
    return { ok: false, message: FAILED }
  }
}

export async function pinCard(companyId: string, chatId: string, cardId: string): Promise<Result> {
  try {
    const bad = await known(companyId, chatId)
    return bad ? { ok: false, message: bad } : await togglePin({ companyId, chatId }, cardId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

export async function getChatMeta(companyId: string, chatId: string): Promise<Result> {
  try {
    const bad = await known(companyId, chatId)
    return bad ? { ok: false, message: bad } : { ok: true, meta: await readMeta({ companyId, chatId }) }
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Rename, from the sidebar's chat menu. An empty title goes back to the chat's first message. */
export async function renameChat(companyId: string, chatId: string, title: string): Promise<Result> {
  try {
    const bad = await known(companyId, chatId)
    return bad ? { ok: false, message: bad } : await renameChatImpl({ companyId, chatId }, title)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** What "Set up" shows: what is saved (nothing yet for "new"), and the departments and skills to pick from. */
export async function getChatSetup(companyId: string, chatId: string): Promise<ChatSetupView> {
  try {
    return await chatSetupImpl(companyId, chatId)
  } catch {
    return { ok: false, message: FAILED }
  }
}

/** Saves a chat's name, icon, focus and standing instruction. `create`: a chat with no messages yet. */
export async function saveChatSetup(companyId: string, chatId: string, input: ChatSetupInput, create: boolean): Promise<{ ok: true; chatId: string; message: string } | { ok: false; message: string }> {
  try {
    return await saveChatSetupImpl(companyId, chatId, input, create)
  } catch {
    return { ok: false, message: FAILED }
  }
}
