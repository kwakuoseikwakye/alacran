import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdtemp, mkdir, writeFile, rm, readdir, stat, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

let root: string
let outside: string
let trash: string
const commits: string[][] = []

/** Never touches real git. Records what would have been committed. */
const execFn = async (_cmd: string, args: string[]) => {
  commits.push(args)
  return { stdout: "", stderr: "" }
}

async function load() {
  vi.doMock("./companies-registry", () => ({ getRegisteredCompanies: async () => [] }))
  vi.doMock("./config", () => ({
    AGENTS: [{ id: "a", name: "A", rootPath: root, kind: "command-set" }],
  }))
  return import("./file-ops-impl")
}

beforeEach(async () => {
  const base = await mkdtemp(path.join(tmpdir(), "file-ops-test-"))
  root = path.join(base, "company")
  outside = path.join(base, "elsewhere")
  trash = path.join(base, "trash")
  await mkdir(root, { recursive: true })
  await mkdir(outside, { recursive: true })
  commits.length = 0
})

afterEach(async () => {
  await rm(path.dirname(root), { recursive: true, force: true })
  vi.resetModules()
})

describe("createEntryImpl", () => {
  it("creates a file and commits it", async () => {
    const { createEntryImpl } = await load()
    const r = await createEntryImpl(root, "notes.md", "file", execFn)
    expect(r.ok).toBe(true)
    expect(await stat(path.join(root, "notes.md"))).toBeTruthy()
    expect(commits.some((c) => c.includes("notes.md"))).toBe(true)
  })

  it("creates a folder with a .gitkeep, because git does not track directories", async () => {
    const { createEntryImpl } = await load()
    const r = await createEntryImpl(root, "reports", "folder", execFn)
    expect(r.ok).toBe(true)
    expect(await readdir(path.join(root, "reports"))).toEqual([".gitkeep"])
  })

  // The security boundary. A name is not a path.
  it.each(["../escape", "a/b", "a\\b", "..", ".", "  "])("refuses the name %j", async (name) => {
    const { createEntryImpl } = await load()
    const r = await createEntryImpl(root, name, "file", execFn)
    expect(r.ok).toBe(false)
    expect(commits).toHaveLength(0)
  })

  it("refuses a parent outside every company root", async () => {
    const { createEntryImpl } = await load()
    const r = await createEntryImpl(outside, "notes.md", "file", execFn)
    expect(r.ok).toBe(false)
    await expect(stat(path.join(outside, "notes.md"))).rejects.toThrow()
  })

  it("refuses to clobber something that already exists", async () => {
    const { createEntryImpl } = await load()
    await writeFile(path.join(root, "notes.md"), "mine")
    const r = await createEntryImpl(root, "notes.md", "file", execFn)
    expect(r.ok).toBe(false)
    expect(await readdir(root)).toEqual(["notes.md"])
  })
})

