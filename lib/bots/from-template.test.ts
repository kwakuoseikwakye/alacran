import { describe, it, expect, vi, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { readBot } from "./bots"

// addCompanyPackImpl resolves the company itself; point it at the same disposable repo the bot writers use.
const agents = vi.fn()
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: () => agents() }))
// The real writer, with a seam to make one switch fail.
const switchFail = vi.hoisted(() => ({ name: null as string | null }))
vi.mock("./mutations", async (importOriginal) => {
  const real = await importOriginal<typeof import("./mutations")>()
  return {
    ...real,
    setBotSkillImpl: (...a: Parameters<typeof real.setBotSkillImpl>) =>
      a[2] === switchFail.name ? Promise.resolve({ ok: false as const, message: "locked" }) : real.setBotSkillImpl(...a),
  }
})
const { realBotDeps } = await import("./mutations")
type BotWriteDeps = import("./mutations").BotWriteDeps

const { addCompanyPackImpl } = await import("@/lib/add-company-pack")
const { createBotFromTemplateImpl, createBotFromImportedSkillImpl } = await import("./from-template")

const PACKS = path.join(process.cwd(), "templates", "packs")
const dirs: string[] = []
const tmp = (p: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), p))
  dirs.push(d)
  return d
}
afterEach(() => {
  switchFail.name = null
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true })
})

/** A portable company (its commands already live in .agents/skills), with real git. */
function makeCompany(kind = "command-set") {
  const dir = tmp("from-tpl-")
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" })
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
  fs.mkdirSync(path.join(dir, ".agents/skills/digest"), { recursive: true })
  fs.writeFileSync(path.join(dir, ".agents/skills/digest/SKILL.md"), "---\nname: digest\ndescription: d\n---\nx")
  fs.mkdirSync(path.join(dir, "bots/assistant"), { recursive: true })
  fs.writeFileSync(path.join(dir, "bots/assistant/bot.yaml"), "name: Assistant\n")
  fs.writeFileSync(path.join(dir, "bots/assistant/soul.md"), "")
  git("add", "."); git("commit", "-qm", "init")
  agents.mockResolvedValue([{ id: "acme", rootPath: dir, kind }])
  const libraryDir = tmp("lib-")
  const addPack = vi.fn(addCompanyPackImpl)
  const bot: BotWriteDeps = { ...realBotDeps, agents: async () => [{ id: "acme", rootPath: dir, kind }], libraryDir }
  return {
    dir, git, libraryDir, addPack,
    deps: { bot, packsRoot: PACKS, addPack },
    exists: (p: string) => fs.existsSync(path.join(dir, p)),
    clean: () => git("status", "--porcelain").trim() === "",
  }
}

const TPL = "sales/sales-follow-up"
const SKILLS = ["follow-up-lead", "pipeline-review", "draft-proposal"]
const choices = { name: "Sales follow-up", color: "#0369a1", soul: "Follow up.", agent: null, skills: SKILLS }

