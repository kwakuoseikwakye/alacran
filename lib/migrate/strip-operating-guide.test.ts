import { execFile } from "node:child_process"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { afterEach, describe, expect, it } from "vitest"
import { stripOperatingGuide } from "./strip-operating-guide"

const run = promisify(execFile)
const exec = (c: string, a: string[]) => run(c, a)
const git = (root: string, ...a: string[]) => run("git", ["-C", root, ...a]).then((r) => r.stdout)

const BEFORE = "# Agreement\n\nRules here.\n"
const AFTER = "\n## Later\n\nMore text.\n"
const BLOCK = "<!-- alacran:operating-guide:start v1 -->\n## Operating guide\n\nstuff\n<!-- alacran:operating-guide:end -->\n"

const dirs: string[] = []
async function repo(agents: string | null) {
  const root = await mkdtemp(path.join(tmpdir(), "strip-guide-"))
  dirs.push(root)
  await git(root, "init", "-q")
  await git(root, "config", "user.name", "T")
  await git(root, "config", "user.email", "t@t")
  await writeFile(path.join(root, "other.txt"), "x")
  if (agents !== null) await writeFile(path.join(root, "AGENTS.md"), agents)
  await git(root, "add", "-A")
  await git(root, "commit", "-qm", "init")
  return root
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

describe("stripOperatingGuide", () => {
  it("removes the block and one adjacent blank line, leaving the rest byte-identical", async () => {
    const root = await repo(BEFORE + "\n" + BLOCK + AFTER)
    expect(await stripOperatingGuide(root, exec)).toBe("stripped")
    expect(await readFile(path.join(root, "AGENTS.md"), "utf-8")).toBe(BEFORE + AFTER)
  })

  it("commits only AGENTS.md with the stated message", async () => {
    const root = await repo(BEFORE + "\n" + BLOCK)
    await writeFile(path.join(root, "other.txt"), "changed")
    await git(root, "add", "other.txt")
    await stripOperatingGuide(root, exec)
    expect((await git(root, "show", "--name-only", "--format=%s", "HEAD")).trim().split("\n").filter(Boolean)).toEqual([
      "chore: remove Alacrán's operating guide from AGENTS.md",
      "AGENTS.md",
    ])
  })

  it("reports absent when there are no markers, or no file", async () => {
    expect(await stripOperatingGuide(await repo(BEFORE), exec)).toBe("absent")
    expect(await stripOperatingGuide(await repo(null), exec)).toBe("absent")
  })

  it("refuses when AGENTS.md has uncommitted edits, leaving it unchanged", async () => {
    const root = await repo(BEFORE + BLOCK)
    const edited = BEFORE + BLOCK + "mine\n"
    await writeFile(path.join(root, "AGENTS.md"), edited)
    expect(await stripOperatingGuide(root, exec)).toBe("dirty")
    expect(await readFile(path.join(root, "AGENTS.md"), "utf-8")).toBe(edited)
  })

  it("reports unreadable when git cannot answer", async () => {
    const root = await repo(BEFORE + BLOCK)
    expect(await stripOperatingGuide(root, async () => { throw new Error("no git") })).toBe("unreadable")
  })
  it("reports unreadable for a start marker with no end, leaving the file alone", async () => {
    const text = BEFORE + "<!-- alacran:operating-guide:start v1 -->\nno end\n"
    const root = await repo(text)
    expect(await stripOperatingGuide(root, exec)).toBe("unreadable")
    expect(await readFile(path.join(root, "AGENTS.md"), "utf-8")).toBe(text)
  })
})

describe("stripOperatingGuide: never leaves a half-edit (I3)", () => {
  it("restores the exact original bytes and reports commit-failed when the commit is rejected", async () => {
    const original = BEFORE + "\n" + BLOCK + AFTER
    const root = await repo(original)
    const hook = path.join(root, ".git", "hooks", "pre-commit")
    await writeFile(hook, "#!/bin/sh\nexit 1\n")
    await chmod(hook, 0o755)
    expect(await stripOperatingGuide(root, exec)).toBe("commit-failed")
    expect(await readFile(path.join(root, "AGENTS.md"), "utf-8")).toBe(original)
    expect(await git(root, "status", "--porcelain")).toBe("")
  })

  it("is busy, touching nothing, while the company's run lock is held", async () => {
    const original = BEFORE + BLOCK
    const root = await repo(original)
    expect(await stripOperatingGuide(root, exec, async () => true)).toBe("busy")
    expect(await readFile(path.join(root, "AGENTS.md"), "utf-8")).toBe(original)
  })

  it.each(["MERGE_HEAD", "rebase-merge", "rebase-apply", "index.lock"])(
    "is busy, touching nothing, while .git/%s exists",
    async (name) => {
      const original = BEFORE + BLOCK
      const root = await repo(original)
      const p = path.join(root, ".git", name)
      if (name.startsWith("rebase")) await mkdir(p)
      else await writeFile(p, "")
      expect(await stripOperatingGuide(root, exec)).toBe("busy")
      expect(await readFile(path.join(root, "AGENTS.md"), "utf-8")).toBe(original)
    }
  )
})
