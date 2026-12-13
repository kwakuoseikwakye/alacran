"use server"

import { revalidatePath } from "next/cache"
import { saveAssistantPersonaImpl } from "./settings-impl"
import type { AssistantPersona } from "../assistant/persona"

/**
 * First-run setup and later edits both post here. Takes the fields as one
 * object because they are saved together or not at all.
 */
export async function saveAssistantPersona(
  next: Omit<AssistantPersona, "voiceURI">
): Promise<{ ok: true; persona: AssistantPersona } | { ok: false; message: string }> {
  try {
    const saved = await saveAssistantPersonaImpl(next)
    // Revalidated so every open page picks up the new names and reply language without a reload.
    if (saved.ok) {
      try {
        revalidatePath("/", "layout")
      } catch {
        // The save succeeded; a stale page is not an error.
      }
    }
    return saved
  } catch {
    return { ok: false, message: "Couldn't save that. Try again." }
  }
}
