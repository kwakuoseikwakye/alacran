import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { scanThisMac } from "@/lib/import/scan"
import { importMcpImpl, importSkillsImpl, listLibrary, readUntrusted, removeLibrarySkillImpl } from "./library"
import { listPackSkills } from "@/lib/vendored-skills"

let root: string
let home: string
let libraryDir: string
let poolPath: string
let outside: string
const now = () => new Date("2026-11-09T10:00:00Z")
const deps = () => ({ home, env: {}, libraryDir, poolPath, now })

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "library-"))
  home = path.join(root, "home")
  libraryDir = path.join(root, "data", "skills")
  poolPath = path.join(root, "data", "mcp-pool.json")
  outside = path.join(root, "outside")
  await mkdir(home, { recursive: true })
  await mkdir(outside, { recursive: true })
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function skill(rel: string, files: Record<string, string>) {
  const dir = path.join(home, rel)
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true })
    await writeFile(path.join(dir, name), text)
  }
  return dir
}
const md = (name: string, description = "Does a thing") => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`

const libEntries = () => readdir(libraryDir).catch(() => [] as string[])

async function allEntries(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const n of await readdir(dir)) {
    const p = path.join(dir, n)
    const s = await lstat(p)
    out.push(p)
    if (s.isDirectory() && !s.isSymbolicLink()) out.push(...(await allEntries(p)))
  }
  return out
}

describe("importSkillsImpl", () => {
  it("copies a skill byte-identical with its modes, a .source.json, and no links", async () => {
    const src = await skill(".claude/skills/writer", { "SKILL.md": md("writer"), "scripts/run.sh": "#!/bin/sh\necho hi\n", "bin.dat": "\x00\x01\xff" })
    await chmod(path.join(src, "scripts/run.sh"), 0o755)
    await chmod(path.join(src, "bin.dat"), 0o600)

    const res = await importSkillsImpl(["writer"], deps())
    expect(res).toEqual({ imported: ["writer"], skipped: [] })

    const dest = path.join(libraryDir, "writer")
    for (const f of ["SKILL.md", "scripts/run.sh", "bin.dat"]) {
      expect(await readFile(path.join(dest, f))).toEqual(await readFile(path.join(src, f)))
    }
    expect((await stat(path.join(dest, "scripts/run.sh"))).mode & 0o777).toBe(0o755)
    expect((await stat(path.join(dest, "bin.dat"))).mode & 0o777).toBe(0o600)
    expect((await stat(libraryDir)).mode & 0o777).toBe(0o700)
    expect(JSON.parse(await readFile(path.join(dest, ".source.json"), "utf-8"))).toEqual({
      source: "Claude",
      originalPath: src,
      importedAt: "2026-11-09T10:00:00.000Z",
    })
    for (const p of await allEntries(libraryDir)) expect((await lstat(p)).isSymbolicLink()).toBe(false)
    // Only the skill landed in the library: no temp dir left behind.
    expect(await readdir(libraryDir)).toEqual(["writer"])
  })

  it("never overwrites an entry already in the library", async () => {
    await skill(".claude/skills/writer", { "SKILL.md": md("writer") })
    await importSkillsImpl(["writer"], deps())
    await writeFile(path.join(libraryDir, "writer", "SKILL.md"), "mine")
    const res = await importSkillsImpl(["writer"], deps())
    expect(res.imported).toEqual([])
    expect(res.skipped).toEqual([{ name: "writer", reason: "already in your library" }])
    expect(await readFile(path.join(libraryDir, "writer", "SKILL.md"), "utf-8")).toBe("mine")
  })

  it("refuses a blocked candidate with its reason", async () => {
    await skill(".claude/skills/leaky", { "SKILL.md": md("leaky"), "notes.txt": "api_key = sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV" })
    const res = await importSkillsImpl(["leaky"], deps())
    expect(res.imported).toEqual([])
    expect(res.skipped).toEqual([{ name: "leaky", reason: "looks like it contains a password or key" }])
    expect(await libEntries()).toEqual([])
  })

  it("refuses a skill swapped for a symlink between scan and copy, leaving no temp dir", async () => {
    const src = await skill(".claude/skills/writer", { "SKILL.md": md("writer"), "ref.md": "fine" })
    const scanned = await scanThisMac({ home, env: {} })
    await writeFile(path.join(outside, "id_rsa"), "-----BEGIN OPENSSH PRIVATE KEY-----")
    await rm(path.join(src, "ref.md"))
    await symlink(path.join(outside, "id_rsa"), path.join(src, "ref.md"))

    const res = await importSkillsImpl(["writer"], { ...deps(), scan: async () => scanned })
    expect(res.imported).toEqual([])
    expect(res.skipped).toEqual([{ name: "writer", reason: "contains a link to somewhere else" }])
    expect(await libEntries()).toEqual([])
  })

  it("refuses a whole skill folder swapped for a symlink after the scan", async () => {
    const src = await skill(".claude/skills/writer", { "SKILL.md": md("writer") })
    const scanned = await scanThisMac({ home, env: {} })
    await skill("../outside/real", { "SKILL.md": md("writer") })
    await rm(src, { recursive: true })
    await symlink(path.join(outside, "real"), src)

    const res = await importSkillsImpl(["writer"], { ...deps(), scan: async () => scanned })
    expect(res.skipped).toEqual([{ name: "writer", reason: "contains a link to somewhere else" }])
    expect(await libEntries()).toEqual([])
  })

  it("refuses a skill that gained a key or grew past the caps after the scan", async () => {
    const src = await skill(".claude/skills/writer", { "SKILL.md": md("writer") })
    const scanned = await scanThisMac({ home, env: {} })
    await writeFile(path.join(src, "later.txt"), "token = ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345")
    let res = await importSkillsImpl(["writer"], { ...deps(), scan: async () => scanned })
    expect(res.skipped).toEqual([{ name: "writer", reason: "looks like it contains a password or key" }])

    await rm(path.join(src, "later.txt"))
    for (let i = 0; i < 201; i++) await writeFile(path.join(src, `f${i}.txt`), "x")
    res = await importSkillsImpl(["writer"], { ...deps(), scan: async () => scanned })
    expect(res.skipped).toEqual([{ name: "writer", reason: "too big" }])
    expect(await libEntries()).toEqual([])
  })

  it("resolves names from the scan only: a path-looking name copies nothing", async () => {
    await skill("../outside/evil", { "SKILL.md": md("evil") })
    await skill(".claude/skills/writer", { "SKILL.md": md("writer") })
    const res = await importSkillsImpl([path.join(outside, "evil"), "../outside/evil", "nope"], deps())
    expect(res.imported).toEqual([])
    expect(res.skipped.map((s) => s.reason)).toEqual(["not found on this Mac", "not found on this Mac", "not found on this Mac"])
    expect(await libEntries()).toEqual([])
  })

  it("turns a Codex prompt into SKILL.md", async () => {
    await mkdir(path.join(home, ".codex/prompts"), { recursive: true })
    await writeFile(path.join(home, ".codex/prompts/review.md"), "# Review the diff\n\nLook closely.\n")
    const res = await importSkillsImpl(["review"], deps())
    expect(res.imported).toEqual(["review"])
    expect((await readdir(path.join(libraryDir, "review"))).sort()).toEqual([".source.json", "SKILL.md"])
    const text = await readFile(path.join(libraryDir, "review", "SKILL.md"), "utf-8")
    expect(text).toContain("name: review")
    expect(text).toContain('description: "Review the diff"')
    expect(text).toContain("Look closely.")
  })
})

describe("importSkillsImpl metadata and names", () => {
  it("never copies .git (dir or file) or .DS_Store, and they do not count toward the caps", async () => {
    const files: Record<string, string> = { "SKILL.md": md("cloned"), ".git/config": "[core]\n", ".DS_Store": "x" }
    for (let i = 0; i < 250; i++) files[`.git/objects/o${i}`] = "x"
    await skill(".claude/skills/cloned", files)
    await skill(".claude/skills/gitfile", { "SKILL.md": md("gitfile"), ".git": "gitdir: ../elsewhere\n" })
    const scan = await scanThisMac({ home, env: {} })
    expect(scan.skills.find((s) => s.name === "cloned")).toMatchObject({ files: 1 })
    expect(await importSkillsImpl(["cloned", "gitfile"], deps())).toEqual({ imported: ["cloned", "gitfile"], skipped: [] })
    for (const n of ["cloned", "gitfile"]) {
      const got = await allEntries(path.join(libraryDir, n))
      expect(got.some((e) => e.includes(".git") || e.includes(".DS_Store"))).toBe(false)
    }
  })

  it("refuses a name over 100 characters and one with control characters", async () => {
    await skill(".claude/skills/long-one", { "SKILL.md": md("a".repeat(101)) })
    await skill(".claude/skills/ctl-one", { "SKILL.md": md("bad\u0007name") })
    const scan = await scanThisMac({ home, env: {} })
    expect(scan.skills.find((s) => s.name === "a".repeat(101))?.blocked).toBe("name too long")
    expect(scan.skills.find((s) => s.name === "bad\u0007name")?.blocked).toBe("unsafe name")
    expect(await listLibrary({ libraryDir })).toEqual([])
  })
})

describe("listLibrary", () => {
  it("lists entries with a SKILL.md (frontmatter optional) and never throws", async () => {
    expect(await listLibrary({ libraryDir: path.join(root, "missing") })).toEqual([])
    await skill(".claude/skills/writer", { "SKILL.md": md("writer", "Writes things") })
    await importSkillsImpl(["writer"], deps())
    await mkdir(path.join(libraryDir, "broken"), { recursive: true })
    await writeFile(path.join(libraryDir, "broken", "SKILL.md"), "no frontmatter")
    await mkdir(path.join(libraryDir, ".tmp-x"), { recursive: true })
    expect(await listLibrary({ libraryDir })).toEqual([
      { name: "broken", description: "", source: "", importedAt: "" },
      { name: "writer", description: "Writes things", source: "Claude", importedAt: "2026-11-09T10:00:00.000Z" },
    ])
  })
})

describe("importMcpImpl", () => {
  const secret = "sk-ant-api03-SECRETSECRETSECRETSECRET"
  beforeEach(async () => {
    await writeFile(
      path.join(home, ".claude.json"),
      JSON.stringify({
        mcpServers: {
          linear: { url: "https://mcp.linear.app/sse", headers: { Authorization: `Bearer ${secret}` } },
          docs: { url: "https://docs.example.com/mcp" },
          local: { command: "npx", args: ["thing"], env: { KEY: secret } },
        },
      })
    )
  })

  it("adds remote tools by URL only and says when a key is still needed", async () => {
    const res = await importMcpImpl(["linear", "docs"], deps())
    expect(res.added).toEqual(["linear", "docs"])
    expect(res.notes).toEqual([{ name: "linear", note: "added — you'll add its key in Connected tools" }])
    const pool = await readFile(poolPath, "utf-8")
    expect(pool).not.toContain(secret)
    expect(pool).not.toContain("SECRET")
    expect(JSON.stringify(res)).not.toContain(secret)
    const entries = JSON.parse(pool) as { name: string; url: string }[]
    expect(entries.find((e) => e.name === "linear")).toEqual({ name: "linear", url: "https://mcp.linear.app/sse" })
  })

  it("refuses stdio and unknown names, and never replaces a tool already in the pool", async () => {
    let res = await importMcpImpl(["local", "ghost"], deps())
    expect(res.added).toEqual([])
    expect(res.skipped).toEqual([
      { name: "local", reason: "not supported yet" },
      { name: "ghost", reason: "not found on this Mac" },
    ])
    await importMcpImpl(["docs"], deps())
    res = await importMcpImpl(["docs"], deps())
    expect(res.skipped).toEqual([{ name: "docs", reason: "already in your tools" }])
    expect(await readFile(poolPath, "utf-8")).not.toContain(secret)
  })
})

describe("removeLibrarySkillImpl", () => {
  async function inLibrary(name: string) {
    await mkdir(path.join(libraryDir, name, "sub"), { recursive: true })
    await writeFile(path.join(libraryDir, name, "SKILL.md"), md(name))
    await writeFile(path.join(libraryDir, name, "sub", "x.md"), "x")
  }

  it("removes just that folder from the library", async () => {
    await inLibrary("writer")
    await inLibrary("editor")
    await expect(removeLibrarySkillImpl("writer", { libraryDir })).resolves.toEqual({ ok: true })
    expect(await libEntries()).toEqual(["editor"])
  })

  it("never touches a company's copy of the same skill", async () => {
    await inLibrary("writer")
    const company = path.join(root, "company", ".agents", "skills", "writer")
    await mkdir(company, { recursive: true })
    await writeFile(path.join(company, "SKILL.md"), md("writer"))
    await removeLibrarySkillImpl("writer", { libraryDir })
    expect(await readFile(path.join(company, "SKILL.md"), "utf-8")).toBe(md("writer"))
  })

  it.each(["", ".", "..", "../outside", "a/b", "a\\b", ".hidden", "x".repeat(101), 7, null])(
    "refuses the name %#",
    async (name) => {
      await inLibrary("writer")
      await expect(removeLibrarySkillImpl(name as string, { libraryDir })).resolves.toEqual({ ok: false, message: expect.any(String) })
      expect(await libEntries()).toEqual(["writer"])
    }
  )

  it("refuses a symlink and leaves its target alone", async () => {
    await mkdir(libraryDir, { recursive: true })
    await writeFile(path.join(outside, "keep.md"), "keep")
    await symlink(outside, path.join(libraryDir, "linked"))
    const res = await removeLibrarySkillImpl("linked", { libraryDir })
    expect(res.ok).toBe(false)
    expect(await readFile(path.join(outside, "keep.md"), "utf-8")).toBe("keep")
    expect((await lstat(path.join(libraryDir, "linked"))).isSymbolicLink()).toBe(true)
  })

  it("refuses a plain file and a name not in the library", async () => {
    await mkdir(libraryDir, { recursive: true })
    await writeFile(path.join(libraryDir, "loose"), "x")
    expect((await removeLibrarySkillImpl("loose", { libraryDir })).ok).toBe(false)
    expect(await removeLibrarySkillImpl("ghost", { libraryDir })).toEqual({ ok: false, message: "That skill isn't in your library." })
  })
})

// AC28: "Add from a pack" reads a pack skill as untrusted (links and size; no credential check, since a
// bundled pack brings nothing in from this Mac). Every skill bundled today must pass, or that skill could
// never be added; the real templates, not a fixture, because a fixture can't catch drift.
describe("every bundled pack skill passes the untrusted read", () => {
  it("reads each one", async () => {
    const packsRoot = path.resolve(__dirname, "../../templates/packs")
    const packs = await listPackSkills(packsRoot)
    let n = 0
    for (const p of packs) {
      for (const s of p.skills) {
        const tree = await readUntrusted(path.join(packsRoot, p.pack, ".agents/skills", s.name), { checkCredentials: false })
        expect(tree.has("SKILL.md")).toBe(true)
        n++
      }
    }
    expect(n).toBeGreaterThan(20)
  })

  it("still refuses a link with the credential check off, and still checks credentials by default", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "untrusted-"))
    try {
      await writeFile(path.join(dir, "SKILL.md"), "password: hunter2hunter2\n")
      await expect(readUntrusted(dir)).rejects.toThrow()
      expect((await readUntrusted(dir, { checkCredentials: false })).has("SKILL.md")).toBe(true)
      await symlink("/etc/hosts", path.join(dir, "hosts"))
      await expect(readUntrusted(dir, { checkCredentials: false })).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
