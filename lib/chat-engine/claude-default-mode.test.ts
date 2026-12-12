import { describe, it, expect } from "vitest"
import { readClaudeDefaultLevel } from "./claude-default-mode"

const files = (m: Record<string, string>) => ({
  reads: [] as string[],
  readFile: async function (this: { reads: string[] }, p: string) {
    this.reads.push(p)
    if (!(p in m)) throw new Error("ENOENT")
    return m[p]
  },
})
const mode = (v: unknown) => JSON.stringify({ permissions: { defaultMode: v } })
const env = { CLAUDE_CONFIG_DIR: "/cfg", HOME: "/home/x" }
const L = "/co/.claude/settings.local.json"
const P = "/co/.claude/settings.json"
const U = "/cfg/settings.json"
const run = (m: Record<string, string>) => {
  const f = files(m)
  return readClaudeDefaultLevel("/co", { readFile: (p) => f.readFile.call(f, p), env }).then((level) => ({ level, reads: f.reads }))
}

describe("readClaudeDefaultLevel", () => {
  it("maps auto, acceptEdits and default", async () => {
    // The owner's Terminal runs Claude Code with `defaultMode: "auto"`, which is the app's Auto (2026-12-12).
    expect((await run({ [P]: mode("auto") })).level).toBe("auto-edits")
    expect((await run({ [P]: mode("acceptEdits") })).level).toBe("auto-edits")
    expect((await run({ [P]: mode("default") })).level).toBe("ask")
  })
  it("checks local, project, then user, in that order", async () => {
    expect((await run({ [L]: mode("default"), [P]: mode("acceptEdits") })).level).toBe("ask")
    expect((await run({ [U]: mode("acceptEdits") })).reads).toEqual([L, P, U])
  })
  it("uses HOME/.claude without CLAUDE_CONFIG_DIR", async () => {
    const f = files({ "/home/x/.claude/settings.json": mode("acceptEdits") })
    expect(await readClaudeDefaultLevel("/co", { readFile: (p) => f.readFile.call(f, p), env: { HOME: "/home/x" } })).toBe("auto-edits")
  })
  it("an unmapped mode gives null and later files are not read", async () => {
    for (const m of ["plan", "bypassPermissions", "dontAsk", "nonsense"]) {
      const r = await run({ [L]: mode(m), [U]: mode("acceptEdits") })
      expect(r.level).toBeNull()
      expect(r.reads).toEqual([L])
    }
  })
  it("invalid, non-object and wrongly-typed files fall through to the next", async () => {
    for (const bad of ["{nope", "[]", "null", "5", JSON.stringify({ permissions: "x" }), mode(7), JSON.stringify({ permissions: {} })]) {
      expect((await run({ [L]: bad, [U]: mode("acceptEdits") })).level).toBe("auto-edits")
    }
  })
  it("none set gives null, and never throws", async () => {
    expect((await run({})).level).toBeNull()
    expect(await readClaudeDefaultLevel("/co", { readFile: async () => { throw new Error("x") }, env })).toBeNull()
  })
})
