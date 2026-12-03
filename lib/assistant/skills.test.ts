import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { addLibrarySkillImpl, realAssistantDeps, type AssistantWriteDeps } from "./mutations"
import { readCompanySkills, readEnabledSkills } from "./skills"
import { ASSISTANT_SKILLS_MAX } from "./basics"
import { syncAgentSkills } from "@/lib/skills/sync-agent-skills"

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
    const outside = tmp("assistant-skill-out-")
    fs.writeFileSync(path.join(outside, "SKILL.md"), "---\ndescription: SECRET\n---\n")
    fs.mkdirSync(path.join(r.dir, ".agents/skills/leak"), { recursive: true })
    fs.symlinkSync(path.join(outside, "SKILL.md"), path.join(r.dir, ".agents/skills/leak/SKILL.md"))
    expect(await readEnabledSkills(r.dir, ["leak"])).toEqual([])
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
