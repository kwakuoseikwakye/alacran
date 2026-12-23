"use server"

import { saveGoogleAccountsImpl } from "./save-google-accounts-impl"

export async function saveGoogleAccounts(
  agentId: string,
  accounts: string[]
): Promise<{ ok: true } | { ok: false; message: string }> {
  // A surprise reaches the person as a sentence, never a redacted digest.
  try {
    return await saveGoogleAccountsImpl(agentId, accounts)
  } catch {
    return { ok: false as const, message: "Couldn't save that, so nothing changed. Try again." }
  }
}
