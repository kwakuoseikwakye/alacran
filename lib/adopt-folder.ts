"use server"

import path from "node:path"
import { addCompanyMemoryImpl, adoptFolderImpl } from "./adopt-folder-impl"
import type { RegisteredCompany } from "./companies-registry"
import { resolveTemplatesDir, validateCompanyPath } from "./template-paths"

export async function adoptFolder(
  name: string,
  rootPath: string
): Promise<{ ok: true; company: RegisteredCompany; added: string[] } | { ok: false; message: string }> {
  const pathValidation = validateCompanyPath(rootPath)
  if (!pathValidation.ok) {
    return { ok: false, message: pathValidation.error }
  }

  let templatesDir: string
  try {
    templatesDir = resolveTemplatesDir()
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    }
  }

  const BUNDLED_TEMPLATE_PATH = path.join(templatesDir, "company-starter")
  return adoptFolderImpl(name, pathValidation.normalizedPath, BUNDLED_TEMPLATE_PATH)
}

/** "Add company memory" for a company that started empty. Always a sentence, never a throw. */
export async function addCompanyMemory(companyId: string): Promise<{ ok: true; added: string[] } | { ok: false; message: string }> {
  try {
    if (typeof companyId !== "string") return { ok: false, message: "I can't find that company." }
    return await addCompanyMemoryImpl(companyId, path.join(resolveTemplatesDir(), "company-starter"))
  } catch {
    return { ok: false, message: "That didn't go through, so nothing was added. Try again." }
  }
}