describe("moveEntryImpl", () => {
  it("renames in place and commits both paths as one move", async () => {
    const { moveEntryImpl } = await load()
    await writeFile(path.join(root, "old.md"), "x")
    const r = await moveEntryImpl(path.join(root, "old.md"), "new.md", execFn)
    expect(r.ok).toBe(true)
    expect(await readdir(root)).toEqual(["new.md"])
    const add = commits.find((c) => c.includes("add"))
    expect(add).toContain("old.md")
    expect(add).toContain("new.md")
  })

  it("moves into a subfolder", async () => {
    const { moveEntryImpl } = await load()
    await mkdir(path.join(root, "docs"))
    await writeFile(path.join(root, "a.md"), "x")
    const r = await moveEntryImpl(path.join(root, "a.md"), "docs/a.md", execFn)
    expect(r.ok).toBe(true)
    expect(await readdir(path.join(root, "docs"))).toEqual(["a.md"])
  })

  it("refuses a destination that climbs out of the company", async () => {
    const { moveEntryImpl } = await load()
    await writeFile(path.join(root, "a.md"), "x")
    const r = await moveEntryImpl(path.join(root, "a.md"), "../elsewhere/a.md", execFn)
    expect(r.ok).toBe(false)
    expect(await readdir(root)).toEqual(["a.md"])
  })

  // The string check alone would pass this: the resolved path stays under the
  // root, but the parent is a symlink pointing out of it.
  it("refuses a destination whose parent symlinks outside the company", async () => {
    const { moveEntryImpl } = await load()
    await writeFile(path.join(root, "a.md"), "x")
    await symlink(outside, path.join(root, "escape"), "dir")
    const r = await moveEntryImpl(path.join(root, "a.md"), "escape/a.md", execFn)
    expect(r.ok).toBe(false)
    await expect(stat(path.join(outside, "a.md"))).rejects.toThrow()
  })

  // Part 3 note (b): a folder that isn't there yet is named as missing, not as outside the company.
  it("says a destination folder that doesn't exist yet is missing, and keeps the outside message for an escape", async () => {
    const { moveEntryImpl } = await load()
    await writeFile(path.join(root, "a.md"), "x")
    expect(await moveEntryImpl(path.join(root, "a.md"), "nope/a.md", execFn)).toEqual({ ok: false, message: "That folder doesn't exist yet. Create it first." })
    await symlink(outside, path.join(root, "escape"), "dir")
    expect(await moveEntryImpl(path.join(root, "a.md"), "escape/a.md", execFn)).toEqual({ ok: false, message: "That destination folder isn't inside this company." })
    // Security review, round 1: a missing folder behind the link gets the same sentence as an existing one, so
    // the answer never says whether a folder outside the company exists.
    expect(await moveEntryImpl(path.join(root, "a.md"), "escape/nope/a.md", execFn)).toEqual({ ok: false, message: "That destination folder isn't inside this company." })
    expect(await readdir(root)).toEqual(["a.md", "escape"])
  })

  it("refuses to overwrite an existing destination", async () => {
    const { moveEntryImpl } = await load()
    await writeFile(path.join(root, "a.md"), "a")
    await writeFile(path.join(root, "b.md"), "b")
    const r = await moveEntryImpl(path.join(root, "a.md"), "b.md", execFn)
    expect(r.ok).toBe(false)
    expect(await readdir(root)).toEqual(["a.md", "b.md"])
  })
})

describe("deleteEntryImpl", () => {
  it("moves into the trash rather than unlinking, and commits the removal", async () => {
    const { deleteEntryImpl } = await load()
    await writeFile(path.join(root, "gone.md"), "content")
    const r = await deleteEntryImpl(path.join(root, "gone.md"), execFn, trash, "STAMP")
    expect(r.ok).toBe(true)
    expect(await readdir(root)).toEqual([])
    // recoverable, which is the whole point
    expect(await readdir(trash)).toEqual(["STAMP-gone.md"])
    expect(commits.some((c) => c.includes("gone.md"))).toBe(true)
  })

  it("refuses to delete the company root itself", async () => {
    const { deleteEntryImpl } = await load()
    const r = await deleteEntryImpl(root, execFn, trash, "STAMP")
    expect(r.ok).toBe(false)
    expect(await stat(root)).toBeTruthy()
  })

  it("refuses a path outside every company root", async () => {
    const { deleteEntryImpl } = await load()
    await writeFile(path.join(outside, "safe.md"), "x")
    const r = await deleteEntryImpl(path.join(outside, "safe.md"), execFn, trash, "STAMP")
    expect(r.ok).toBe(false)
    expect(await stat(path.join(outside, "safe.md"))).toBeTruthy()
  })

  it("still trashes when the commit fails, because the file is already safe", async () => {
    const { deleteEntryImpl } = await load()
    await writeFile(path.join(root, "untracked.md"), "x")
    const failing = async () => {
      throw new Error("not a git repository")
    }
    const r = await deleteEntryImpl(path.join(root, "untracked.md"), failing, trash, "STAMP")
    expect(r.ok).toBe(true)
    expect(await readdir(trash)).toEqual(["STAMP-untracked.md"])
  })
})

describe("listFolderImpl", () => {
  it("lists folders first, then files, and hides the plumbing", async () => {
    const { listFolderImpl } = await load()
    await mkdir(path.join(root, ".git"))
    await mkdir(path.join(root, "node_modules"))
    await mkdir(path.join(root, "docs"))
    await writeFile(path.join(root, "AGENTS.md"), "x")
    const r = await listFolderImpl(root)
    expect("entries" in r && r.entries.map((e) => e.name)).toEqual(["docs", "AGENTS.md"])
  })

  it("refuses a folder outside every company root", async () => {
    const { listFolderImpl } = await load()
    const r = await listFolderImpl(outside)
    expect("error" in r).toBe(true)
  })
})

