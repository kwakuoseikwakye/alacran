import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { deleteRoutineImpl, realAssistantDeps, saveRoutineImpl, setAssistantToolImpl, type AssistantWriteDeps } from "./mutations"
import { setRoutineOnImpl } from "./routines"
import { ASSISTANT_SETTINGS_FILE, readAssistantSettings } from "./settings"
import { readCompanyPersona } from "./company-persona"
import { defaultExecFile } from "@/lib/default-exec-file"

const FILE = ASSISTANT_SETTINGS_FILE
const dirs: string[] = []
function makeRepo(kind: "command-set" | "external" = "command-set") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "assistant-mut-"))
  dirs.push(dir)
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" })
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
  fs.writeFileSync(path.join(dir, "README.md"), "x"); git("add", "."); git("commit", "-qm", "init")
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "assistant-mut-data-"))
  dirs.push(dataDir)
  const deps: AssistantWriteDeps = { ...realAssistantDeps, agents: async () => [{ id: "acme", rootPath: dir, kind }], dataDir, now: () => new Date(2026, 10, 9, 6, 0) }
  const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text) }
  return {
    dir, git, deps, put, dataDir,
    read: (p: string) => fs.readFileSync(path.join(dir, p), "utf8"),
    exists: (p: string) => fs.existsSync(path.join(dir, p)),
    lastFiles: () => git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(),
    lastSubject: () => git("log", "-1", "--format=%s").trim(),
    commits: () => Number(git("rev-list", "--count", "HEAD").trim()),
    commit: () => { git("add", "."); git("commit", "-qm", "seed") },
  }
}
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

/** Every file under bots/, path and bytes: the AC3 "not modified" check. */
function treeHash(root: string): string {
  const h = createHash("sha256")
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const f = path.join(d, e.name)
      h.update(path.relative(root, f))
      if (e.isDirectory()) walk(f)
      else h.update(fs.readFileSync(f))
    }
  }
  walk(root)
  return h.digest("hex")
}

