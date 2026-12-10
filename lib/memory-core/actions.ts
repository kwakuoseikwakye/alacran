"use server"

import { discardProposal, keepProposal } from "./proposals"

export type MemoryActionResult = { ok: boolean; message: string }

const FAILED = "That didn't go through, so nothing changed. Try again in a moment."

/**
 * Keep and Discard for a waiting save, from the chat or from Approvals: both
 * call the same core function, so a decision made in one shows in the other.
 * Never a bare `return impl(...)`: a throw would reach the person as Next's
 * redacted production error instead of a sentence.
 */
export async function keepMemoryProposal(companyId: string, id: string, edits?: string[]): Promise<MemoryActionResult> {
  try {
    if (typeof companyId !== "string" || typeof id !== "string") return { ok: false, message: FAILED }
    const result = await keepProposal(companyId, id, edits)
    return { ok: result.ok, message: result.message }
  } catch {
    return { ok: false, message: FAILED }
  }
}

export async function discardMemoryProposal(companyId: string, id: string): Promise<MemoryActionResult> {
  try {
    if (typeof companyId !== "string" || typeof id !== "string") return { ok: false, message: FAILED }
    const result = await discardProposal(companyId, id)
    return { ok: result.ok, message: result.message }
  } catch {
    return { ok: false, message: FAILED }
  }
}
