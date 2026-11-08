import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { realBotDeps, retryBotCommitImpl, setBotSkillImpl, updateBotImpl, type BotWriteDeps } from "./mutations"
import { readBot } from "./bots"
import { botSkillChoices, readEnabledSkills } from "./skills"
import { isAppManagedSkillPath } from "@/lib/vendored-skills"
import { syncAgentSkills } from "@/lib/skills/sync-agent-skills"

const dirs: string[] = []
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d }
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

function makeRepo(kind: "command-set" | "external" = "command-set") {
  const dir = tmp("bot-skill-")
  const lib = tmp("bot-skill-lib-")
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" })
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
  const put = (rel: string, text: string, base = dir) => { fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true }); fs.writeFileSync(path.join(base, rel), text) }
  put("README.md", "x")
  put("bots/assistant/bot.yaml", "name: Assistant\n"); put("bots/assistant/soul.md", "")
  put("bots/sales/bot.yaml", "# mine\nname: Sales\nfuture: keep-me\nskills: []\n"); put("bots/sales/soul.md", "")
  git("add", "."); git("commit", "-qm", "init")
  const deps: BotWriteDeps = { ...realBotDeps, agents: async () => [{ id: "acme", rootPath: dir, kind }], libraryDir: lib }
  const libSkill = (name: string, description = "Writes invoices.") => {
    put(`${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${description}\n---\nDo it well.\n`, lib)
    put(`${name}/.source.json`, `{"source":"Claude","originalPath":"/Users/me/.claude/skills/${name}"}\n`, lib)
  }
  return {
    dir, lib, git, deps, put, libSkill,
    read: (p: string) => fs.readFileSync(path.join(dir, p), "utf8"),
    exists: (p: string) => fs.existsSync(path.join(dir, p)),
    lastFiles: () => git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(),
    commits: () => Number(git("rev-list", "--count", "HEAD").trim()),
    skillsOf: async (slug: string) => (await readBot(dir, slug))?.skills,
  }
}