// AC8: one assistant-settings file in the company repo, never AGENTS.md, CLAUDE.md or bots/.
describe("setAssistantToolImpl", () => {
  it("on / off / idempotent; one commit scoped to the settings file", async () => {
    const r = makeRepo()
    r.put("AGENTS.md", "rules"); r.put("CLAUDE.md", "@AGENTS.md"); r.commit()
    r.put("unrelated.txt", "someone else's work")
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)).toEqual({ ok: true })
    expect((await readAssistantSettings(r.dir)).tools).toEqual(["mcp:figma"])
    expect(r.lastFiles()).toEqual([FILE])
    expect(r.git("status", "--porcelain")).toContain("unrelated.txt")
    expect(r.read("AGENTS.md")).toBe("rules")
    expect(r.read("CLAUDE.md")).toBe("@AGENTS.md")
    const n = r.commits()
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)).toEqual({ ok: true })
    expect(r.commits()).toBe(n)
    expect(await setAssistantToolImpl("acme", "mcp:figma", false, r.deps)).toEqual({ ok: true })
    expect((await readAssistantSettings(r.dir)).tools).toEqual([])
    expect(r.commits()).toBe(n + 1)
  })

  it("hands git exactly the settings file, for the add and the commit", async () => {
    const r = makeRepo()
    const calls: string[][] = []
    const deps: AssistantWriteDeps = { ...r.deps, exec: (cmd, args) => { calls.push(args); return defaultExecFile(cmd, args) } }
    await setAssistantToolImpl("acme", "composio:gmail", true, deps)
    const add = calls.find((a) => a.includes("add"))!
    const commit = calls.find((a) => a.includes("commit"))!
    expect(add.slice(add.indexOf("--") + 1)).toEqual([FILE])
    expect(commit.slice(commit.indexOf("--") + 1)).toEqual([FILE])
  })

  it("keeps the persona keys and comments already in the file", async () => {
    const r = makeRepo()
    r.put(FILE, "# mine\nassistantName: Ama\nuserName: Kofi\nspokenLanguage: en-GB\nreplyLanguage: en-GB\n"); r.commit()
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)).toEqual({ ok: true })
    expect(r.read(FILE)).toContain("# mine")
    expect((await readCompanyPersona(r.dir))?.assistantName).toBe("Ama")
  })

  it("a file holding only grants gives no persona, so the machine-wide one still applies", async () => {
    const r = makeRepo()
    await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)
    expect(await readCompanyPersona(r.dir)).toBeNull()
  })

  it("refuses a bad id, an external company, an unknown company, and writes nothing", async () => {
    const r = makeRepo()
    expect((await setAssistantToolImpl("acme", "figma", true, r.deps)).ok).toBe(false)
    expect((await setAssistantToolImpl("acme", "mcp:../x", true, r.deps)).ok).toBe(false)
    expect((await setAssistantToolImpl("nope", "mcp:figma", true, r.deps)).ok).toBe(false)
    const e = makeRepo("external")
    expect((await setAssistantToolImpl("acme", "mcp:figma", true, e.deps)).ok).toBe(false)
    expect(r.exists(FILE) || e.exists(FILE)).toBe(false)
  })

  it("refuses a settings file with uncommitted changes", async () => {
    const r = makeRepo()
    r.put(FILE, "assistantName: Ama\n"); r.commit()
    r.put(FILE, "assistantName: Ama\n# hand edit\n")
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)).toMatchObject({ ok: false })
    expect(r.read(FILE)).toBe("assistantName: Ama\n# hand edit\n")
  })

  it("refuses a settings file symlinked out of the company, and a definitions/ that escapes", async () => {
    const r = makeRepo()
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-")); dirs.push(outside)
    fs.writeFileSync(path.join(outside, "target.yaml"), "theirs: true\n")
    fs.mkdirSync(path.join(r.dir, "definitions", "integrations"), { recursive: true })
    fs.symlinkSync(path.join(outside, "target.yaml"), path.join(r.dir, FILE))
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)).toMatchObject({ ok: false })
    expect(fs.readFileSync(path.join(outside, "target.yaml"), "utf8")).toBe("theirs: true\n")
    const s = makeRepo()
    fs.symlinkSync(outside, path.join(s.dir, "definitions"))
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, s.deps)).toMatchObject({ ok: false })
    expect(fs.readdirSync(outside)).toEqual(["target.yaml"])
  })

  it("refuses a definitions/ or integrations/ that is a link, even one staying inside the company", async () => {
    for (const linked of ["definitions", "definitions/integrations"]) {
      const r = makeRepo()
      r.put("elsewhere/keep.txt", "x"); r.commit()
      fs.mkdirSync(path.dirname(path.join(r.dir, linked)), { recursive: true })
      fs.symlinkSync(path.join(r.dir, "elsewhere"), path.join(r.dir, linked))
      expect(await setAssistantToolImpl("acme", "mcp:figma", true, r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("isn't a plain folder") })
      expect(fs.readdirSync(path.join(r.dir, "elsewhere"))).toEqual(["keep.txt"])
    }
  })

  it("a hand-edited grant outside the id format can be removed, but not added", async () => {
    const r = makeRepo()
    r.put(FILE, "tools: [figma, \"mcp:a.b\"]\n"); r.commit()
    expect(await setAssistantToolImpl("acme", "figma", true, r.deps)).toMatchObject({ ok: false })
    expect(await setAssistantToolImpl("acme", "figma", false, r.deps)).toEqual({ ok: true })
    expect((await readAssistantSettings(r.dir)).tools).toEqual(["mcp:a.b"])
  })

  it("a failed commit still saved the grant and says so", async () => {
    const r = makeRepo()
    const deps: AssistantWriteDeps = { ...r.deps, exec: (cmd, args) => (args.includes("commit") ? Promise.reject(new Error("hook said no")) : defaultExecFile(cmd, args)) }
    expect(await setAssistantToolImpl("acme", "mcp:figma", true, deps)).toMatchObject({ ok: true, message: expect.stringContaining("Saved locally") })
    expect((await readAssistantSettings(r.dir)).tools).toEqual(["mcp:figma"])
  })
})

