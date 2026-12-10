import type { McpCandidate, ScanResult, SkillCandidate } from "@/lib/import/scan"

export type Skipped = { name: string; reason: string }
export type ImportSummary = { skills: number; tools: number; skipped: Skipped[]; notes: string[] }

export const EMPTY_SCAN_TEXT = "Nothing to bring in from this computer."

export const isEmptyScan = (s: ScanResult) => s.skills.length === 0 && s.mcp.length === 0

/** Only importable skills start ticked; a blocked one can never be selected. */
export const defaultSkillSelection = (skills: SkillCandidate[]) => skills.filter((s) => !s.blocked).map((s) => keyOf(s.source, s.name))

/** Importable tools start ticked unless they need a key; unsupported ones are never selectable. */
export const defaultToolSelection = (mcp: McpCandidate[]) => mcp.filter((m) => m.importable && !m.needsKey).map((m) => keyOf(m.source, m.name))

export const toolState = (m: McpCandidate): "ready" | "needs-key" | "unsupported" =>
  !m.importable ? "unsupported" : m.needsKey ? "needs-key" : "ready"

export const NEEDS_KEY_NOTE = "Needs your key — you'll add it in Connected tools."

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const sentence = (s: string) => s.trim().replace(/[.\s]+$/, "")

export const keyOf = (source: string, name: string) => `${source}:${name}`
/** Selections are keyed by source:name; the actions take names, so collapse to unique names. */
export const namesOf = (keys: string[]) => [...new Set(keys.map((k) => k.slice(k.indexOf(":") + 1)))]

export const SCAN_FAILED_TEXT = "Couldn't look at this Mac just now."
export const IMPORT_FAILED_TEXT = "Something went wrong bringing them in. Try again."

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Why a tool can't come in, as a sentence. A local (stdio) tool says what it would do. */
export const reasonLine = (m: McpCandidate) =>
  m.kind === "stdio"
    ? "Can't bring this in yet: it runs a program on your computer."
    : m.reason
      ? capital(sentence(m.reason)) + "."
      : "Not supported yet."

/** Headline only; skipped items and notes render as a list from `skippedLines` / `noteLines`. */
export function summaryText(s: ImportSummary): string {
  const parts: string[] = []
  if (s.skills) parts.push(plural(s.skills, "skill", "skills"))
  if (s.tools) parts.push(plural(s.tools, "tool", "tools"))
  const head = parts.length ? `Brought in ${parts.join(" and ")}.` : "Nothing was brought in."
  return s.skipped.length ? `${head} ${s.skipped.length} skipped.` : head
}
export const skippedLines = (s: ImportSummary) => s.skipped.map((k) => `${k.name}: ${sentence(k.reason)}.`)
export const noteLines = (s: ImportSummary) => s.notes.map((n) => `${sentence(n)}.`)

type SkillsRes = { imported: string[]; skipped: Skipped[] } | { ok: false; message: string }
type ToolsRes = { added: string[]; skipped: Skipped[]; notes: { name: string; note: string }[] } | { ok: false; message: string }

/** Runs both imports. A thrown/rejected action becomes `{ error }` so the caller keeps the list. */
export async function runImport(
  skills: string[],
  tools: string[],
  api: { importSkills: (n: string[]) => Promise<SkillsRes>; importMcp: (n: string[]) => Promise<ToolsRes> }
): Promise<{ summary: ImportSummary } | { error: string }> {
  try {
    const skipped: Skipped[] = []
    const notes: string[] = []
    let skillCount = 0
    let toolCount = 0
    if (skills.length) {
      const r = await api.importSkills(skills)
      if ("imported" in r) {
        skillCount = r.imported.length
        skipped.push(...r.skipped)
      } else skipped.push({ name: "skills", reason: r.message })
    }
    if (tools.length) {
      const r = await api.importMcp(tools)
      if ("added" in r) {
        toolCount = r.added.length
        skipped.push(...r.skipped)
        notes.push(...r.notes.map((n) => `${n.name}: ${n.note}`))
      } else skipped.push({ name: "tools", reason: r.message })
    }
    return { summary: { skills: skillCount, tools: toolCount, skipped, notes } }
  } catch {
    return { error: IMPORT_FAILED_TEXT }
  }
}
