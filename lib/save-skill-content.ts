"use server"

import { saveSkillContentImpl } from "./save-skill-content-impl"

export async function saveSkillContent(
  filePath: string,
  newContent: string,
  customMessage?: string
): Promise<{ saved: boolean; message: string }> {
  // Never a bare `return impl(...)`: a throw would reach the person as Next's redacted digest.
  try {
    return await saveSkillContentImpl(filePath, newContent, undefined, customMessage)
  } catch (err) {
    return { saved: false, message: err instanceof Error ? err.message : String(err) }
  }
}
