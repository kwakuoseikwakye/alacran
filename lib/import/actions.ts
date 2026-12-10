"use server"

import { scanThisMac, type ScanResult } from "@/lib/import/scan"
import { importMcpImpl, importSkillsImpl, removeLibrarySkillImpl } from "@/lib/skills/library"

// The client sends names only; the Impls re-scan server-side and resolve each name there, so no
// path from the browser is ever used. Bad input and any surprise come back as a sentence (v91).
const MAX_NAMES = 200
const MAX_NAME = 100

function validNames(input: unknown): input is string[] {
  return (
    Array.isArray(input) &&
    input.length <= MAX_NAMES &&
    input.every((n) => typeof n === "string" && n.length > 0 && n.length <= MAX_NAME)
  )
}

const failure = (err: unknown) => ({ ok: false as const, message: err instanceof Error ? err.message : String(err) })
const BAD_INPUT = { ok: false as const, message: "That list of names isn't usable." }

/** The scan is already secret-free: values are reduced to flags where they are read. */
export async function scanThisMacAction(): Promise<ScanResult> {
  try {
    return await scanThisMac()
  } catch {
    return { skills: [], mcp: [], sources: [] }
  }
}

export async function importSkills(names: string[]) {
  if (!validNames(names)) return BAD_INPUT
  try {
    return { ok: true as const, ...(await importSkillsImpl(names)) }
  } catch (err) {
    return failure(err)
  }
}

export async function importMcp(names: string[]) {
  if (!validNames(names)) return BAD_INPUT
  try {
    return { ok: true as const, ...(await importMcpImpl(names)) }
  } catch (err) {
    return failure(err)
  }
}

/** Removes one skill from the app's library. Companies keep their own copies. */
export async function removeLibrarySkill(name: string) {
  if (typeof name !== "string" || name.length === 0 || name.length > MAX_NAME) {
    return { ok: false as const, message: "That isn't a skill name." }
  }
  try {
    return await removeLibrarySkillImpl(name)
  } catch {
    // A raw rm/realpath error names paths and errno codes; the person needs a sentence.
    return { ok: false as const, message: "Couldn't remove that skill right now." }
  }
}
