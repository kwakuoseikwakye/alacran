import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { addLibrarySkillImpl, addPackSkillImpl, copySkillImpl, createSkillImpl, realAssistantDeps, withSkillName, type AssistantWriteDeps } from "./mutations"
import { isAppManagedSkillPath } from "@/lib/vendored-skills"
import { readCompanySkills } from "./skills"
import { ASSISTANT_SKILLS_MAX } from "./basics"
import { hashSkillDir, syncAgentSkills } from "@/lib/skills/sync-agent-skills"

const REAL_PACKS = path.resolve(__dirname, "../../templates/packs")

const dirs: string[] = []
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d }
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

function makeRepo(kind: "command-set" | "external" = "command-set") {
  const dir = tmp("assistant-skill-")
  const lib = tmp("assistant-skill-lib-")
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" })
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
  const put = (rel: string, text: string, base = dir) => { fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true }); fs.writeFileSync(path.join(base, rel), text) }
  put("README.md", "x")
  git("add", "."); git("commit", "-qm", "init")
  const deps: AssistantWriteDeps = { ...realAssistantDeps, agents: async () => [{ id: "acme", rootPath: dir, kind }], libraryDir: lib }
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
  }
}

// What survives of setBotSkillImpl: the library-to-company copy, with its lock, dirty check and scoped commit.
describe("addLibrarySkillImpl", () => {
  it("copies the library skill in once, with its generated copies, in one commit; the .source.json stays behind", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual([
      ".agents/mirror.json",
      ".agents/skills/invoices/SKILL.md",
      ".claude/skills/invoices/SKILL.md",
      ".kiro/skills/invoices/SKILL.md",
    ])
    expect(r.exists(".agents/skills/invoices/.source.json")).toBe(false)
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it("never overwrites a same-named company skill, in any agent's folder", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".claude/skills/invoices/SKILL.md", "---\nname: invoices\ndescription: Mine.\n---\nMy way.\n")
    r.git("add", "."); r.git("commit", "-qm", "mine")
    const before = r.commits()
    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("already has") })
    expect(r.commits()).toBe(before)
    expect(r.read(".claude/skills/invoices/SKILL.md")).toContain("My way.")
    expect(r.exists(".agents/skills/invoices")).toBe(false)
  })

  it.each([["../x"], [".hidden"], ["a/b"], ["x".repeat(101)], [""]])("refuses the name %j and writes nothing", async (name) => {
    const r = makeRepo()
    const before = r.commits()
    expect(await addLibrarySkillImpl("acme", name, r.deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
  })

  it("refuses a skill the library doesn't hold, and an external company", async () => {
    const r = makeRepo()
    expect(await addLibrarySkillImpl("acme", "ghost", r.deps)).toMatchObject({ ok: false })
    const ext = makeRepo("external"); ext.libSkill("invoices")
    expect(await addLibrarySkillImpl("acme", "invoices", ext.deps)).toMatchObject({ ok: false })
    expect(ext.exists(".agents")).toBe(false)
  })

  it("refuses a library skill holding a link, and copies nothing", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    fs.symlinkSync("/etc/hosts", path.join(r.lib, "invoices", "hosts"))
    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toMatchObject({ ok: false })
    expect(r.exists(".agents/skills/invoices")).toBe(false)
  })

  it("refuses a name one of Alacrán's packs ships, so a later Update skills can't replace it, and writes nothing", async () => {
    const r = makeRepo(); r.libSkill("seo-audit")
    const before = r.commits()
    expect(await addLibrarySkillImpl("acme", "seo-audit", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("Alacrán ships its own skill called seo-audit") })
    expect(r.commits()).toBe(before)
    expect(r.exists(".agents")).toBe(false)
  })

  it("keeps the credential check on the library path: a skill holding a password is refused and nothing is written", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put("invoices/notes.md", "password: hunter2hunter2\n", r.lib)
    const before = r.commits()
    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("Couldn't bring that skill") })
    expect(r.commits()).toBe(before)
    expect(r.exists(".agents/skills/invoices")).toBe(false)
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it.each([["refs/SKILL.md"], ["refs/deep/skill.md"]])("refuses a library skill with a nested %s, and writes nothing", async (nested) => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(`invoices/${nested}`, "---\nname: inner\n---\n", r.lib)
    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("can't hold another skill") })
    expect(r.exists(".agents/skills/invoices")).toBe(false)
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it("commits everything the sync did, so a fresh clone's mirror record matches its copies", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".agents/skills/foo/SKILL.md", "---\nname: foo\ndescription: Foo.\n---\nv1\n")
    r.put(".agents/skills/bar/SKILL.md", "---\nname: bar\ndescription: Bar.\n---\n")
    await syncAgentSkills(r.dir)
    r.git("add", "."); r.git("commit", "-qm", "synced")
    r.put(".agents/skills/foo/SKILL.md", "---\nname: foo\ndescription: Foo.\n---\nv2\n")
    r.git("add", ".agents/skills/foo"); r.git("rm", "-rq", ".agents/skills/bar"); r.git("commit", "-qm", "edit without sync")

    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toEqual({ ok: true })
    expect(r.git("status", "--porcelain")).toBe("")
    const clone = path.join(tmp("assistant-skill-clone-"), "c")
    execFileSync("git", ["clone", "-q", r.dir, clone])
    const report = await syncAgentSkills(clone)
    expect(report.conflicts).toEqual([])
    expect(report.written).toEqual([])
    expect(report.removed).toEqual([])
  })

  it("a company that ignores .claude/ still saves to history, with nothing half-staged", async () => {
    const r = makeRepo(); r.libSkill("invoices")
    r.put(".gitignore", ".claude/\n"); r.git("add", ".gitignore"); r.git("commit", "-qm", "ignore claude")
    expect(await addLibrarySkillImpl("acme", "invoices", r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual([".agents/mirror.json", ".agents/skills/invoices/SKILL.md", ".kiro/skills/invoices/SKILL.md"])
    expect(r.exists(".claude/skills/invoices/SKILL.md")).toBe(true)
    expect(r.git("status", "--porcelain")).toBe("")
  })
})