describe("createBotFromTemplateImpl", () => {
  it("installs a missing pack once, then the bot with its skills on and from: set, in one clean history", async () => {
    const c = makeCompany()
    const res = await createBotFromTemplateImpl("acme", TPL, choices, c.deps)
    expect(res).toEqual({ ok: true, slug: "sales-follow-up", missingSkills: [] })
    expect(c.addPack).toHaveBeenCalledTimes(1)
    for (const s of SKILLS) expect(c.exists(`.agents/skills/${s}/SKILL.md`)).toBe(true)
    // The company's own files are untouched.
    expect(fs.readFileSync(path.join(c.dir, ".agents/skills/digest/SKILL.md"), "utf8")).toContain("name: digest")
    expect(await readBot(c.dir, "sales-follow-up")).toMatchObject({ name: "Sales follow-up", soul: "Follow up.", skills: SKILLS })
    expect(fs.readFileSync(path.join(c.dir, "bots/sales-follow-up/bot.yaml"), "utf8")).toContain("from: sales/sales-follow-up")
    expect(c.clean()).toBe(true)
  })

  it("the same template again gets -2 and never reinstalls the pack", async () => {
    const c = makeCompany()
    await createBotFromTemplateImpl("acme", TPL, choices, c.deps)
    const packCommit = c.git("log", "--format=%H", "--", ".agents/skills/follow-up-lead").trim()
    const res = await createBotFromTemplateImpl("acme", TPL, { ...choices, skills: ["pipeline-review"] }, c.deps)
    expect(res).toEqual({ ok: true, slug: "sales-follow-up-2", missingSkills: [] })
    expect(c.addPack).toHaveBeenCalledTimes(1)
    expect(c.git("log", "--format=%H", "--", ".agents/skills/follow-up-lead").trim()).toBe(packCommit)
    expect((await readBot(c.dir, "sales-follow-up-2"))?.skills).toEqual(["pipeline-review"])
  })

  it("a template skill gone from the company still creates the bot and names what's missing", async () => {
    const c = makeCompany()
    await createBotFromTemplateImpl("acme", TPL, { ...choices, skills: [] }, c.deps)
    c.git("rm", "-rq", ".agents/skills/follow-up-lead"); c.git("commit", "-qm", "drop")
    fs.rmSync(path.join(c.dir, ".claude/skills/follow-up-lead"), { recursive: true, force: true })
    fs.rmSync(path.join(c.dir, ".kiro/skills/follow-up-lead"), { recursive: true, force: true })
    const res = await createBotFromTemplateImpl("acme", TPL, choices, c.deps)
    expect(res).toMatchObject({ ok: true, slug: "sales-follow-up-2", missingSkills: ["follow-up-lead"] })
    expect((await readBot(c.dir, "sales-follow-up-2"))?.skills).toEqual(["pipeline-review", "draft-proposal"])
  })

  it("refuses an external company, an unknown template and skills outside the template, writing nothing", async () => {
    const ext = makeCompany("external")
    expect(await createBotFromTemplateImpl("acme", TPL, choices, ext.deps)).toMatchObject({ ok: false })
    const c = makeCompany()
    const head = c.git("rev-parse", "HEAD")
    for (const [id, ch] of [
      ["../../etc/passwd", choices],
      [TPL, { ...choices, skills: ["digest"] }],
      [TPL, { ...choices, name: "" }],
      [TPL, { ...choices, color: "#123456" }],
    ] as [string, typeof choices][]) {
      expect(await createBotFromTemplateImpl("acme", id, ch, c.deps)).toMatchObject({ ok: false })
    }
    expect(ext.addPack).not.toHaveBeenCalled()
    expect(c.addPack).not.toHaveBeenCalled()
    expect(c.git("rev-parse", "HEAD")).toBe(head)
    expect(c.clean()).toBe(true)
  })

  it("a failed pack install stops before any bot is written", async () => {
    const c = makeCompany()
    c.deps.addPack.mockResolvedValueOnce({ ok: false, message: "disk full" })
    expect(await createBotFromTemplateImpl("acme", TPL, choices, c.deps)).toMatchObject({ ok: false, message: expect.stringContaining("disk full") })
    expect(c.exists("bots/sales-follow-up")).toBe(false)
  })

  it("a pack add that reports failure but did land is carried on from", async () => {
    const c = makeCompany()
    c.deps.addPack.mockImplementationOnce(async (...a) => {
      await addCompanyPackImpl(...a)
      return { ok: false, message: "already running" }
    })
    expect(await createBotFromTemplateImpl("acme", TPL, choices, c.deps)).toMatchObject({ ok: true, slug: "sales-follow-up" })
  })

  it("a pack added in this call but a bot that couldn't be written says the pack stayed", async () => {
    const c = makeCompany()
    fs.renameSync(path.join(c.dir, "bots"), path.join(c.dir, "bots-real"))
    fs.symlinkSync(path.join(c.dir, "bots-real"), path.join(c.dir, "bots"))
    const res = await createBotFromTemplateImpl("acme", TPL, choices, c.deps)
    expect(res).toMatchObject({ ok: false, message: expect.stringContaining("The Sales pack was added, but the bot wasn't:") })
    expect(c.exists(".agents/skills/follow-up-lead/SKILL.md")).toBe(true)
  })

  it("a skill that fails to switch on after the bot is made: still ok, with a sentence naming it", async () => {
    const c = makeCompany()
    switchFail.name = "pipeline-review"
    const res = await createBotFromTemplateImpl("acme", TPL, choices, c.deps)
    expect(res).toMatchObject({ ok: true, slug: "sales-follow-up", missingSkills: [], message: expect.stringContaining("Couldn't switch on pipeline-review") })
    expect((await readBot(c.dir, "sales-follow-up"))?.skills).toEqual(["follow-up-lead", "draft-proposal"])
  })

  // withFileLock is an in-process promise chain: a nested take of the same key waits on itself forever.
  it("never nests the company lock (would hang)", async () => {
    const c = makeCompany()
    const res = await Promise.race([
      createBotFromTemplateImpl("acme", TPL, choices, c.deps),
      new Promise((r) => setTimeout(() => r("hung"), 8_000)),
    ])
    expect(res).not.toBe("hung")
  }, 10_000)
})

describe("createBotFromImportedSkillImpl", () => {
  it("creates a bot with that library skill switched on and copied in", async () => {
    const c = makeCompany()
    fs.mkdirSync(path.join(c.libraryDir, "tidy-notes"))
    fs.writeFileSync(path.join(c.libraryDir, "tidy-notes/SKILL.md"), "---\nname: tidy-notes\ndescription: Tidying meeting notes.\n---\nbody")
    const res = await createBotFromImportedSkillImpl("acme", "tidy-notes", { name: "Notes", color: "#0369a1", agent: null }, c.deps)
    expect(res).toMatchObject({ ok: true, slug: "notes" })
    expect(await readBot(c.dir, "notes")).toMatchObject({ skills: ["tidy-notes"], soul: "You help using the tidy-notes skill. Keep answers short, and draft rather than act." })
    expect(c.exists(".agents/skills/tidy-notes/SKILL.md")).toBe(true)
    expect(c.clean()).toBe(true)
  })

  it("refuses a skill not in the library, writing nothing", async () => {
    const c = makeCompany()
    expect(await createBotFromImportedSkillImpl("acme", "../x", { name: "N", color: "#0369a1", agent: null }, c.deps)).toMatchObject({ ok: false })
    expect(await createBotFromImportedSkillImpl("acme", "ghost", { name: "N", color: "#0369a1", agent: null }, c.deps)).toMatchObject({ ok: false })
    expect(c.exists("bots/n")).toBe(false)
  })
})
