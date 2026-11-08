import { describe, expect, it } from "vitest"
import type { McpCandidate, SkillCandidate } from "@/lib/import/scan"
import { defaultSkillSelection, defaultToolSelection, EMPTY_SCAN_TEXT, isEmptyScan, NEEDS_KEY_NOTE, summaryText, toolState } from "./import-helpers"

const sk = (name: string, blocked?: string): SkillCandidate => ({ name, description: "", source: "Claude", files: 1, bytes: 1, blocked })
const tool = (name: string, p: Partial<McpCandidate>): McpCandidate => ({ name, source: "x", kind: "remote", needsKey: false, importable: true, ...p })

describe("import helpers", () => {
  it("never selects a blocked skill", () => {
    expect(defaultSkillSelection([sk("a"), sk("b", "too big")])).toEqual(["a"])
  })
  it("does not pre-tick a tool that needs a key, and offers its note", () => {
    const m = [tool("ok", {}), tool("k", { needsKey: true }), tool("s", { kind: "stdio", importable: false })]
    expect(defaultToolSelection(m)).toEqual(["ok"])
    expect(toolState(m[1])).toBe("needs-key")
    expect(toolState(m[2])).toBe("unsupported")
    expect(NEEDS_KEY_NOTE).toMatch(/Connected tools/)
  })
  it("words the summary in singular and plural, with skipped reasons", () => {
    expect(summaryText({ skills: 1, tools: 1, skipped: [], notes: [] })).toBe("Brought in 1 skill and 1 tool.")
    expect(summaryText({ skills: 12, tools: 0, skipped: [{ name: "a", reason: "too big" }, { name: "b", reason: "unsafe name" }], notes: [] })).toBe(
      "Brought in 12 skills. 2 skipped: a (too big), b (unsafe name)."
    )
    expect(summaryText({ skills: 0, tools: 0, skipped: [], notes: [] })).toBe("Nothing was brought in.")
  })
  it("recognises an empty scan", () => {
    expect(isEmptyScan({ skills: [], mcp: [], sources: [] })).toBe(true)
    expect(EMPTY_SCAN_TEXT).toBe("Nothing to bring in from this Mac.")
  })
})
