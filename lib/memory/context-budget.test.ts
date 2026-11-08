import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, writeFile, rm, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { measureAlwaysLoaded } from "./context-budget"

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n") + "\n"
let top: string, home: string, root: string

beforeEach(async () => {
  top = await realpath(await mkdtemp(path.join(tmpdir(), "budget-")))
  home = path.join(top, "home")
  root = path.join(home, "a", "company")
  await mkdir(root, { recursive: true })
})
afterEach(() => rm(top, { recursive: true, force: true }))

describe("measureAlwaysLoaded", () => {
  it("counts AGENTS.md and a pointer CLAUDE.md without double-counting", async () => {
    await writeFile(path.join(root, "AGENTS.md"), lines(10))
    await writeFile(path.join(root, "CLAUDE.md"), "@AGENTS.md\n")
    const b = await measureAlwaysLoaded(root, home)
    expect(b.files.map((f) => path.basename(f.path)).sort()).toEqual(["AGENTS.md", "CLAUDE.md"])
    expect(b.lines).toBe(11)
    expect(b.over).toBe(false)
    expect(b.files.every((f) => !f.inParentFolder)).toBe(true)
  })

  it("flags an oversized parent CLAUDE.md as over and in a parent folder", async () => {
    await writeFile(path.join(home, "a", "CLAUDE.md"), lines(300))
    const b = await measureAlwaysLoaded(root, home)
    expect(b.over).toBe(true)
    expect(b.files).toHaveLength(1)
    expect(b.files[0].inParentFolder).toBe(true)
  })

  it("includes home itself but nothing above it", async () => {
    await writeFile(path.join(home, "CLAUDE.md"), lines(5))
    await writeFile(path.join(top, "CLAUDE.md"), lines(500))
    const b = await measureAlwaysLoaded(root, home)
    expect(b.lines).toBe(5)
  })

  it("measures only root when root is outside home", async () => {
    await writeFile(path.join(root, "AGENTS.md"), lines(4))
    await writeFile(path.join(home, "CLAUDE.md"), lines(50))
    const b = await measureAlwaysLoaded(root, path.join(top, "elsewhere"))
    expect(b.lines).toBe(4)
  })

  it("follows an @import one level deep, relative to the importing file", async () => {
    await mkdir(path.join(root, "docs"))
    await writeFile(path.join(root, "AGENTS.md"), "@docs/a.md\n")
    await writeFile(path.join(root, "docs", "a.md"), "@b.md\nx\n")
    await writeFile(path.join(root, "docs", "b.md"), lines(100))
    const b = await measureAlwaysLoaded(root, home)
    expect(b.files).toHaveLength(2)
    expect(b.lines).toBe(3)
  })

  it("follows imports of a top-level file already reached as an import (pointer CLAUDE.md)", async () => {
    await mkdir(path.join(root, "docs"))
    await writeFile(path.join(root, "CLAUDE.md"), "@AGENTS.md\n")
    await writeFile(path.join(root, "AGENTS.md"), "@docs/x.md\n")
    await writeFile(path.join(root, "docs", "x.md"), lines(7))
    const b = await measureAlwaysLoaded(root, home)
    expect(b.files).toHaveLength(3)
    expect(b.files.filter((f) => f.path.endsWith("x.md"))).toHaveLength(1)
    expect(b.lines).toBe(1 + 1 + 7)
  })
})
