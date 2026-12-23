"use server"

import { saveCompanyCredentialImpl } from "./save-company-credential-impl"

export async function saveCompanyCredential(agentId: string, key: string, value: string) {
  // A surprise reaches the person as a sentence, never a redacted digest.
  try {
    return await saveCompanyCredentialImpl(agentId, key, value)
  } catch {
    return { ok: false as const, message: "Couldn't save that, so nothing changed. Try again." }
  }
}
