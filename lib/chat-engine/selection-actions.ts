"use server"

import type { ChatRef } from "@/lib/chat/conversation"
import { saveSelectionImpl, type SelectionScope } from "./selection"
import type { Selection } from "./types"

/** The picker's and the level pill's save. Never throws (v91): a refusal is a sentence. */
export async function saveChatSelection(ref: ChatRef, selection: Selection | null, scope: SelectionScope): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    return await saveSelectionImpl(ref, selection, scope)
  } catch {
    return { ok: false, message: "Couldn't save that choice, so nothing changed. Try again." }
  }
}
