"use server"

import { approveToolActionImpl, discardToolActionImpl, type ApproveResult } from "./approve-impl"

const FAILED: ApproveResult = { ok: false, message: "That didn't go through, so nothing was done. Try again in a moment." }

/** Never a bare `return impl(...)`: a throw would reach the person as Next's redacted production error. */
export async function approveToolAction(companyId: string, id: string): Promise<ApproveResult> {
  try {
    if (typeof companyId !== "string" || typeof id !== "string") return FAILED
    return await approveToolActionImpl(companyId, id)
  } catch {
    return FAILED
  }
}

export async function discardToolAction(companyId: string, id: string): Promise<ApproveResult> {
  try {
    if (typeof companyId !== "string" || typeof id !== "string") return FAILED
    return await discardToolActionImpl(companyId, id)
  } catch {
    return FAILED
  }
}