describe("setBotSkillImpl (Review Focus 4)", () => {
  it("two bots switch on the same library skill: one copy in the company, both lists hold it; off for one leaves the other", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual([
      ".agents/mirror.json",
      ".agents/skills/invoices/SKILL.md",
      ".claude/skills/invoices/SKILL.md",
      ".kiro/skills/invoices/SKILL.md",
      "bots/sales/bot.yaml",
    ])
    expect(r.exists(".agents/skills/invoices/.source.json")).toBe(false)
    expect(await setBotSkillImpl("acme", "assistant", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml"])
    expect(fs.readdirSync(path.join(r.dir, ".agents/skills"))).toEqual(["invoices"])
    expect(await r.skillsOf("sales")).toEqual(["invoices"])
    expect(await r.skillsOf("assistant")).toEqual(["invoices"])

    expect(await setBotSkillImpl("acme", "sales", "invoices", false, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml"])
    expect(await r.skillsOf("sales")).toEqual([])
    expect(await r.skillsOf("assistant")).toEqual(["invoices"])
    expect(r.exists(".agents/skills/invoices/SKILL.md")).toBe(true)
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it("keeps unknown keys and comments in bot.yaml, and switching on twice lists it once", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)
    const before = r.commits()
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.commits()).toBe(before)
    const text = r.read("bots/sales/bot.yaml")
    expect(text).toContain("# mine"); expect(text).toContain("future: keep-me")
    expect(await r.skillsOf("sales")).toEqual(["invoices"])
  })

  it("a hand-written company skill of the same name is used and never overwritten", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".claude/skills/invoices/SKILL.md", "---\nname: invoices\ndescription: Mine.\n---\nMy way.\n")
    r.git("add", "."); r.git("commit", "-qm", "mine")
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml"])
    expect(r.read(".claude/skills/invoices/SKILL.md")).toContain("My way.")
    expect(r.exists(".agents/skills/invoices")).toBe(false)
  })

  it("an app-managed (vendored) skill can be switched on and stays app-managed and untouched", async () => {
    const r = makeRepo()
    const packs = tmp("bot-skill-packs-")
    r.put("marketing/.claude/commands/launch-plan.md", "x", packs)
    r.put("marketing/.agents/skills/copywriting/SKILL.md", "---\nname: copywriting\ndescription: Copy.\n---\n", packs)
    r.put(".claude/commands/launch-plan.md", "x")
    r.put(".agents/vendored/UPSTREAM-marketing.md", "Tag: v1\n")
    r.put(".agents/skills/copywriting/SKILL.md", "---\nname: copywriting\ndescription: Copy.\n---\nVendored.\n")
    r.git("add", "."); r.git("commit", "-qm", "pack")
    const file = path.join(r.dir, ".agents/skills/copywriting/SKILL.md")
    expect(await isAppManagedSkillPath(r.dir, file, packs)).toBe(true)
    expect(await setBotSkillImpl("acme", "sales", "copywriting", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml"])
    expect(r.read(".agents/skills/copywriting/SKILL.md")).toContain("Vendored.")
    expect(await isAppManagedSkillPath(r.dir, file, packs)).toBe(true)
  })

  it("the implicit Assistant is written to disk with the skill in one commit", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.git("rm", "-rq", "bots"); r.git("commit", "-qm", "no bots")
    expect(await setBotSkillImpl("acme", "assistant", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual([
      ".agents/mirror.json",
      ".agents/skills/invoices/SKILL.md",
      ".claude/skills/invoices/SKILL.md",
      ".kiro/skills/invoices/SKILL.md",
      "bots/assistant/bot.yaml",
      "bots/assistant/soul.md",
    ])
    expect(await readBot(r.dir, "assistant")).toMatchObject({ name: "Assistant", skills: ["invoices"], implicit: false })
  })

  it("other updates never clear the list, even with skills: undefined", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)
    expect(await updateBotImpl("acme", "sales", { name: "Deals", skills: undefined } as never, r.deps)).toEqual({ ok: true })
    expect(await updateBotImpl("acme", "sales", { soul: "x", skills: [] } as never, r.deps)).toEqual({ ok: true })
    expect(await r.skillsOf("sales")).toEqual(["invoices"])
  })

  it.each([["../x"], [".hidden"], ["a/b"], ["x".repeat(101)], [""]])("refuses the name %j and writes nothing", async (name) => {
    const r = makeRepo()
    const before = r.commits()
    expect(await setBotSkillImpl("acme", "sales", name, true, r.deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
  })

  it("refuses a skill neither the company nor the library holds, an external company, and a dirty bot.yaml", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    expect(await setBotSkillImpl("acme", "sales", "ghost", true, r.deps)).toMatchObject({ ok: false })
    const ext = makeRepo("external"); ext.libSkill("invoices")
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, ext.deps)).toMatchObject({ ok: false })
    expect(ext.exists(".agents")).toBe(false)
    r.put("bots/sales/bot.yaml", "name: Sales\nskills: []\n# edited by hand\n")
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toMatchObject({ ok: false })
    expect(r.exists(".agents")).toBe(false)
  })

  it("refuses a library skill holding a link, and copies nothing", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    fs.symlinkSync("/etc/hosts", path.join(r.lib, "invoices", "hosts"))
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toMatchObject({ ok: false })
    expect(r.exists(".agents")).toBe(false)
    expect(await r.skillsOf("sales")).toEqual([])
  })

  it("a failed commit says Saved locally, and the retry commits the skill copy with the bot", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    const hook = path.join(r.dir, ".git/hooks/pre-commit")
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n"); fs.chmodSync(hook, 0o755)
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toMatchObject({ ok: true, retry: true, message: expect.stringContaining("Saved locally") })
    fs.rmSync(hook)
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual([
      ".agents/mirror.json",
      ".agents/skills/invoices/SKILL.md",
      ".claude/skills/invoices/SKILL.md",
      ".kiro/skills/invoices/SKILL.md",
      "bots/sales/bot.yaml",
    ])
    expect(r.git("status", "--porcelain")).toBe("")
  })
})

describe("setBotSkillImpl fix round 1", () => {
  it("commits everything the sync did, so a fresh clone's mirror record matches its copies", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".agents/skills/foo/SKILL.md", "---\nname: foo\ndescription: Foo.\n---\nv1\n")
    r.put(".agents/skills/bar/SKILL.md", "---\nname: bar\ndescription: Bar.\n---\n")
    await syncAgentSkills(r.dir)
    r.git("add", "."); r.git("commit", "-qm", "synced")
    // The shared copies change without a sync: foo edited, bar removed. Their mirrors in HEAD are now stale.
    r.put(".agents/skills/foo/SKILL.md", "---\nname: foo\ndescription: Foo.\n---\nv2\n")
    r.git("add", ".agents/skills/foo"); r.git("rm", "-rq", ".agents/skills/bar"); r.git("commit", "-qm", "edit without sync")

    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(expect.arrayContaining([
      ".agents/mirror.json", ".agents/skills/invoices/SKILL.md", ".claude/skills/foo/SKILL.md", ".claude/skills/bar/SKILL.md",
      ".kiro/skills/foo/SKILL.md", ".kiro/skills/bar/SKILL.md", "bots/sales/bot.yaml",
    ]))
    expect(r.git("status", "--porcelain")).toBe("")

    const clone = path.join(tmp("bot-skill-clone-"), "c")
    execFileSync("git", ["clone", "-q", r.dir, clone])
    expect(fs.existsSync(path.join(clone, ".claude/skills/bar"))).toBe(false)
    const report = await syncAgentSkills(clone)
    expect(report.conflicts).toEqual([])
    expect(report.written).toEqual([])
    expect(report.removed).toEqual([])
  })

  it("a bot.yaml write that fails after the copy takes the copy back out and reports the failure", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    const before = r.commits()
    const deps: BotWriteDeps = { ...r.deps, rename: (async (from, to) => (String(to).endsWith("bot.yaml") ? Promise.reject(new Error("disk full")) : fs.promises.rename(from, to))) as typeof fs.promises.rename }
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, deps)).toMatchObject({ ok: false, message: expect.stringContaining("disk full") })
    expect(r.commits()).toBe(before)
    expect(r.exists(".agents/skills/invoices")).toBe(false)
    expect(r.exists(".claude/skills/invoices")).toBe(false)
    expect(r.exists(".kiro/skills/invoices")).toBe(false)
    expect(r.git("status", "--porcelain")).toBe("")
    expect(await r.skillsOf("sales")).toEqual([])
  })

  it("a retry never sweeps in a person's own uncommitted skill folder", async () => {
    const r = makeRepo(); r.libSkill("mine", "The library's version.")
    r.put(".agents/skills/mine/SKILL.md", "---\nname: mine\ndescription: My own, not committed.\n---\n")
    const hook = path.join(r.dir, ".git/hooks/pre-commit")
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n"); fs.chmodSync(hook, 0o755)
    expect(await setBotSkillImpl("acme", "sales", "mine", true, r.deps)).toMatchObject({ ok: true, retry: true })
    fs.rmSync(hook)
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml"])
    expect(r.git("status", "--porcelain")).toContain(".agents/")
  })
})