// AC12: every skill the company holds in .agents/skills, with no switch per skill.
describe("readCompanySkills", () => {
  it("lists only .agents/skills, alphabetically, one line each; mirrors and commands are not a second list", async () => {
    const r = makeRepo()
    r.put(".agents/skills/write-proposal/SKILL.md", "---\nname: write-proposal\ndescription: \"Drafts a\tproposal.\"\n---\n")
    r.put(".agents/skills/invoices/SKILL.md", "---\nname: invoices\ndescription: Writes invoices.\n---\n")
    r.put(".agents/skills/no-file/README.md", "not a skill")
    r.put(".claude/skills/extra/SKILL.md", "---\ndescription: Claude only.\n---\n")
    r.put(".claude/commands/digest.md", "---\ndescription: Daily.\n---\n")
    expect(await readCompanySkills(r.dir)).toEqual([
      { name: "invoices", description: "Writes invoices.", path: ".agents/skills/invoices/SKILL.md" },
      { name: "write-proposal", description: "Drafts a proposal.", path: ".agents/skills/write-proposal/SKILL.md" },
    ])
  })
  it(`stops at ${ASSISTANT_SKILLS_MAX}`, async () => {
    const r = makeRepo()
    for (let i = 0; i < ASSISTANT_SKILLS_MAX + 5; i++) r.put(`.agents/skills/s${String(i).padStart(2, "0")}/SKILL.md`, "---\ndescription: x\n---\n")
    expect(await readCompanySkills(r.dir)).toHaveLength(ASSISTANT_SKILLS_MAX)
  })
  it("never reads a SKILL.md that links outside the company, and a company with none has none", async () => {
    const r = makeRepo()
    expect(await readCompanySkills(r.dir)).toEqual([])
    const outside = tmp("assistant-skill-out-")
    fs.writeFileSync(path.join(outside, "SKILL.md"), "---\ndescription: SECRET\n---\n")
    fs.mkdirSync(path.join(r.dir, ".agents/skills/leak"), { recursive: true })
    fs.symlinkSync(path.join(outside, "SKILL.md"), path.join(r.dir, ".agents/skills/leak/SKILL.md"))
    expect(await readCompanySkills(r.dir)).toEqual([])
  })
})

const SKILL_FILES = (name: string) => [".agents/mirror.json", `.agents/skills/${name}/SKILL.md`, `.claude/skills/${name}/SKILL.md`, `.kiro/skills/${name}/SKILL.md`]

