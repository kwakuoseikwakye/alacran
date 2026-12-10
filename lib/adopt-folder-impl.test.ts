import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, lstat } from "node:fs/promises"
import { tmpdir, homedir } from "node:os"
import path from "node:path"
import { adoptFolderImpl } from "./adopt-folder-impl"
import { listHomeFolders } from "./list-home-folders"

const TEMPLATE = path.join(process.cwd(), "templates", "company-starter")

let folder: string
let registry: string
let calls: string[][]
/** Stands in for git, and creates `.git` on init like the real thing does —
 *  registration checks for it, so a fake that skips it tests nothing. */
const fakeGit = async (_cmd: string, args: string[]) => {
  calls.push(args)
  if (args.includes("init")) await mkdir(path.join(folder, ".git"), { recursive: true })
  return { stdout: "", stderr: "" }
}

beforeEach(async () => {
  const tmp = await mkdtemp(path.join(tmpdir(), "adopt-"))
  folder = path.join(tmp, "sam")
  registry = path.join(tmp, "companies.json")
  // A folder someone already works in: their own README, their own command.
  await mkdir(path.join(folder, ".claude", "commands"), { recursive: true })
  await writeFile(path.join(folder, "README.md"), "MY OWN README", "utf-8")
  await writeFile(path.join(folder, ".claude", "commands", "my-thing.md"), "mine", "utf-8")
  await writeFile(path.join(folder, "automation.sh"), "echo hi", "utf-8")
  calls = []
})
afterEach(async () => {
  await rm(path.dirname(folder), { recursive: true, force: true })
})

describe("adoptFolderImpl", () => {
  it("adds the company files without touching the user's own, and registers with full features", async () => {
    const result = await adoptFolderImpl("Sam", folder, TEMPLATE, registry, fakeGit)
    expect(result.ok).toBe(true)

    // Theirs, untouched.
    expect(await readFile(path.join(folder, "README.md"), "utf-8")).toBe("MY OWN README")
    expect(await readFile(path.join(folder, "automation.sh"), "utf-8")).toBe("echo hi")
    // Ours, added — including into a .claude/commands that already existed,
    // which a whole-directory skip would have left empty of app commands.
    expect(await readFile(path.join(folder, "CLAUDE.md"), "utf-8")).toContain("AGENTS.md")
    // Their own flat command stays exactly where it was; ours arrive in the shared folder every agent
    // reads, with generated Claude Code and Kiro copies, and add nothing to their .claude/commands.
    expect(await readdir(path.join(folder, ".claude", "commands"))).toEqual(["my-thing.md"])
    expect(await readFile(path.join(folder, ".claude", "commands", "my-thing.md"), "utf-8")).toBe("mine")
    const shared = await readdir(path.join(folder, ".agents", "skills"))
    expect(shared).toContain("decision")
    expect(shared.length).toBeGreaterThan(1)
    expect(await readdir(path.join(folder, ".claude", "skills"))).toContain("decision")
    expect(await readdir(path.join(folder, ".kiro", "skills"))).toContain("decision")
    expect(await readFile(path.join(folder, "HANDOFF.md"), "utf-8")).toContain("brand-new company")
    // One assistant (AC2): adopting with the real template adds no bots/.
    expect(await readdir(folder)).not.toContain("bots")

    // No `kind`, so getEffectiveAgents maps it to command-set: the full set.
    const entries = JSON.parse(await readFile(registry, "utf-8"))
    expect(entries).toHaveLength(1)
    expect(entries[0].rootPath).toBe(folder)
    expect(entries[0].kind).toBeUndefined()
  })

  it("initialises a repo when the folder has none", async () => {
    await adoptFolderImpl("Sam", folder, TEMPLATE, registry, fakeGit)
    expect(calls.map((a) => a[2])).toEqual(["init", "add", "commit"])
  })

  it("commits only what it added when the folder is already a repo", async () => {
    await mkdir(path.join(folder, ".git"), { recursive: true })
    const result = await adoptFolderImpl("Sam", folder, TEMPLATE, registry, fakeGit)
    expect(result.ok).toBe(true)
    expect(calls.map((a) => a[2])).toEqual(["add", "commit"])
    // Pathspec-scoped: their uncommitted automation.sh cannot be swept in.
    for (const args of calls) expect(args).not.toContain("-A")
    expect(calls[0]).not.toContain("automation.sh")
  })

  it("refuses a folder that isn't there", async () => {
    const result = await adoptFolderImpl("Nope", path.join(folder, "missing"), TEMPLATE, registry, fakeGit)
    expect(result).toEqual({ ok: false, message: "That folder doesn't exist on this computer" })
  })
})

