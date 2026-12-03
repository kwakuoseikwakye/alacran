import { promises as fs } from "node:fs"
import path from "node:path"
import { parse } from "yaml"
import { COMPANY_PERSONA_RELATIVE_PATH } from "./company-persona"
import { parseRoutines, type Routine } from "./routine-def"

/**
 * The company's assistant settings: the same committed file as its persona
 * (company-persona.ts), which ignores these keys. `tools:` are the connected
 * tools the assistant may use; `routines:` are its scheduled messages (whether
 * each runs is per computer, routines.ts). Never `bots/`, AGENTS.md or CLAUDE.md.
 */
export const ASSISTANT_SETTINGS_FILE = COMPANY_PERSONA_RELATIVE_PATH

export type AssistantSettings = {
  tools: string[]
  routines: Routine[]
  /** Entries in `routines:` that couldn't be read (skipped, never thrown). */
  routinesSkipped?: number
}

export type SettingsDeps = {
  readFile?: (p: string) => Promise<string>
  realpath?: (p: string) => Promise<string>
}

const EMPTY: AssistantSettings = { tools: [], routines: [] }
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

/** Never throws: absent, unreadable, or a file that leads outside the company all read as nothing set. */
export async function readAssistantSettings(rootPath: string, deps: SettingsDeps = {}): Promise<AssistantSettings> {
  const readFile = deps.readFile ?? ((p) => fs.readFile(p, "utf8"))
  const realpath = deps.realpath ?? fs.realpath
  try {
    const rootReal = await realpath(rootPath)
    const file = await realpath(path.join(rootPath, ...ASSISTANT_SETTINGS_FILE.split("/")))
    // A symlinked settings file must never put another folder's grants in a prompt.
    if (!file.startsWith(rootReal + path.sep)) return { ...EMPTY }
    const raw = parse(await readFile(file))
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...EMPTY }
    const { routines, skipped } = parseRoutines(raw.routines)
    return { tools: strings(raw.tools), routines, ...(skipped ? { routinesSkipped: skipped } : {}) }
  } catch {
    return { ...EMPTY }
  }
}