describe("setBotSkillImpl fix round 2", () => {
  it("a company that ignores .claude/ still saves to history, with nothing half-staged", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".gitignore", ".claude/\n"); r.git("add", ".gitignore"); r.git("commit", "-qm", "ignore claude")
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual([".agents/mirror.json", ".agents/skills/invoices/SKILL.md", ".kiro/skills/invoices/SKILL.md", "bots/sales/bot.yaml"])
    expect(r.exists(".claude/skills/invoices/SKILL.md")).toBe(true)
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it("the retry in such a company commits the copy too", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".gitignore", ".claude/\n"); r.git("add", ".gitignore"); r.git("commit", "-qm", "ignore claude")
    const hook = path.join(r.dir, ".git/hooks/pre-commit")
    fs.writeFileSync(hook, "#!/bin/sh\nexit 1\n"); fs.chmodSync(hook, 0o755)
    expect(await setBotSkillImpl("acme", "sales", "invoices", true, r.deps)).toMatchObject({ ok: true, retry: true })
    fs.rmSync(hook)
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.git("status", "--porcelain")).toBe("")
  })
})

describe("readEnabledSkills", () => {
  it("reads name, one-line description and path; a missing or unsafe name is skipped", async () => {
    const r = makeRepo()
    r.put(".agents/skills/invoices/SKILL.md", "---\nname: invoices\ndescription: \"Writes\tinvoices.\"\n---\nbody\n")
    r.put(".claude/commands/digest.md", `---\ndescription: ${"d".repeat(500)}\n---\n`)
    const got = await readEnabledSkills(r.dir, ["invoices", "ghost", "../x", "digest", "invoices"])
    expect(got).toEqual([
      { name: "invoices", description: "Writes invoices.", path: ".agents/skills/invoices/SKILL.md" },
      { name: "digest", description: "d".repeat(199) + "…", path: ".claude/commands/digest.md" },
    ])
  })
  it("never reads a SKILL.md that links outside the company", async () => {
    const r = makeRepo()
    const outside = tmp("bot-skill-out-")
    fs.writeFileSync(path.join(outside, "SKILL.md"), "---\ndescription: SECRET\n---\n")
    fs.mkdirSync(path.join(r.dir, ".agents/skills/leak"), { recursive: true })
    fs.symlinkSync(path.join(outside, "SKILL.md"), path.join(r.dir, ".agents/skills/leak/SKILL.md"))
    expect(await readEnabledSkills(r.dir, ["leak"])).toEqual([])
  })
})

describe("botSkillChoices", () => {
  it("lists the company's skills (app-managed marked), then library skills it lacks, and keeps a missing enabled one", async () => {
    const r = makeRepo()
    r.put(".agents/skills/invoices/SKILL.md", "---\nname: invoices\ndescription: Mine.\n---\n")
    r.put(".claude/commands/digest.md", "---\ndescription: Daily.\n---\n")
    const agent = { id: "acme", name: "Acme", rootPath: r.dir, kind: "command-set" as const }
    const got = await botSkillChoices(agent, ["gone"], {
      listLibrary: async () => [
        { name: "invoices", description: "Library copy.", source: "Claude", importedAt: "" },
        { name: "pricing", description: "Prices.", source: "Claude", importedAt: "" },
      ],
      isAppManaged: async (_root, file) => file.endsWith("digest.md"),
    })
    expect(got.company).toEqual([
      { name: "invoices", description: "Mine." },
      { name: "digest", description: "Daily.", managed: true },
      { name: "gone", description: "", missing: true },
    ])
    expect(got.library).toEqual([{ name: "pricing", description: "Prices." }])
  })
})
