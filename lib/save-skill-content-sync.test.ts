import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

vi.mock("./resolve-known-skill", () => ({ resolveWritableSkillPath: vi.fn() }))

import { resolveWritableSkillPath } from "./resolve-known-skill"
import { saveSkillContentImpl } from "./save-skill-content-impl"

let root: string
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "save-shared-"))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function put(rel: string, text: string) {
  const file = path.join(root, ...rel.split("/"))
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
  return file
}
const allow = (realPath: string) =>
  vi.mocked(resolveWritableSkillPath).mockResolvedValue({ ok: true, realPath, agentRootPath: root })

describe("saveSkillContentImpl on a shared skill", () => {
  it("regenerates each agent's copy and commits the copies with the edit", async () => {
    const file = await put(".agents/skills/probe/SKILL.md", "---\nname: probe\n---\nold\n")
    allow(file)
    const calls: string[][] = []

    const result = await saveSkillContentImpl(file, "---\nname: probe\n---\nnew\n", async (_c, args) => (calls.push(args), { stdout: "", stderr: "" }))

    expect(result.saved).toBe(true)
    expect(await readFile(path.join(root, ".claude/skills/probe/SKILL.md"), "utf-8")).toContain("new")
    const added = calls.find((args) => args.includes("add"))!
    for (const expected of [".agents/skills/probe/SKILL.md", ".claude/skills/probe", ".kiro/skills/probe", ".agents/mirror.json"]) {
      expect(added).toContain(expected)
    }
  })

  it("still saves and commits the edit when git refuses the generated copies (a repo that ignores .claude or .kiro)", async () => {
    const file = await put(".agents/skills/probe/SKILL.md", "---\nname: probe\n---\nold\n")
    allow(file)
    const committed: string[][] = []
    const execFn = async (_c: string, args: string[]) => {
      // What `git add` does with an ignored path: it fails, and nothing is committed.
      if (args.includes("add") && args.some((arg) => arg.startsWith(".kiro/") || arg.startsWith(".claude/"))) throw new Error("paths are ignored")
      if (args.includes("commit")) committed.push(args)
      return { stdout: "", stderr: "" }
    }

    const result = await saveSkillContentImpl(file, "---\nname: probe\n---\nnew\n", execFn)

    expect(result).toEqual({ saved: true, message: "Saved and committed" })
    expect(committed).toHaveLength(1)
    expect(committed[0]).toContain(".agents/skills/probe/SKILL.md")
    expect(await readFile(path.join(root, ".claude/skills/probe/SKILL.md"), "utf-8")).toContain("new")
  })

  it("does not create the shared folder when a skill outside it is edited", async () => {
    const file = await put(".claude/skills/other/SKILL.md", "---\nname: other\n---\nold\n")
    allow(file)

    await saveSkillContentImpl(file, "---\nname: other\n---\nnew\n", async () => ({ stdout: "", stderr: "" }))

    await expect(stat(path.join(root, ".agents"))).rejects.toThrow()
  })

  // AC22: any file in an owned skill, not only SKILL.md, reaches every agent's copy in the same commit.
  it("editing a reference file updates and commits its mirrors", async () => {
    await put(".agents/skills/probe/SKILL.md", "---\nname: probe\n---\n")
    const file = await put(".agents/skills/probe/references/x.md", "old\n")
    allow(file)
    const calls: string[][] = []

    const result = await saveSkillContentImpl(file, "new\n", async (_c, args) => (calls.push(args), { stdout: "", stderr: "" }))

    expect(result.saved).toBe(true)
    expect(await readFile(path.join(root, ".claude/skills/probe/references/x.md"), "utf-8")).toBe("new\n")
    expect(await readFile(path.join(root, ".kiro/skills/probe/references/x.md"), "utf-8")).toBe("new\n")
    const commit = calls.find((args) => args.includes("commit"))!
    for (const expected of [".agents/skills/probe/references/x.md", ".claude/skills/probe", ".kiro/skills/probe", ".agents/mirror.json"]) {
      expect(commit).toContain(expected)
    }
  })

  // AC23: a file that isn't text would be corrupted by a round trip through the editor.
  it("refuses a file holding a NUL byte and leaves it byte-identical", async () => {
    const bytes = Buffer.from([0x50, 0x4e, 0x47, 0x00, 0xff, 0x0a])
    const file = path.join(root, ".agents/skills/probe/image.png")
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, bytes)
    allow(file)
    const calls: string[][] = []

    const result = await saveSkillContentImpl(file, "text\n", async (_c, args) => (calls.push(args), { stdout: "", stderr: "" }))

    expect(result).toEqual({ saved: false, message: "This file isn't text, so it can't be edited here." })
    expect(Buffer.compare(await readFile(file), bytes)).toBe(0)
    expect(calls).toEqual([])
  })
})
