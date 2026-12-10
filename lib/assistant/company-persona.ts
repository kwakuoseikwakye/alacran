import { readFile, realpath as fsRealpath } from "node:fs/promises"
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

export type AssistantFileDeps = { readFile?: ReadFileFn; realpath?: (p: string) => Promise<string> }

/**
 * The assistant file's text, for both readers (persona here, grants and routines in settings.ts). Throws when it is
 * absent or unreadable, and when it resolves outside the company: a symlinked file or folder must never put another
 * folder's grants, routines or names in a prompt.
 */
export async function readAssistantFile(agentRootPath: string, deps: AssistantFileDeps = {}): Promise<string> {
  const realpath = deps.realpath ?? fsRealpath
  const rootReal = await realpath(agentRootPath)
  const file = await realpath(path.join(agentRootPath, ...COMPANY_PERSONA_RELATIVE_PATH.split("/")))
  if (!file.startsWith(rootReal + path.sep)) throw new Error(`${COMPANY_PERSONA_RELATIVE_PATH} leads outside the company`)
  return (deps.readFile ?? defaultReadFile)(file)
}

export async function readCompanyPersona(
  agentRootPath: string,
  readFileFn: ReadFileFn = defaultReadFile,
  realpath?: (p: string) => Promise<string>
): Promise<AssistantPersona | null> {
  try {
    return normalizePersona(parse(await readAssistantFile(agentRootPath, { readFile: readFileFn, realpath })))
  } catch {
    return null
  }
}