// AC3: a company whose repo already has bots/ keeps it exactly as it is.
describe("an old bots/ folder", () => {
  it("is never read, changed or deleted by the assistant's writers", async () => {
    const r = makeRepo()
    r.put("bots/sales/bot.yaml", "name: Sales\nagent: codex\ntools: [mcp:figma]\nroutines:\n  - { id: old, name: Old, prompt: x, time: \"08:00\" }\n")
    r.put("bots/sales/soul.md", "SOUL-MARKER")
    r.commit()
    const before = treeHash(path.join(r.dir, "bots"))
    expect((await readAssistantSettings(r.dir))).toEqual({ tools: [], routines: [] })
    await setAssistantToolImpl("acme", "composio:gmail", true, r.deps)
    await saveRoutineImpl("acme", { name: "Morning", prompt: "Hi", time: "07:00" }, r.deps)
    await deleteRoutineImpl("acme", "morning", r.deps)
    expect(treeHash(path.join(r.dir, "bots"))).toBe(before)
    expect(r.git("status", "--porcelain")).toBe("")
  })
})

describe("routines", () => {
  const routine = { name: "Morning brief", prompt: "What changed overnight?", time: "07:00", days: [1, 2, 3, 4, 5] }

  it("add: id from the name, one commit of the settings file, other keys kept", async () => {
    const r = makeRepo()
    r.put(FILE, "# kept\nassistantName: Ama\nfuture: thing\n"); r.commit()
    const before = r.commits()
    expect(await saveRoutineImpl("acme", routine, r.deps)).toEqual({ ok: true, id: "morning-brief" })
    expect(r.commits()).toBe(before + 1)
    expect(r.lastFiles()).toEqual([FILE])
    expect(r.lastSubject()).toBe("Add routine Morning brief")
    expect(r.read(FILE)).toContain("# kept")
    expect(r.read(FILE)).toContain("future: thing")
    expect((await readAssistantSettings(r.dir)).routines).toEqual([{ id: "morning-brief", ...routine }])
    expect(await saveRoutineImpl("acme", routine, r.deps)).toEqual({ ok: true, id: "morning-brief-2" })
  })
  it("refuses a sixth routine", async () => {
    const r = makeRepo()
    for (let i = 0; i < 5; i++) expect(await saveRoutineImpl("acme", routine, r.deps)).toMatchObject({ ok: true })
    const before = r.commits()
    expect(await saveRoutineImpl("acme", routine, r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("at most 5") })
    expect(r.commits()).toBe(before)
  })
  it("edit by id keeps the id and the entry's own unknown keys", async () => {
    const r = makeRepo()
    r.put(FILE, "routines:\n  - id: daily\n    name: Daily\n    prompt: Hi\n    time: \"08:00\"\n    note: mine\n"); r.commit()
    expect(await saveRoutineImpl("acme", { id: "daily", ...routine }, r.deps)).toEqual({ ok: true, id: "daily" })
    expect((await readAssistantSettings(r.dir)).routines).toEqual([{ id: "daily", ...routine }])
    expect(r.read(FILE)).toContain("note: mine")
    expect(r.lastSubject()).toBe("Update routine Morning brief")
  })
  it("an edit that leaves out days keeps the stored ones; one that supplies them writes them", async () => {
    const r = makeRepo()
    await saveRoutineImpl("acme", routine, r.deps)
    expect(await saveRoutineImpl("acme", { id: "morning-brief", name: "Renamed", prompt: routine.prompt, time: routine.time }, r.deps)).toMatchObject({ ok: true })
    expect((await readAssistantSettings(r.dir)).routines[0]).toMatchObject({ name: "Renamed", days: [1, 2, 3, 4, 5] })
    await saveRoutineImpl("acme", { id: "morning-brief", ...routine, days: [0, 6] }, r.deps)
    expect((await readAssistantSettings(r.dir)).routines[0].days).toEqual([0, 6])
  })
  it("the cap counts raw entries, so unreadable hand-edited ones can't grow the file past five", async () => {
    const r = makeRepo()
    r.put(FILE, `routines:\n${Array.from({ length: 5 }, (_, i) => `  - { id: bad${i}, time: nope }\n`).join("")}`); r.commit()
    expect(await saveRoutineImpl("acme", routine, r.deps)).toMatchObject({ ok: false })
  })
  it("refuses editing an id that isn't there, or that two entries share", async () => {
    const r = makeRepo()
    r.put(FILE, "routines:\n  - { id: dup, name: A, prompt: x, time: \"08:00\" }\n  - { id: dup, name: B, prompt: y, time: \"09:00\" }\n"); r.commit()
    const before = r.commits()
    expect(await saveRoutineImpl("acme", { id: "dup", ...routine }, r.deps)).toMatchObject({ ok: false })
    expect(await saveRoutineImpl("acme", { id: "ghost", ...routine }, r.deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
  })
  it.each([
    [{ time: "7:00" }], [{ time: "24:00" }], [{ prompt: "x".repeat(4001) }], [{ prompt: "a\u0000b" }], [{ prompt: "  " }],
    [{ name: "two\nlines" }], [{ name: "n".repeat(61) }], [{ name: "" }], [{ days: [] }], [{ days: [7] }], [{ days: "mon" }], [{ id: "../x" }],
  ])("refuses bad input %j and writes nothing", async (bad) => {
    const r = makeRepo()
    const before = r.commits()
    expect(await saveRoutineImpl("acme", { ...routine, ...(bad as object) } as never, r.deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
    expect(r.git("status", "--porcelain")).toBe("")
  })
  it("refuses a routines: that isn't a list", async () => {
    const r = makeRepo()
    r.put(FILE, "routines: nope\n"); r.commit()
    expect(await saveRoutineImpl("acme", routine, r.deps)).toMatchObject({ ok: false })
    expect(r.read(FILE)).toBe("routines: nope\n")
  })
  it("refuses an external company", async () => {
    const r = makeRepo("external")
    expect(await saveRoutineImpl("acme", routine, r.deps)).toMatchObject({ ok: false })
    expect(r.exists(FILE)).toBe(false)
  })
  it("delete removes the definition in one commit and its on-this-computer switch", async () => {
    const r = makeRepo()
    await saveRoutineImpl("acme", routine, r.deps)
    await saveRoutineImpl("acme", { ...routine, name: "Other" }, r.deps)
    expect(await setRoutineOnImpl("acme", "morning-brief", true, r.deps)).toEqual({ ok: true })
    expect(await setRoutineOnImpl("acme", "other", true, r.deps)).toEqual({ ok: true })
    const before = r.commits()
    expect(await deleteRoutineImpl("acme", "morning-brief", r.deps)).toEqual({ ok: true })
    expect(r.commits()).toBe(before + 1)
    expect(r.lastFiles()).toEqual([FILE])
    expect(r.lastSubject()).toBe("Remove routine Morning brief")
    expect((await readAssistantSettings(r.dir)).routines.map((x) => x.id)).toEqual(["other"])
    expect(JSON.parse(fs.readFileSync(path.join(r.dataDir, "routines-on.json"), "utf8"))).toEqual({ "acme:other": true })
    expect(await deleteRoutineImpl("acme", "morning-brief", r.deps)).toMatchObject({ ok: false })
  })
  it("retiming an ON routine to a time already passed today waits for tomorrow; off stays off", async () => {
    const r = makeRepo()
    await saveRoutineImpl("acme", routine, r.deps)
    await saveRoutineImpl("acme", { ...routine, name: "Other" }, r.deps)
    expect(await setRoutineOnImpl("acme", "morning-brief", true, r.deps)).toEqual({ ok: true })
    const file = path.join(r.dataDir, "routines-on.json")
    const at930 = { ...r.deps, now: () => new Date(2026, 10, 9, 9, 30) }
    expect(await saveRoutineImpl("acme", { id: "morning-brief", ...routine, prompt: "New?" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning-brief": true })
    expect(await saveRoutineImpl("acme", { id: "morning-brief", ...routine, time: "09:00" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning-brief": { skipDate: "2026-11-09" } })
    expect(await saveRoutineImpl("acme", { id: "morning-brief", ...routine, time: "20:00" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning-brief": true })
    expect(await saveRoutineImpl("acme", { id: "other", ...routine, time: "09:00" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).not.toHaveProperty("acme:other")
  })
  it("a new routine starts paused even over a stale switch", async () => {
    const r = makeRepo()
    const file = path.join(r.dataDir, "routines-on.json")
    fs.writeFileSync(file, JSON.stringify({ "acme:morning-brief": true }))
    await saveRoutineImpl("acme", routine, r.deps)
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({})
  })
  it("delete refuses an external company", async () => {
    const r = makeRepo("external")
    r.put(FILE, "routines:\n  - { id: d, name: D, prompt: x, time: \"08:00\" }\n"); r.commit()
    expect(await deleteRoutineImpl("acme", "d", r.deps)).toMatchObject({ ok: false })
    expect(r.read(FILE)).toContain("id: d")
  })
})

// AC27: a chat-drafted skill is made ready without writing anything; the app picks the name and writes the frontmatter.
describe("composeSkillDraft", () => {
  const PACKS = path.resolve(__dirname, "../../templates/packs")
  const draft = (title: string, files: Record<string, string> = { "SKILL.md": "# Do it\n" }) => ({ title, description: "When it fits.", files })

  it("takes the free name, then -2 when the company already holds one, writing nothing", async () => {
    const { composeSkillDraft } = await import("./mutations")
    const r = makeRepo()
    const first = await composeSkillDraft(r.dir, draft("Weekly Invoices"), { packsRoot: PACKS })
    expect(first).toMatchObject({ ok: true, slug: "weekly-invoices" })
    expect((first as { files: Record<string, string> }).files["SKILL.md"]).toBe('---\nname: weekly-invoices\ndescription: "When it fits."\n---\n\n# Do it\n')
    expect(r.exists(".agents/skills/weekly-invoices")).toBe(false)
    r.put(".agents/skills/weekly-invoices/SKILL.md", "mine")
    expect(await composeSkillDraft(r.dir, draft("Weekly Invoices"), { packsRoot: PACKS })).toMatchObject({ ok: true, slug: "weekly-invoices-2" })
  })

  it("never takes a name a pack ships", async () => {
    const { composeSkillDraft } = await import("./mutations")
    const r = makeRepo()
    expect(await composeSkillDraft(r.dir, draft("Copywriting"), { packsRoot: PACKS })).toMatchObject({ ok: true, slug: "copywriting-2" })
  })

  it("refuses credential-looking text, and a draft whose frontmatter pushes it past the size cap", async () => {
    const { composeSkillDraft } = await import("./mutations")
    const { MAX_DRAFT_BYTES } = await import("@/lib/chat/skill-draft")
    const r = makeRepo()
    expect(await composeSkillDraft(r.dir, draft("Keys", { "SKILL.md": `use sk-ant-${"a".repeat(40)}` }), { packsRoot: PACKS })).toMatchObject({ ok: false, message: expect.stringMatching(/password or a key/) })
    expect(await composeSkillDraft(r.dir, draft("Big", { "SKILL.md": "x".repeat(MAX_DRAFT_BYTES) }), { packsRoot: PACKS })).toMatchObject({ ok: false })
  })

  it("newSkillMarkdown with no body is exactly what New skill has always written", async () => {
    const { newSkillMarkdown } = await import("./mutations")
    expect(newSkillMarkdown("invoices", "Invoices", 'When a bill is due: "send it".')).toBe(
      '---\nname: invoices\ndescription: "When a bill is due: \\"send it\\"."\n---\n\n# Invoices\n\nWrite here, in plain words, what your assistant should do when this skill is used.\n'
    )
  })
})