describe("listHomeFolders", () => {
  it("never lists outside the home directory", async () => {
    const escaped = await listHomeFolders("/etc")
    expect(escaped.dir).toBe(homedir())
    expect(escaped.parent).toBeNull()
    const traversal = await listHomeFolders(path.join(homedir(), "..", "..", "etc"))
    expect(traversal.dir).toBe(homedir())
  })
})

// AC31: "Add company memory" for a company that started empty — additive, never re-registers, never trusts.
describe("addCompanyMemoryImpl", () => {
  const agents = (kind = "command-set") => async () => [{ id: "sam", rootPath: folder, kind }]

  it("adds what's missing without touching the user's files, commits only that, and leaves the registry alone", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    const { registerCompanyImpl } = await import("./companies-registry")
    await mkdir(path.join(folder, ".git"), { recursive: true })
    await registerCompanyImpl("Sam", folder, registry)
    const registered = await readFile(registry, "utf-8")
    const config = await mkdtemp(path.join(tmpdir(), "adopt-claude-"))
    process.env.CLAUDE_CONFIG_DIR = config
    try {
      const result = await addCompanyMemoryImpl("sam", TEMPLATE, { agents: agents(), execFn: fakeGit })
      expect(result.ok).toBe(true)
      expect(await readFile(path.join(folder, "README.md"), "utf-8")).toBe("MY OWN README")
      expect(await readFile(path.join(folder, "AGENTS.md"), "utf-8")).toContain("Working agreement")
      expect(await readdir(path.join(folder, "definitions"))).not.toHaveLength(0)
      expect(await readFile(registry, "utf-8")).toBe(registered)
      expect(calls.map((a) => a[2])).toEqual(["add", "commit"])
      for (const args of calls) {
        expect(args).not.toContain("-A")
        expect(args).not.toContain("README.md")
        expect(args).toContain("AGENTS.md")
      }
      expect(calls[0].slice(calls[0].indexOf("--") + 1)).toEqual((result as { added: string[] }).added)
      expect(await readdir(config)).toEqual([])
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR
      await rm(config, { recursive: true, force: true })
    }
  })

  it("gives an unknown company and a folder the app only opens a sentence, and changes nothing", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    expect(await addCompanyMemoryImpl("ghost", TEMPLATE, { agents: agents(), execFn: fakeGit })).toEqual({ ok: false, message: "I can't find that company." })
    expect(await addCompanyMemoryImpl("sam", TEMPLATE, { agents: agents("external"), execFn: fakeGit })).toMatchObject({ ok: false, message: expect.stringMatching(/^Alacrán doesn't manage this folder/) })
    expect(calls).toEqual([])
    expect(await readdir(folder)).not.toContain("AGENTS.md")
  })
})

// Security review, round 1: "Add company memory" (and adopt, which shares addStarterFiles) followed links out of the
// company. Each case must write nothing outside it, add nothing inside it, and return a sentence.
describe("a link that points outside the company", () => {
  const agents = async () => [{ id: "sam", rootPath: folder, kind: "command-set" }]
  const outside = () => path.join(path.dirname(folder), "elsewhere")
  const inside = async () => (await readdir(folder)).sort()

  it("refuses a linked notes folder", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    await mkdir(outside())
    await symlink(outside(), path.join(folder, "notes"), "dir")
    const before = await inside()
    const result = await addCompanyMemoryImpl("sam", TEMPLATE, { agents, execFn: fakeGit })
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/^Couldn't add company memory: Adding "notes\/README\.md" would follow a link out of this folder, so nothing was added\./) })
    expect(await readdir(outside())).toEqual([])
    expect(await inside()).toEqual(before)
    expect(calls).toEqual([])
  })

  it("refuses a .claude linked to a home folder's own .claude (it would write the global settings)", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    const home = path.join(path.dirname(folder), "home")
    await mkdir(path.join(home, ".claude"), { recursive: true })
    await rm(path.join(folder, ".claude"), { recursive: true })
    await symlink("../home/.claude", path.join(folder, ".claude"), "dir")
    const result = await addCompanyMemoryImpl("sam", TEMPLATE, { agents, execFn: fakeGit })
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/Adding "\.claude\/settings\.json" would follow a link/) })
    expect(await readdir(path.join(home, ".claude"))).toEqual([])
    expect(await readdir(folder)).not.toContain("AGENTS.md")
  })

  it("refuses a dangling HANDOFF.md, and adopt refuses the same way without registering", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    await mkdir(outside())
    await symlink(path.join(outside(), "planted-handoff.md"), path.join(folder, "HANDOFF.md"))
    const result = await addCompanyMemoryImpl("sam", TEMPLATE, { agents, execFn: fakeGit })
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/Adding "HANDOFF\.md" would follow a link/) })
    expect(await readdir(outside())).toEqual([])
    expect((await lstat(path.join(folder, "HANDOFF.md"))).isSymbolicLink()).toBe(true)
    expect(await readdir(folder)).not.toContain("AGENTS.md")

    const adopted = await adoptFolderImpl("Sam", folder, TEMPLATE, registry, fakeGit)
    expect(adopted).toMatchObject({ ok: false, message: expect.stringMatching(/^Failed to set up this folder: Adding "HANDOFF\.md"/) })
    expect(await readdir(outside())).toEqual([])
    expect(calls).toEqual([])
    await expect(readFile(registry, "utf-8")).rejects.toThrow()
  })

  it("refuses a .git linked outside, and adopt refuses it without registering", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    await mkdir(outside())
    await symlink(outside(), path.join(folder, ".git"), "dir")
    const before = await inside()
    const result = await addCompanyMemoryImpl("sam", TEMPLATE, { agents, execFn: fakeGit })
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/Adding "\.git" would follow a link out of this folder/) })
    expect(await readdir(outside())).toEqual([])
    expect(await inside()).toEqual(before)
    expect(calls).toEqual([])
    const adopted = await adoptFolderImpl("Sam", folder, TEMPLATE, registry, fakeGit)
    expect(adopted).toMatchObject({ ok: false, message: expect.stringMatching(/Adding "\.git"/) })
    expect(await readdir(outside())).toEqual([])
    expect(calls).toEqual([])
    await expect(readFile(registry, "utf-8")).rejects.toThrow()
  })

  it("refuses a dangling .git", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    await symlink(path.join(outside(), "planted-git"), path.join(folder, ".git"))
    const result = await addCompanyMemoryImpl("sam", TEMPLATE, { agents, execFn: fakeGit })
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/Adding "\.git" would follow a link/) })
    expect(await readdir(folder)).not.toContain("AGENTS.md")
    expect(calls).toEqual([])
  })

  it("still accepts a link that stays inside the company", async () => {
    const { addCompanyMemoryImpl } = await import("./adopt-folder-impl")
    await mkdir(path.join(folder, ".git"))
    await mkdir(path.join(folder, "my-notes"))
    await symlink("my-notes", path.join(folder, "notes"), "dir")
    expect(await addCompanyMemoryImpl("sam", TEMPLATE, { agents, execFn: fakeGit })).toMatchObject({ ok: true })
    expect(await readdir(path.join(folder, "my-notes"))).not.toEqual([])
  })
})

describe("isEmptyCompany", () => {
  it("is true for a bare repo and false once there is a working agreement", async () => {
    const { isEmptyCompany } = await import("./adopt-folder-impl")
    const bare = await mkdtemp(path.join(tmpdir(), "adopt-empty-"))
    try {
      await mkdir(path.join(bare, ".git"))
      expect(await isEmptyCompany(bare)).toBe(true)
      await writeFile(path.join(bare, "CLAUDE.md"), "old")
      expect(await isEmptyCompany(bare)).toBe(false)
      await rm(path.join(bare, "CLAUDE.md"))
      await writeFile(path.join(bare, "AGENTS.md"), "new")
      expect(await isEmptyCompany(bare)).toBe(false)
    } finally {
      await rm(bare, { recursive: true, force: true })
    }
  })
})
