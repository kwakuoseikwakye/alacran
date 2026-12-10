"use server"

import { revalidatePath } from "next/cache"
import {
  saveAssistantPersonaImpl,
  saveReadAloudImpl,
  saveSpeakerImpl,
  removeElevenLabsKeyImpl,
  saveSystemVoiceImpl,
} from "./settings-impl"
import type { AssistantPersona } from "../assistant/persona"

type Saved = { ok: true } | { ok: false; message: string }

/**
 * A throw from a bare `return impl(...)` reaches the client as Next's redacted
 * production digest, so every save here answers in words instead.
 */
async function answer(save: () => Promise<Saved>): Promise<Saved> {
  try {
    const result = await save()
    if (result.ok) {
      try {
        revalidatePath("/", "layout")
      } catch {
        // The save succeeded; a stale page is not an error.
      }
    }
    return result
  } catch {
    return { ok: false, message: "Couldn't save that. Try again." }
  }
}

/**
 * First-run setup and later edits both post here. Takes the fields as one
 * object because they are saved together or not at all.
 */
export async function saveAssistantPersona(
  next: Omit<AssistantPersona, "voiceURI">
): Promise<{ ok: true; persona: AssistantPersona } | { ok: false; message: string }> {
  try {
    const saved = await saveAssistantPersonaImpl(next)
    // Revalidated so Preferences › Voice, on the same page, picks up the new reply language and
    // the now-existing persona without a reload.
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

export async function saveReadAloud(on: boolean): Promise<Saved> {
  // `=== true`: a crafted truthy string from a client must not switch it on.
  return answer(() => saveReadAloudImpl(on === true))
}

/** The key is write-only: it goes in here and never comes back out. */
export async function saveSpeaker(speaker: string, key?: string, voiceId?: string): Promise<Saved> {
  return answer(() =>
    saveSpeakerImpl(
      speaker,
      typeof key === "string" ? key : undefined,
      typeof voiceId === "string" ? voiceId : undefined
    )
  )
}

export async function saveSystemVoice(voiceURI: string): Promise<Saved> {
  return answer(() => saveSystemVoiceImpl(voiceURI))
}

export async function removeElevenLabsKey(): Promise<Saved> {
  return answer(() => removeElevenLabsKeyImpl())
}
