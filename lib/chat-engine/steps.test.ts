import { describe, it, expect } from "vitest"
import { capDetail, permissionVerb, STEP_DETAIL_MAX, stepFromAcpToolCall, stepFromClaudeToolUse } from "./steps"

const NOW = "2026-12-03T14:21:00Z"
const claude = (name: string, input: Record<string, unknown>) => {
  const s = stepFromClaudeToolUse("t1", name, input, "/c", NOW)
  return { kind: s.kind, title: s.title }
}

describe("stepFromClaudeToolUse", () => {
  it.each([
    ["read", "Read", { file_path: "/c/notes/a.md" }, "read", "Read notes/a.md"],
    ["edit", "Edit", { file_path: "/c/notes/a.md" }, "edit", "Edited notes/a.md"],
    ["write", "Write", { file_path: "/c/notes/b.md" }, "create", "Wrote notes/b.md"],
    ["grep", "Grep", { pattern: "renewal", path: "/c/notes" }, "search", 'Searched "renewal" in notes/'],
    ["glob", "Glob", { pattern: "**/*.md" }, "search", "Listed files matching **/*.md"],
    ["bash", "Bash", { command: "git status" }, "command", "Ran git status"],
    ["mcp", "mcp__notion__search", {}, "tool", "Used notion: search"],
    ["outside root", "Read", { file_path: "/etc/hosts" }, "read", "Read /etc/hosts"],
    ["unknown", "Frobnicate", {}, "other", "Frobnicate"],
  ])("%s", (_case, name, input, kind, title) => {
    expect(claude(name, input)).toEqual({ kind, title })
  })

  it("bash-long: a 300-character command is cut to 120 with an ellipsis", () => {
    const s = claude("Bash", { command: `echo ${"x".repeat(295)}` })
    expect(s.kind).toBe("command")
    expect(s.title.length).toBeLessThanOrEqual(120)
    expect(s.title.endsWith("…")).toBe(true)
  })

  it("starts running, at the time given", () => {
    expect(stepFromClaudeToolUse("t9", "Read", { file_path: "/c/x" }, "/c", NOW)).toMatchObject({ id: "t9", status: "running", startedAt: NOW })
  })
})

describe("stepFromAcpToolCall", () => {
  it("execute is a command", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", kind: "execute", title: "git status" }, "/c", NOW).kind).toBe("command")
  })
  it("an edit with a location names the file", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", kind: "edit", locations: [{ path: "/c/x.md" }] }, "/c", NOW)).toMatchObject({ kind: "edit", title: "Edited x.md" })
  })
  it("no kind is other, using its title", () => {
    expect(stepFromAcpToolCall({ toolCallId: "a", title: "Thinking about it" }, "/c", NOW)).toMatchObject({ kind: "other", title: "Thinking about it" })
  })
})

describe("capDetail (Review Focus 4)", () => {
  it("cuts a huge text and says how much was left out", () => {
    const out = capDetail("y".repeat(50_000))
    expect(out.length).toBeLessThanOrEqual(STEP_DETAIL_MAX + 40)
    expect(out.endsWith("\n… (30,000 more characters)")).toBe(true)
  })
  it("leaves a short text alone", () => {
    expect(capDetail("ok")).toBe("ok")
  })
})

describe("permissionVerb", () => {
  it("maps every kind to a plain verb", () => {
    expect(["command", "edit", "create", "delete", "move", "tool", "fetch", "read", "search", "other"].map((k) => permissionVerb(k as never))).toEqual([
      "run", "edit", "create", "delete", "move", "use", "fetch", "read", "search", "do",
    ])
  })
})
