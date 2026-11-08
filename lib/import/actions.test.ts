import { beforeEach, describe, expect, it, vi } from "vitest"

const importSkillsImpl = vi.fn()
const importMcpImpl = vi.fn()
vi.mock("@/lib/skills/library", () => ({ importSkillsImpl, importMcpImpl }))
vi.mock("@/lib/import/scan", () => ({ scanThisMac: vi.fn(async () => { throw new Error("boom") }) }))

const { importSkills, importMcp, scanThisMacAction } = await import("./actions")

beforeEach(() => {
  importSkillsImpl.mockReset()
  importMcpImpl.mockReset()
})

describe("import actions", () => {
  const bad: unknown[] = [undefined, null, "writer", { 0: "writer" }, [1], ["x".repeat(101)], Array(201).fill("a")]

  it.each(bad)("refuses %#: bad input, without throwing or importing", async (input) => {
    await expect(importSkills(input as string[])).resolves.toEqual({ ok: false, message: expect.any(String) })
    await expect(importMcp(input as string[])).resolves.toEqual({ ok: false, message: expect.any(String) })
    expect(importSkillsImpl).not.toHaveBeenCalled()
    expect(importMcpImpl).not.toHaveBeenCalled()
  })

  it("passes good input through and turns a throw into a sentence", async () => {
    importSkillsImpl.mockResolvedValue({ imported: ["a"], skipped: [] })
    await expect(importSkills(["a"])).resolves.toEqual({ ok: true, imported: ["a"], skipped: [] })
    importMcpImpl.mockRejectedValue(new Error("disk full"))
    await expect(importMcp(["a"])).resolves.toEqual({ ok: false, message: "disk full" })
  })

  it("scan never throws", async () => {
    await expect(scanThisMacAction()).resolves.toEqual({ skills: [], mcp: [], sources: [] })
  })
})