// AC25: New skill — one short sentence, frontmatter, mirrors, one commit; a taken or shipped name is refused.
describe("createSkillImpl", () => {
  it("makes .agents/skills/<slug>/SKILL.md with a name and a quoted description, and its copies, in one commit", async () => {
    const r = makeRepo()
    const res = await createSkillImpl("acme", "Weekly Invoices!", 'When a bill is due: "send it".', r.deps)
    expect(res).toEqual({ ok: true, path: path.join(r.dir, ".agents/skills/weekly-invoices/SKILL.md") })
    const md = r.read(".agents/skills/weekly-invoices/SKILL.md")
    expect(md).toMatch(/^---\nname: weekly-invoices\ndescription: "When a bill is due: \\"send it\\"."\n---\n/)
    expect(r.lastFiles()).toEqual(SKILL_FILES("weekly-invoices"))
    expect(r.git("status", "--porcelain")).toBe("")
    expect(await readCompanySkills(r.dir)).toEqual([{ name: "weekly-invoices", description: 'When a bill is due: "send it".', path: ".agents/skills/weekly-invoices/SKILL.md" }])
  })

  it.each([
    ["a 161-character description", "Invoices", "x".repeat(161)],
    ["an empty description", "Invoices", "   "],
    ["a name with no letters or numbers", "!!!", "When it's due."],
    ["a name a pack ships", "copywriting", "When it's due."],
  ])("refuses %s and writes nothing", async (_what, name, description) => {
    const r = makeRepo()
    const before = r.commits()
    expect(await createSkillImpl("acme", name, description, r.deps)).toMatchObject({ ok: false, message: expect.any(String) })
    expect(r.commits()).toBe(before)
    expect(r.exists(".agents")).toBe(false)
  })

  it.each([[".agents/skills/invoices/SKILL.md"], [".claude/skills/invoices/SKILL.md"], [".claude/commands/invoices.md"]])(
    "never overwrites a same-named skill in %s",
    async (rel) => {
      const r = makeRepo()
      r.put(rel, "---\nname: invoices\ndescription: Mine.\n---\nMy way.\n")
      r.git("add", "."); r.git("commit", "-qm", "mine")
      const before = r.commits()
      expect(await createSkillImpl("acme", "invoices", "When a bill is due.", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("already has") })
      expect(r.commits()).toBe(before)
      expect(r.read(rel)).toContain("My way.")
    }
  )
})

/** A company holding the real marketing pack, stamped, with its copywriting skill. */
function withMarketing(r: ReturnType<typeof makeRepo>) {
  r.put(".claude/commands/draft-campaign.md", "x")
  r.put(".agents/vendored/UPSTREAM-marketing.md", fs.readFileSync(path.join(REAL_PACKS, "marketing/.agents/vendored/UPSTREAM-marketing.md"), "utf8"))
  fs.cpSync(path.join(REAL_PACKS, "marketing/.agents/skills/copywriting"), path.join(r.dir, ".agents/skills/copywriting"), { recursive: true })
  r.git("add", "."); r.git("commit", "-qm", "marketing")
}

