"use server"

import { removeAvatarImpl } from "./avatars-registry"

export async function removeAvatar(agentId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  // A surprise reaches the person as a sentence, never a redacted digest.
  try {
    return await removeAvatarImpl(agentId)
  } catch {
    return { ok: false as const, message: "Couldn't save that, so nothing changed. Try again." }
  }
}
