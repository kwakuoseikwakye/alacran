import { execFileSync } from "node:child_process"
import { symlinkSync, mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  baselineContent, changedBetween, hashOf, isGitWorkTree, restoreFromBaseline, saveBaseline, treeState,
} from "./tree-state"

let root: string
let base: string
const git = (...a: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@t", ...a])
const w = (rel: string, s: string) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), s)
}
const r = (rel: string) => readFileSync(path.join(root, rel), "utf8")

beforeEach(() => {
  base = mkdtempSync(path.join(os.tmpdir(), "tree-state-"))
  root = path.join(base, "repo")
  mkdirSync(root)
  git("init", "-q")
  w(".gitignore", "coverage/\n")
  w("a.txt", "a0")
  w("b.txt", "b0")
  w("dir with space/ünï.txt", "u0")
  git("add", "-A")
  git("commit", "-q", "-m", "init")
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

describe("treeState", () => {
  it("is empty for a clean repo", async () => {
    expect((await treeState(root)).size).toBe(0)
  })
  it("reports modified, untracked and deleted (null)", async () => {
    w("a.txt", "a1")
    w("new.txt", "n")
    rmSync(path.join(root, "b.txt"))
    const s = await treeState(root)
    expect([...s.keys()].sort()).toEqual(["a.txt", "b.txt", "new.txt"])
    expect(s.get("b.txt")).toBeNull()
    expect(s.get("a.txt")).toBe(await hashOf(root, "a.txt"))
  })
  it("excludes gitignored files", async () => {
    w("coverage/x.txt", "x")
    expect((await treeState(root)).size).toBe(0)
  })
  it("round-trips spaces and non-ASCII names", async () => {
    w("dir with space/ünï.txt", "u1")
    expect([...(await treeState(root)).keys()]).toEqual(["dir with space/ünï.txt"])
  })
})

describe("changedBetween", () => {
  it("reports dirty -> clean and ignores created-then-deleted", () => {
    const a = new Map<string, string | null>([["x", "h"]])
    expect(changedBetween(a, new Map())).toEqual(["x"])
    expect(changedBetween(new Map(), new Map())).toEqual([])
  })
})

describe("isGitWorkTree", () => {
  it("is true for a repo, false for a plain folder", async () => {
    expect(await isGitWorkTree(root)).toBe(true)
    expect(await isGitWorkTree(path.join(base))).toBe(false)
  })
})

describe("baseline", () => {
  it("restores each kind of change", async () => {
    w("a.txt", "a-baseline")
    w("untracked.txt", "u-baseline")
    w("dir with space/ünï.txt", "uni-baseline")
    const dir = path.join(base, "bl")
    await saveBaseline(root, dir, await treeState(root))
    // run changes things
    w("a.txt", "a-run")
    w("untracked.txt", "u-run")
    w("b.txt", "b-run")
    rmSync(path.join(root, "dir with space/ünï.txt"))
    w("created.txt", "c")
    await restoreFromBaseline(root, dir, ["a.txt", "untracked.txt", "b.txt", "dir with space/ünï.txt", "created.txt"])
    expect(r("a.txt")).toBe("a-baseline")
    expect(r("untracked.txt")).toBe("u-baseline")
    expect(r("b.txt")).toBe("b0")
    expect(r("dir with space/ünï.txt")).toBe("uni-baseline")
    expect(existsSync(path.join(root, "created.txt"))).toBe(false)
    expect((await baselineContent(root, dir, "b.txt"))?.toString()).toBe("b0")
  })
  it("a file deleted at baseline stays deleted", async () => {
    rmSync(path.join(root, "b.txt"))
    const dir = path.join(base, "bl")
    await saveBaseline(root, dir, await treeState(root))
    w("b.txt", "run")
    await restoreFromBaseline(root, dir, ["b.txt"])
    expect(existsSync(path.join(root, "b.txt"))).toBe(false)
  })
  it("refuses paths outside the root", async () => {
    const dir = path.join(base, "bl")
    await saveBaseline(root, dir, await treeState(root))
    await expect(restoreFromBaseline(root, dir, ["../evil"])).rejects.toThrow("Refusing path outside")
    await expect(restoreFromBaseline(root, dir, ["/etc/x"])).rejects.toThrow("Refusing path outside")
    expect(existsSync(path.join(base, "evil"))).toBe(false)
  })
  it("a dangling symlink parent is refused and the rest still restores", async () => {
    const dir = path.join(base, "bl")
    await saveBaseline(root, dir, await treeState(root))
    symlinkSync(path.join(base, "nonexistent"), path.join(root, "dang"))
    w("a.txt", "run")
    const refused = await restoreFromBaseline(root, dir, ["dang/x", "a.txt"])
    expect(refused).toEqual(["dang/x"])
    expect(r("a.txt")).toBe("a0")
    expect(existsSync(path.join(base, "nonexistent"))).toBe(false)
  })
  it("never writes or deletes through a symlink, and lists it as refused", async () => {
    const outside = path.join(base, "outside")
    mkdirSync(outside)
    writeFileSync(path.join(outside, "keep.txt"), "keep")
    const dir = path.join(base, "bl")
    await saveBaseline(root, dir, await treeState(root))
    symlinkSync(outside, path.join(root, "link"))
    symlinkSync(outside, path.join(root, "a.txt-dir"))
    const refused = await restoreFromBaseline(root, dir, ["link", "link/keep.txt", "a.txt-dir"])
    expect(refused).toEqual(["link", "link/keep.txt", "a.txt-dir"])
    expect(readFileSync(path.join(outside, "keep.txt"), "utf8")).toBe("keep")
    expect(existsSync(path.join(root, "link"))).toBe(true)
  })
  it("hashOf on a symlink does not read the target's content", async () => {
    const outside = path.join(base, "secret.txt")
    writeFileSync(outside, "one")
    symlinkSync(outside, path.join(root, "s"))
    const h1 = await hashOf(root, "s")
    writeFileSync(outside, "two")
    expect(await hashOf(root, "s")).toBe(h1)
    const dir = path.join(base, "bl")
    await saveBaseline(root, dir, await treeState(root))
    expect(existsSync(path.join(dir, "files", "s"))).toBe(false)
  })
  it.each(["missing", "corrupt"])("a %s state.json throws and changes nothing", async (kind) => {
    const dir = path.join(base, "bl")
    mkdirSync(dir)
    if (kind === "corrupt") writeFileSync(path.join(dir, "state.json"), "{nope")
    w("a.txt", "dirty")
    await expect(restoreFromBaseline(root, dir, ["a.txt"])).rejects.toThrow("can't be read")
    await expect(baselineContent(root, dir, "a.txt")).rejects.toThrow("can't be read")
    expect(r("a.txt")).toBe("dirty")
  })
})
