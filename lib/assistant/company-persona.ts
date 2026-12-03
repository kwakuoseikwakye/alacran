import { readFile } from "node:fs/promises"
import path from "node:path"
import { parse } from "yaml"
import { normalizePersona, type AssistantPersona } from "./persona"

export type ReadFileFn = (filePath: string) => Promise<string>
const defaultReadFile: ReadFileFn = (filePath) => readFile(filePath, "utf-8")

/**
 * This company's assistant, in the company's own repo — same tier and same
 * shape as definitions/integrations/google.yaml. A company that never sets
 * one falls back to the machine persona and behaves exactly as before.
 *
 * Committed, unlike .env: a persona is a company fact, not a secret.
 *
 * The same file holds the assistant's tool grants and routines (settings.ts),
 * which this reader ignores. Its writers edit one key at a time
 * (mutations.ts), so nothing here may rewrite the whole file.
 */
export const COMPANY_PERSONA_RELATIVE_PATH = "definitions/integrations/assistant.yaml"

export async function readCompanyPersona(
  agentRootPath: string,
  readFileFn: ReadFileFn = defaultReadFile
): Promise<AssistantPersona | null> {
  try {
    const raw = await readFileFn(path.join(agentRootPath, COMPANY_PERSONA_RELATIVE_PATH))
    return normalizePersona(parse(raw))
  } catch {
    return null
  }
}
