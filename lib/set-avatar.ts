"use server"

import { setAvatarImpl } from "./avatars-registry"

export async function setAvatar(agentId: string, imageUrl: string): Promise<{ ok: true } | { ok: false; message: string }> {
  // A surprise reaches the person as a sentence, never a redacted digest.
  try {
    return await setAvatarImpl(agentId, imageUrl)
  } catch {
    return { ok: false as const, message: "Couldn't save that, so nothing changed. Try again." }
  }
}
