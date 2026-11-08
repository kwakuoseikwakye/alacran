"use server"

import { cancelChatSend, queueChatSend } from "./send-later"

const FAILED = "That didn't go through. Try again in a moment."

/** "Send it at <time>". The time is read from the stored failure on the server, never taken from here. */
const strings = (...v: unknown[]) => v.every((x) => typeof x === "string")

export async function sendChatLater(companyId: string, botSlug: string, chatId: string, turnId: string): Promise<{ ok: boolean; message: string; label?: string }> {
  try {
    if (!strings(companyId, botSlug, chatId, turnId)) return { ok: false, message: FAILED }
    const result = await queueChatSend({ companyId, botSlug, chatId }, turnId)
    return result.ok ? { ok: true, message: result.message, label: result.label } : result
  } catch {
    return { ok: false, message: FAILED }
  }
}

export async function cancelChatLater(companyId: string, botSlug: string, chatId: string, turnId: string): Promise<{ ok: boolean; message: string }> {
  try {
    if (!strings(companyId, botSlug, chatId, turnId)) return { ok: false, message: FAILED }
    return await cancelChatSend({ companyId, botSlug, chatId }, turnId)
  } catch {
    return { ok: false, message: FAILED }
  }
}
