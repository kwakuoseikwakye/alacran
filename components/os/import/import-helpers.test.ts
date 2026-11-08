import { describe, expect, it } from "vitest"
import type { McpCandidate, SkillCandidate } from "@/lib/import/scan"
import { keyOf, namesOf, noteLines, reasonLine, runImport, skippedLines, IMPORT_FAILED_TEXT, defaultSkillSelection, defaultToolSelection, EMPTY_SCAN_TEXT, isEmptyScan, NEEDS_KEY_NOTE, summaryText, toolState } from "./import-helpers"

const sk = (name: string, blocked?: string): SkillCandidate => ({ name, description: "", source: "Claude", files: 1, bytes: 1, blocked })
const tool = (name: string, p: Partial<McpCandidate>): McpCandidate => ({ name, source: "x", kind: "remote", needsKey: false, importable: true, ...p })

describe("import helpers", () => {
  it("never selects a blocked skill", () => {
    expect(defaultSkillSelection([sk("a"), sk("b", "too big")])).toEqual(["Claude:a"])
  })
  it("does not pre-tick a tool that needs a key, and offers its note", () => {
    const m = [tool("ok", {}), tool("k", { needsKey: true }), tool("s", { kind: "stdio", importable: false })]
    expect(defaultToolSelection(m)).toEqual(["x:ok"])
    expect(toolState(m[1])).toBe("needs-key")
    expect(toolState(m[2])).toBe("unsupported")
    expect(NEEDS_KEY_NOTE).toMatch(/Connected tools/)
  })
  it("words the summary in singular and plural, with skipped reasons as lines", () => {
    expect(summaryText({ skills: 1, tools: 1, skipped: [], notes: [] })).toBe("Brought in 1 skill and 1 tool.")
    const s = { skills: 12, tools: 0, skipped: [{ name: "a", reason: "too big." }, { name: "b", reason: "unsafe name" }], notes: ["x: added."] }
    expect(summaryText(s)).toBe("Brought in 12 skills. 2 skipped.")
    expect(skippedLines(s)).toEqual(["a: too big.", "b: unsafe name."])
    expect(noteLines(s)).toEqual(["x: added."])
    expect(summaryText({ skills: 0, tools: 0, skipped: [], notes: [] })).toBe("Nothing was brought in.")
  })
  it("keys by source and collapses to unique names", () => {
    expect(namesOf([keyOf("A", "x"), keyOf("B", "x"), keyOf("A", "y:z")])).toEqual(["x", "y:z"])
  })
  it("runImport keeps going on action failures and reports a thrown action as an error", async () => {
    const ok = { importSkills: async () => ({ imported: ["a"], skipped: [] }), importMcp: async () => ({ added: ["t"], skipped: [], notes: [{ name: "t", note: "added." }] }) }
    expect(await runImport(["a"], ["t"], ok)).toEqual({ summary: { skills: 1, tools: 1, skipped: [], notes: ["t: added."] } })
    const bad = { ...ok, importSkills: async () => { throw new Error("net") } }
    expect(await runImport(["a"], [], bad)).toEqual({ error: IMPORT_FAILED_TEXT })
    const refused = { ...ok, importSkills: async () => ({ ok: false as const, message: "nope" }) }
    expect(await runImport(["a"], [], refused)).toMatchObject({ summary: { skills: 0, skipped: [{ name: "skills", reason: "nope" }] } })
  })
  it("reason line has one period and a fallback", () => {
    expect(reasonLine(tool("s", { reason: "Looks unusual." }))).toBe("Looks unusual.")
    expect(reasonLine(tool("s", {}))).toBe("Not supported yet.")
    expect(reasonLine(tool("s", { reason: "only secure (https) addresses are supported" }))).toBe("Only secure (https) addresses are supported.")
    expect(reasonLine(tool("s", { kind: "stdio", importable: false, reason: "not supported yet" }))).toBe("Can't bring this in yet: it runs a program on your computer.")
  })
  it("recognises an empty scan", () => {
    expect(isEmptyScan({ skills: [], mcp: [], sources: [] })).toBe(true)
    expect(EMPTY_SCAN_TEXT).toBe("Nothing to bring in from this computer.")
  })
})
