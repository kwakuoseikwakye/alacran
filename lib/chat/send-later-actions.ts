"use server"

import { cancelChatSend, queueChatSend } from "./send-later"

const FAILED = "That didn't go through. Try again in a moment."

/** "Send it at <time>". The time is read from the stored failure on the server, never taken from here. */
export async function sendChatLater(companyId: string, turnId: string): Promise<{ ok: boolean; message: string; label?: string }> {
  try {
    if (typeof companyId !== "string" || typeof turnId !== "string") return { ok: false, message: FAILED }
    const result = await queueChatSend(companyId, turnId)
    return result.ok ? { ok: true, message: result.message, label: result.label } : result
  } catch {
    return { ok: false, message: FAILED }
  }
}

export async function cancelChatLater(companyId: string, turnId: string): Promise<{ ok: boolean; message: string }> {
  try {
    if (typeof companyId !== "string" || typeof turnId !== "string") return { ok: false, message: FAILED }
    return await cancelChatSend(companyId, turnId)
  } catch {
    return { ok: false, message: FAILED }
  }
}
