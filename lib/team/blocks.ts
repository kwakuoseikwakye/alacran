import { CHECKLIST_ITEM_MAX_CHARS, CHECKLIST_MAX_ITEMS, type ChecklistItem, type LineVerdict, type TestsResult } from "./types"

/** The body of the last <tag>…</tag> block, parsed as JSON; null if none or not JSON. */
function lastBlock(text: string, tag: string): unknown {
  const all = [...text.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi"))]
  const last = all[all.length - 1]
  if (!last) return null
  try { return JSON.parse(last[1]) } catch { return null }
}

export function parseChecklist(text: string): ChecklistItem[] | null {
  const o = lastBlock(text, "checklist") as { items?: unknown } | null
  if (!o || !Array.isArray(o.items) || !o.items.every((s) => typeof s === "string")) return null
  const items = (o.items as string[]).map((s) => s.trim()).filter(Boolean)
  if (!items.length || items.length > CHECKLIST_MAX_ITEMS || items.some((s) => s.length > CHECKLIST_ITEM_MAX_CHARS)) return null
  return items.map((text, i) => ({ id: i + 1, text }))
}

type Verdict = { lines: LineVerdict[]; tests?: TestsResult }

export function parseVerdict(text: string, checklist: ChecklistItem[]): Verdict | null {
  const o = lastBlock(text, "verdict") as { lines?: unknown; tests?: unknown } | null
  if (!o || !Array.isArray(o.lines)) return null
  const lines: LineVerdict[] = []
  for (const l of o.lines as Record<string, unknown>[]) {
    if (!l || typeof l.id !== "number" || typeof l.met !== "boolean" || typeof l.evidence !== "string") return null
    lines.push({ id: l.id, met: l.met, evidence: l.evidence })
  }
  const ids = lines.map((l) => l.id).sort((a, b) => a - b)
  if (ids.length !== checklist.length || !checklist.every((c) => ids.includes(c.id)) || new Set(ids).size !== ids.length) return null
  if (o.tests === undefined) return { lines }
  const t = o.tests as Partial<TestsResult> | null
  // A present-but-malformed tests object fails the parse: dropping it would let a failed test run read as a pass.
  if (!t || typeof t.ran !== "boolean" || typeof t.passed !== "boolean" || typeof t.summary !== "string") return null
  return { lines, tests: { ran: t.ran, passed: t.passed, summary: t.summary } }
}

export const allMet = (v: Verdict): boolean => v.lines.every((l) => l.met) && (!v.tests || !v.tests.ran || v.tests.passed)
