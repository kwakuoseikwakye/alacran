import type { McpCandidate, ScanResult, SkillCandidate } from "@/lib/import/scan"

export type Skipped = { name: string; reason: string }
export type ImportSummary = { skills: number; tools: number; skipped: Skipped[]; notes: string[] }

export const EMPTY_SCAN_TEXT = "Nothing to bring in from this Mac."

export const isEmptyScan = (s: ScanResult) => s.skills.length === 0 && s.mcp.length === 0

/** Only importable skills start ticked; a blocked one can never be selected. */
export const defaultSkillSelection = (skills: SkillCandidate[]) => skills.filter((s) => !s.blocked).map((s) => s.name)

/** Importable tools start ticked unless they need a key; unsupported ones are never selectable. */
export const defaultToolSelection = (mcp: McpCandidate[]) => mcp.filter((m) => m.importable && !m.needsKey).map((m) => m.name)

export const toolState = (m: McpCandidate): "ready" | "needs-key" | "unsupported" =>
  !m.importable ? "unsupported" : m.needsKey ? "needs-key" : "ready"

export const NEEDS_KEY_NOTE = "Needs your key — you'll add it in Connected tools."

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function summaryText(s: ImportSummary): string {
  const parts: string[] = []
  if (s.skills) parts.push(plural(s.skills, "skill", "skills"))
  if (s.tools) parts.push(plural(s.tools, "tool", "tools"))
  let out = parts.length ? `Brought in ${parts.join(" and ")}.` : "Nothing was brought in."
  if (s.skipped.length) out += ` ${s.skipped.length} skipped: ${s.skipped.map((k) => `${k.name} (${k.reason})`).join(", ")}.`
  for (const n of s.notes) out += ` ${n}`
  return out
}