// AC26: Make my own copy — a new name the user owns; the original never changes and stays app-managed.
describe("copySkillImpl", () => {
  it("copies the shipped copywriting skill as my-copywriting, editable, leaving the original untouched", async () => {
    const r = makeRepo(); withMarketing(r)
    const original = path.join(r.dir, ".agents/skills/copywriting")
    const before = await hashSkillDir(original)
    expect(await isAppManagedSkillPath(r.dir, path.join(original, "SKILL.md"))).toBe(true)

    const res = await copySkillImpl("acme", "copywriting", "My Copywriting", r.deps)
    expect(res).toMatchObject({ ok: true, path: path.join(r.dir, ".agents/skills/my-copywriting/SKILL.md") })
    expect(r.read(".agents/skills/my-copywriting/SKILL.md")).toMatch(/^---\r?\nname: my-copywriting\r?\n/)
    expect(await hashSkillDir(original)).toBe(before)
    expect(await isAppManagedSkillPath(r.dir, path.join(r.dir, ".agents/skills/my-copywriting/SKILL.md"))).toBe(false)
    expect(await isAppManagedSkillPath(r.dir, path.join(original, "SKILL.md"))).toBe(true)
    expect(r.lastFiles().every((f) => !f.startsWith(".agents/skills/copywriting/"))).toBe(true)
    expect(r.lastFiles()).toContain(".agents/skills/my-copywriting/SKILL.md")
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it("refuses a shipped name, a taken name, and a source holding a link, and writes nothing", async () => {
    const r = makeRepo(); withMarketing(r)
    r.put(".agents/skills/mine/SKILL.md", "---\nname: mine\n---\n")
    r.git("add", "."); r.git("commit", "-qm", "mine")
    const before = r.commits()
    expect(await copySkillImpl("acme", "copywriting", "seo-audit", r.deps)).toMatchObject({ ok: false })
    expect(await copySkillImpl("acme", "copywriting", "mine", r.deps)).toMatchObject({ ok: false })
    fs.symlinkSync("/etc/hosts", path.join(r.dir, ".agents/skills/mine/hosts"))
    expect(await copySkillImpl("acme", "mine", "mine-two", r.deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
    expect(r.exists(".agents/skills/seo-audit")).toBe(false)
    expect(r.exists(".agents/skills/mine-two")).toBe(false)
  })
})

describe("copySkillImpl, edge cases", () => {
  it("refuses a source holding a nested SKILL.md (any case), so a copy can't make a skill inside a skill", async () => {
    const r = makeRepo()
    r.put(".agents/skills/src/SKILL.md", "---\nname: src\n---\n")
    r.put(".agents/skills/src/refs/Skill.MD", "---\nname: inner\n---\n")
    r.git("add", "."); r.git("commit", "-qm", "src")
    const before = r.commits()
    expect(await copySkillImpl("acme", "src", "my-src", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("can't hold another skill") })
    expect(r.commits()).toBe(before)
    expect(r.exists(".agents/skills/my-src")).toBe(false)
  })

  it("says the skill isn't there when the folder has no SKILL.md", async () => {
    const r = makeRepo()
    r.put(".agents/skills/stray/notes.md", "x")
    expect(await copySkillImpl("acme", "stray", "mine", r.deps)).toEqual({ ok: false, message: "That skill isn't in this company any more." })
    expect(r.exists(".agents/skills/mine")).toBe(false)
  })
})

describe("withSkillName", () => {
  it("fills an empty frontmatter instead of adding a second block", () => {
    expect(withSkillName("---\n---\nBody\n", "mine")).toBe("---\nname: mine\n---\nBody\n")
    expect(withSkillName("---\r\n---\r\n", "mine")).toBe("---\r\nname: mine\n---\r\n")
  })
  it("still renames, inserts, and adds a block when there is none", () => {
    expect(withSkillName("---\nname: old\ndescription: d\n---\nB\n", "mine")).toBe("---\nname: mine\ndescription: d\n---\nB\n")
    expect(withSkillName("---\ndescription: d\n---\nB\n", "mine")).toBe("---\nname: mine\ndescription: d\n---\nB\n")
    expect(withSkillName("Just text\n", "mine")).toBe("---\nname: mine\n---\nJust text\n")
    // A "---" inside a value is not the closing fence.
    expect(withSkillName("---\ndescription: a---\nx: y\n---\nB\n", "mine")).toBe("---\nname: mine\ndescription: a---\nx: y\n---\nB\n")
  })
})

// AC28: one skill from one of Alacrán's packs — untrusted, never over a same-named skill.
describe("addPackSkillImpl", () => {
  it("lands the real hr-onboarding skill byte-equal, with its copies, in one commit", async () => {
    const r = makeRepo()
    expect(await addPackSkillImpl("acme", "hr-people", "hr-onboarding", r.deps)).toEqual({ ok: true })
    expect(await hashSkillDir(path.join(r.dir, ".agents/skills/hr-onboarding"))).toBe(await hashSkillDir(path.join(REAL_PACKS, "hr-people/.agents/skills/hr-onboarding")))
    const files = r.lastFiles()
    for (const p of SKILL_FILES("hr-onboarding")) expect(files).toContain(p)
    expect(r.git("status", "--porcelain")).toBe("")
  })

  it("refuses a same-named skill, a bad or non-vendored pack, an unknown skill, and a link in the pack", async () => {
    const r = makeRepo()
    r.put(".agents/skills/hr-onboarding/SKILL.md", "---\nname: hr-onboarding\n---\nMine.\n")
    r.git("add", "."); r.git("commit", "-qm", "mine")
    const before = r.commits()
    expect(await addPackSkillImpl("acme", "hr-people", "hr-onboarding", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("already has") })
    expect(await addPackSkillImpl("acme", "../x", "hr-onboarding", r.deps)).toMatchObject({ ok: false })
    expect(await addPackSkillImpl("acme", "sales", "anything", r.deps)).toMatchObject({ ok: false })
    expect(await addPackSkillImpl("acme", "hr-people", "no-such-skill", r.deps)).toMatchObject({ ok: false })
    const packs = tmp("assistant-skill-packs-")
    fs.mkdirSync(path.join(packs, "marketing/.agents/skills/linked"), { recursive: true })
    fs.writeFileSync(path.join(packs, "marketing/.agents/skills/linked/SKILL.md"), "---\nname: linked\n---\n")
    fs.symlinkSync("/etc/hosts", path.join(packs, "marketing/.agents/skills/linked/hosts"))
    expect(await addPackSkillImpl("acme", "marketing", "linked", { ...r.deps, packsRoot: packs })).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
    expect(r.read(".agents/skills/hr-onboarding/SKILL.md")).toContain("Mine.")
    expect(r.exists(".agents/skills/linked")).toBe(false)
  })
})
