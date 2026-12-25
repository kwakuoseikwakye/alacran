"use server"

import { setScriptAccessImpl } from "./access"

/** Preferences, Advanced: "Scripts can open chats". Never returns the key. */
export async function setScriptAccess(on: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
  return setScriptAccessImpl(on === true)
}
