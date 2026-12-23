"use server"

import { removeCompanyImpl } from "./companies-registry"

export async function removeCompany(id: string): Promise<{ ok: true } | { ok: false; message: string }> {
  // A surprise reaches the person as a sentence, never a redacted digest.
  try {
    return await removeCompanyImpl(id)
  } catch {
    return { ok: false as const, message: "Couldn't save that, so nothing changed. Try again." }
  }
}