// AC22/AC23: inside the company's own skills, every change mirrors and commits; the rules live here, so
// no screen can get round them. Real git in a temp repo, never a real company.
describe("inside a company's skills", () => {
  const REAL_PACKS = path.resolve(__dirname, "../templates/packs")
  let git: (...a: string[]) => string
  let realExec: typeof execFn

  async function put(rel: string, text: string) {
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await writeFile(path.join(root, rel), text)
  }
  const exists = async (rel: string) => stat(path.join(root, rel)).then(() => true, () => false)
  const lastFiles = () => git("show", "--no-renames", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort()
  const count = () => Number(git("rev-list", "--count", "HEAD").trim())
  const MIRRORS = (name: string) => [".agents/mirror.json", `.claude/skills/${name}`, `.kiro/skills/${name}`]

  beforeEach(async () => {
    const { execFileSync } = await import("node:child_process")
    const { defaultExecFile } = await import("./default-exec-file")
    realExec = defaultExecFile
    git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" })
    git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
    await put(".agents/skills/mine/SKILL.md", "---\nname: mine\ndescription: Mine.\n---\nBody\n")
    await put(".agents/skills/mine/refs/a.md", "a\n")
    await put(".agents/skills/other/SKILL.md", "---\nname: other\ndescription: Other.\n---\n")
    await put(".agents/skills/stray/README.md", "no SKILL.md here\n")
    await put("notes/n.md", "note\n")
    const { syncAgentSkills } = await import("./skills/sync-agent-skills")
    await syncAgentSkills(root)
    git("add", "."); git("commit", "-qm", "seed")
  })

  /** Every file in the last commit starts with one of these, and each of these is in it. */
  const committed = (...prefixes: string[]) => {
    const files = lastFiles()
    for (const f of files) expect(prefixes.some((p) => f === p || f.startsWith(`${p}/`))).toBe(true)
    for (const p of prefixes) expect([p, files.some((f) => f === p || f.startsWith(`${p}/`))]).toEqual([p, true])
  }

  it("creates a file and a folder inside an owned skill, each with its mirrors in one commit", async () => {
    const { createEntryImpl } = await load()
    expect(await createEntryImpl(path.join(root, ".agents/skills/mine/refs"), "b.md", "file", realExec)).toMatchObject({ ok: true })
    committed(".agents/skills/mine/refs/b.md", ...MIRRORS("mine"))
    expect(await exists(".claude/skills/mine/refs/b.md")).toBe(true)
    expect(await exists(".kiro/skills/mine/refs/b.md")).toBe(true)
    expect(await createEntryImpl(path.join(root, ".agents/skills/mine"), "templates", "folder", realExec)).toMatchObject({ ok: true })
    committed(".agents/skills/mine/templates/.gitkeep", ...MIRRORS("mine"))
    expect(git("status", "--porcelain")).toBe("")
  })

  it("renames, and moves into a subfolder of the same skill, as one commit with the mirrors", async () => {
    const { moveEntryImpl } = await load()
    expect(await moveEntryImpl(path.join(root, ".agents/skills/mine/refs/a.md"), ".agents/skills/mine/refs/renamed.md", realExec)).toMatchObject({ ok: true })
    committed(".agents/skills/mine/refs/a.md", ".agents/skills/mine/refs/renamed.md", ...MIRRORS("mine"))
    expect(await exists(".claude/skills/mine/refs/a.md")).toBe(false)
    expect(await exists(".claude/skills/mine/refs/renamed.md")).toBe(true)
    await mkdir(path.join(root, ".agents/skills/mine/deeper"))
    expect(await moveEntryImpl(path.join(root, ".agents/skills/mine/refs/renamed.md"), ".agents/skills/mine/deeper/renamed.md", realExec)).toMatchObject({ ok: true })
    committed(".agents/skills/mine/refs/renamed.md", ".agents/skills/mine/deeper/renamed.md", ...MIRRORS("mine"))
    expect(git("status", "--porcelain")).toBe("")
  })

  it("deletes a file, and a whole skill, into the trash, with the removal and the mirrors' committed", async () => {
    const { deleteEntryImpl } = await load()
    expect(await deleteEntryImpl(path.join(root, ".agents/skills/mine/refs/a.md"), realExec, trash, "S1")).toMatchObject({ ok: true })
    expect(await readdir(trash)).toEqual(["S1-a.md"])
    committed(".agents/skills/mine/refs/a.md", ...MIRRORS("mine"))
    expect(git("status", "--porcelain")).toBe("")
    expect(await deleteEntryImpl(path.join(root, ".agents/skills/other"), realExec, trash, "S2")).toMatchObject({ ok: true })
    expect((await readdir(trash)).sort()).toEqual(["S1-a.md", "S2-other"])
    committed(".agents/skills/other", ...MIRRORS("other"))
    expect(await exists(".claude/skills/other")).toBe(false)
    expect(git("status", "--porcelain")).toBe("")
  })

  /** Refused with a sentence, nothing written and nothing committed. */
  async function refused(result: Promise<{ ok: boolean; message: string }>) {
    const before = count()
    const r = await result
    expect(r.ok).toBe(false)
    expect(typeof r.message).toBe("string")
    expect(r.message.length).toBeGreaterThan(10)
    expect(count()).toBe(before)
    expect(git("status", "--porcelain")).toBe("")
  }

  it("(a) refuses a create under a skill subfolder that links outside the company", async () => {
    const { createEntryImpl } = await load()
    await symlink(outside, path.join(root, ".agents/skills/mine/escape"), "dir")
    git("add", "."); git("commit", "-qm", "link")
    await refused(createEntryImpl(path.join(root, ".agents/skills/mine/escape"), "x.md", "file", realExec))
    await expect(stat(path.join(outside, "x.md"))).rejects.toThrow()
  })

  it("(b) refuses anything not inside an existing skill", async () => {
    const { createEntryImpl, moveEntryImpl, deleteEntryImpl } = await load()
    await refused(createEntryImpl(path.join(root, ".agents/skills"), "new-skill", "folder", realExec))
    await refused(createEntryImpl(path.join(root, ".agents/skills/stray"), "x.md", "file", realExec))
    await refused(moveEntryImpl(path.join(root, "notes/n.md"), ".agents/skills/mine/n.md", realExec))
    await refused(moveEntryImpl(path.join(root, ".agents/skills/mine/refs/a.md"), "notes/a.md", realExec))
    await refused(deleteEntryImpl(path.join(root, ".agents"), realExec, trash, "S"))
    await refused(deleteEntryImpl(path.join(root, ".agents/skills"), realExec, trash, "S"))
    expect(await exists(".agents/skills/new-skill")).toBe(false)
    expect(await exists(".agents/skills/stray/x.md")).toBe(false)
    expect(await exists("notes/n.md")).toBe(true)
    expect(await exists(".agents/skills/mine/refs/a.md")).toBe(true)
    const { createEntryImpl: create } = await load()
    expect((await create(path.join(root, ".agents/skills"), "x", "folder", realExec)).message).toBe("New files go inside a skill. To start one, use New skill.")
  })

  it("(c) refuses create, move and delete in an app-shipped skill", async () => {
    const { readFile } = await import("node:fs/promises")
    await put(".claude/commands/draft-campaign.md", "x")
    await put(".agents/vendored/UPSTREAM-marketing.md", await readFile(path.join(REAL_PACKS, "marketing/.agents/vendored/UPSTREAM-marketing.md"), "utf8"))
    await put(".agents/skills/copywriting/SKILL.md", await readFile(path.join(REAL_PACKS, "marketing/.agents/skills/copywriting/SKILL.md"), "utf8"))
    await put(".agents/skills/copywriting/refs/r.md", "r\n")
    git("add", "."); git("commit", "-qm", "pack")
    const { createEntryImpl, moveEntryImpl, deleteEntryImpl } = await load()
    const { APP_MANAGED_MESSAGE } = await import("./resolve-known-skill")
    const dir = path.join(root, ".agents/skills/copywriting")
    expect((await createEntryImpl(dir, "x.md", "file", realExec)).message).toBe(APP_MANAGED_MESSAGE)
    await refused(createEntryImpl(dir, "x.md", "file", realExec))
    await refused(moveEntryImpl(path.join(dir, "refs/r.md"), ".agents/skills/copywriting/refs/s.md", realExec))
    await refused(deleteEntryImpl(path.join(dir, "refs/r.md"), realExec, trash, "S"))
    await refused(deleteEntryImpl(dir, realExec, trash, "S"))
    expect(await exists(".agents/skills/copywriting/refs/r.md")).toBe(true)
  })

  it("(d) refuses anything that would nest a skill or unmake one", async () => {
    const { createEntryImpl, moveEntryImpl, deleteEntryImpl } = await load()
    const refs = path.join(root, ".agents/skills/mine/refs")
    await refused(createEntryImpl(refs, "SKILL.md", "file", realExec))
    await refused(createEntryImpl(refs, "skill.md", "file", realExec))
    await refused(moveEntryImpl(path.join(refs, "a.md"), ".agents/skills/mine/refs/Skill.md", realExec))
    await refused(moveEntryImpl(path.join(root, ".agents/skills/other"), ".agents/skills/mine/other", realExec))
    await put(".agents/skills/mine/hand/inner/SKILL.md", "---\nname: inner\n---\n")
    git("add", "."); git("commit", "-qm", "hand-made")
    await refused(moveEntryImpl(path.join(root, ".agents/skills/mine/hand"), ".agents/skills/mine/refs/hand", realExec))
    await refused(moveEntryImpl(path.join(root, ".agents/skills/mine/SKILL.md"), ".agents/skills/mine/refs/SKILL.md", realExec))
    await refused(deleteEntryImpl(path.join(root, ".agents/skills/mine/SKILL.md"), realExec, trash, "S"))
    expect(await exists(".agents/skills/mine/SKILL.md")).toBe(true)
    expect(await exists(".agents/skills/other/SKILL.md")).toBe(true)
  })

  it("keeps the rules when .agents/skills is itself a link inside the company: judged by the real folder", async () => {
    const { rename } = await import("node:fs/promises")
    await rename(path.join(root, ".agents/skills"), path.join(root, "skills-src"))
    await symlink("../skills-src", path.join(root, ".agents/skills"), "dir")
    git("add", "-A"); git("commit", "-qm", "link the skills folder")
    const { createEntryImpl } = await load()
    await refused(createEntryImpl(path.join(root, ".agents/skills/mine/refs"), "SKILL.md", "file", realExec))
    await refused(createEntryImpl(path.join(root, "skills-src/mine/refs"), "SKILL.md", "file", realExec))
    await refused(createEntryImpl(path.join(root, ".agents/skills"), "loose", "folder", realExec))
    expect(await exists("skills-src/mine/refs/SKILL.md")).toBe(false)
    expect(await exists("skills-src/loose")).toBe(false)

    // An app-shipped skill behind the link stays read-only, by either path.
    const { readFile } = await import("node:fs/promises")
    await put(".claude/commands/draft-campaign.md", "x")
    await put(".agents/vendored/UPSTREAM-marketing.md", await readFile(path.join(REAL_PACKS, "marketing/.agents/vendored/UPSTREAM-marketing.md"), "utf8"))
    await put("skills-src/copywriting/SKILL.md", await readFile(path.join(REAL_PACKS, "marketing/.agents/skills/copywriting/SKILL.md"), "utf8"))
    git("add", "-A"); git("commit", "-qm", "pack")
    const { APP_MANAGED_MESSAGE } = await import("./resolve-known-skill")
    for (const dir of [".agents/skills/copywriting", "skills-src/copywriting"]) {
      expect((await createEntryImpl(path.join(root, dir), "x.md", "file", realExec)).message).toBe(APP_MANAGED_MESSAGE)
    }
  })

  // Part 3 note (d): a folder that HOLDS the real skills folder (reached through a link) is every skill at once.
  it("refuses moving or deleting a folder that holds the real skills folder behind a link", async () => {
    const { rename } = await import("node:fs/promises")
    await mkdir(path.join(root, "vault"))
    await rename(path.join(root, ".agents/skills"), path.join(root, "vault/skills"))
    await symlink("../vault/skills", path.join(root, ".agents/skills"), "dir")
    git("add", "-A"); git("commit", "-qm", "skills live in the vault")
    const { moveEntryImpl, deleteEntryImpl } = await load()
    await refused(moveEntryImpl(path.join(root, "vault"), "archive", realExec))
    await refused(deleteEntryImpl(path.join(root, "vault"), realExec, trash, "S"))
    expect(await exists("vault/skills/mine/SKILL.md")).toBe(true)
    // A sibling folder that holds no skills is still the person's to move.
    expect(await moveEntryImpl(path.join(root, "notes"), "notes-old", realExec)).toMatchObject({ ok: true })
  })

  it("says a move to the same place is already there, rather than blaming the person", async () => {
    const { moveEntryImpl } = await load()
    const before = count()
    expect(await moveEntryImpl(path.join(root, ".agents/skills/mine/refs/a.md"), ".agents/skills/mine/refs/a.md", realExec)).toEqual({ ok: false, message: "That's already where it is." })
    expect(await moveEntryImpl(path.join(root, "notes/n.md"), "/notes/n.md ", realExec)).toEqual({ ok: false, message: "That's already where it is." })
    expect(count()).toBe(before)
  })

  it("leaves everything outside .agents/skills exactly as it was: one plain commit of the path", async () => {
    const { createEntryImpl } = await load()
    expect(await createEntryImpl(path.join(root, "notes"), "m.md", "file", realExec)).toMatchObject({ ok: true })
    expect(lastFiles()).toEqual(["notes/m.md"])
  })
})
