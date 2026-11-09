import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createBotImpl, updateBotImpl, deleteBotImpl, retryBotCommitImpl, saveRoutineImpl, deleteRoutineImpl, setBotReadAloudImpl, setBotToolImpl, realBotDeps, type BotWriteDeps } from "./mutations"
import { setRoutineOnImpl } from "./routines"
import { listBots, readBot, SOUL_MAX_CHARS } from "./bots"
import { defaultExecFile } from "@/lib/default-exec-file"

const dirs: string[] = []
function makeRepo(kind: "command-set" | "external" = "command-set") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-mut-"))
  dirs.push(dir)
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" })
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
  fs.writeFileSync(path.join(dir, "README.md"), "x"); git("add", "."); git("commit", "-qm", "init")
  const deps: BotWriteDeps = { ...realBotDeps, agents: async () => [{ id: "acme", rootPath: dir, kind }] }
  const put = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text) }
  return {
    dir, git, deps, put,
    read: (p: string) => fs.readFileSync(path.join(dir, p), "utf8"),
    exists: (p: string) => fs.existsSync(path.join(dir, p)),
    lastFiles: () => git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort(),
    lastSubject: () => git("log", "-1", "--format=%s").trim(),
    commits: () => Number(git("rev-list", "--count", "HEAD").trim()),
    seedAssistant: () => { put("bots/assistant/bot.yaml", "name: Assistant\n"); put("bots/assistant/soul.md", ""); git("add", "."); git("commit", "-qm", "assistant") },
  }
}
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

const sales = { name: "Sales", color: "#0369a1", agent: null }

describe("createBotImpl", () => {
  it("writes bot.yaml and soul.md and commits exactly those two paths", async () => {
    const r = makeRepo(); r.seedAssistant()
    r.put("unrelated.txt", "someone else's work")
    expect(await createBotImpl("acme", { ...sales, soul: "Be brief." }, r.deps)).toEqual({ ok: true, slug: "sales" })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml", "bots/sales/soul.md"])
    expect(r.lastSubject()).toBe("Add bot Sales")
    expect(r.git("status", "--porcelain")).toContain("unrelated.txt")
    expect(await readBot(r.dir, "sales")).toMatchObject({ name: "Sales", color: "#0369a1", agent: null, soul: "Be brief.", skills: [], tools: [] })
  })
  it("a company with no bots/ keeps its Assistant: the first new bot materialises it in the same commit", async () => {
    const r = makeRepo()
    expect(await createBotImpl("acme", sales, r.deps)).toEqual({ ok: true, slug: "sales" })
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml", "bots/assistant/soul.md", "bots/sales/bot.yaml", "bots/sales/soul.md"])
    expect((await listBots(r.dir)).map((b) => b.slug)).toEqual(["assistant", "sales"])
  })
  it("a name collision gets -2", async () => {
    const r = makeRepo(); r.seedAssistant()
    await createBotImpl("acme", sales, r.deps)
    expect(await createBotImpl("acme", sales, r.deps)).toEqual({ ok: true, slug: "sales-2" })
  })
  it.each([["New"], ["Settings"], ["Claude Code"], ["Assistant"]])("never takes the reserved slug for %s", async (name) => {
    const r = makeRepo(); r.seedAssistant()
    const res = await createBotImpl("acme", { ...sales, name }, r.deps)
    expect(res.ok && res.slug).toMatch(/-2$/)
  })
  it("a name with no Latin letters gets the bot fallback slug", async () => {
    const r = makeRepo(); r.seedAssistant()
    expect(await createBotImpl("acme", { ...sales, name: "営業" }, r.deps)).toEqual({ ok: true, slug: "bot" })
  })
  it.each([
    [{ name: "" }], [{ name: "a/b" }], [{ name: ".hidden" }], [{ name: "two\nlines" }], [{ name: "x".repeat(41) }],
    [{ color: "#123456" }], [{ agent: "not-an-agent" }], [{ soul: "x".repeat(SOUL_MAX_CHARS + 1) }],
  ])("refuses bad input %j and writes nothing", async (bad) => {
    const r = makeRepo(); r.seedAssistant()
    const before = r.commits()
    const res = await createBotImpl("acme", { ...sales, ...(bad as object) } as never, r.deps)
    expect(res.ok).toBe(false)
    expect(r.commits()).toBe(before)
    expect(fs.readdirSync(path.join(r.dir, "bots"))).toEqual(["assistant"])
  })
  it("refuses an external company and writes nothing", async () => {
    const r = makeRepo("external")
    expect(await createBotImpl("acme", sales, r.deps)).toMatchObject({ ok: false })
    expect(r.exists("bots")).toBe(false)
  })
  it("refuses an unknown company", async () => {
    const r = makeRepo()
    expect(await createBotImpl("nope", sales, r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("not found") })
  })
  it("refuses a symlinked bots/ that escapes the company", async () => {
    const r = makeRepo()
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-")); dirs.push(outside)
    fs.symlinkSync(outside, path.join(r.dir, "bots"))
    expect(await createBotImpl("acme", sales, r.deps)).toMatchObject({ ok: false })
    expect(fs.readdirSync(outside)).toEqual([])
  })
  it("a failed commit still saved the bot and says so", async () => {
    const r = makeRepo(); r.seedAssistant()
    const deps: BotWriteDeps = { ...r.deps, exec: (cmd, args) => (args.includes("commit") ? Promise.reject(new Error("hook said no")) : defaultExecFile(cmd, args)) }
    const res = await createBotImpl("acme", sales, deps)
    expect(res).toMatchObject({ ok: true, slug: "sales", message: expect.stringContaining("Saved locally") })
    expect(r.exists("bots/sales/bot.yaml")).toBe(true)
  })
})

describe("updateBotImpl", () => {
  it("preserves unknown keys and comments, commits only the changed file", async () => {
    const r = makeRepo()
    r.put("bots/sales/bot.yaml", "# mine\nname: Sales\ncolor: \"#0369a1\"\nfuture: keep-me\nskills: [a]\n")
    r.put("bots/sales/soul.md", "old")
    r.seedAssistant()
    expect(await updateBotImpl("acme", "sales", { name: "Deals", agent: "kiro" }, r.deps)).toEqual({ ok: true })
    const text = r.read("bots/sales/bot.yaml")
    expect(text).toContain("# mine"); expect(text).toContain("future: keep-me")
    expect(await readBot(r.dir, "sales")).toMatchObject({ name: "Deals", agent: "kiro", soul: "old", skills: ["a"] })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml"])
    expect(r.lastSubject()).toBe("Update bot Deals")
  })
  it("agent null removes the override; soul alone touches only soul.md", async () => {
    const r = makeRepo()
    r.put("bots/sales/bot.yaml", "name: Sales\nagent: kiro\n"); r.put("bots/sales/soul.md", "old"); r.seedAssistant()
    await updateBotImpl("acme", "sales", { agent: null }, r.deps)
    expect(r.read("bots/sales/bot.yaml")).not.toContain("agent")
    await updateBotImpl("acme", "sales", { soul: "new" }, r.deps)
    expect(r.lastFiles()).toEqual(["bots/sales/soul.md"])
    expect(r.read("bots/sales/soul.md")).toBe("new")
  })
  it("the first edit of the implicit Assistant writes both files", async () => {
    const r = makeRepo()
    expect(await updateBotImpl("acme", "assistant", { soul: "Hello" }, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml", "bots/assistant/soul.md"])
    expect(await readBot(r.dir, "assistant")).toMatchObject({ name: "Assistant", soul: "Hello", implicit: false })
  })
  it("refuses a soul over the cap without truncating", async () => {
    const r = makeRepo(); r.seedAssistant()
    const res = await updateBotImpl("acme", "assistant", { soul: "x".repeat(SOUL_MAX_CHARS + 1) }, r.deps)
    expect(res).toMatchObject({ ok: false, message: expect.stringContaining("8,000") })
    expect(r.read("bots/assistant/soul.md")).toBe("")
  })
  it("refuses when soul.md has uncommitted changes", async () => {
    const r = makeRepo(); r.seedAssistant()
    r.put("bots/assistant/soul.md", "hand edit")
    expect(await updateBotImpl("acme", "assistant", { soul: "mine" }, r.deps)).toMatchObject({ ok: false })
    expect(r.read("bots/assistant/soul.md")).toBe("hand edit")
  })
  it("refuses a slug like ../x and a missing bot", async () => {
    const r = makeRepo(); r.seedAssistant()
    expect(await updateBotImpl("acme", "../x", { name: "X" }, r.deps)).toMatchObject({ ok: false })
    expect(await updateBotImpl("acme", "ghost", { name: "X" }, r.deps)).toMatchObject({ ok: false })
  })
  it("refuses a soul.md symlinked out of the company", async () => {
    const r = makeRepo(); r.seedAssistant()
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-")); dirs.push(outside)
    fs.writeFileSync(path.join(outside, "target.md"), "theirs")
    fs.rmSync(path.join(r.dir, "bots/assistant/soul.md"))
    fs.symlinkSync(path.join(outside, "target.md"), path.join(r.dir, "bots/assistant/soul.md"))
    r.git("add", "."); r.git("commit", "-qm", "link")
    expect(await updateBotImpl("acme", "assistant", { soul: "pwn" }, r.deps)).toMatchObject({ ok: false })
    expect(fs.readFileSync(path.join(outside, "target.md"), "utf8")).toBe("theirs")
  })
  it("refuses an external company", async () => {
    const r = makeRepo("external")
    expect(await updateBotImpl("acme", "assistant", { soul: "x" }, r.deps)).toMatchObject({ ok: false })
    expect(r.exists("bots")).toBe(false)
  })
})

describe("deleteBotImpl", () => {
  it("removes the folder in one commit; the last bot can't be deleted", async () => {
    const r = makeRepo(); r.seedAssistant()
    await createBotImpl("acme", sales, r.deps)
    expect(await deleteBotImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.exists("bots/sales")).toBe(false)
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml", "bots/sales/soul.md"])
    expect(r.lastSubject()).toBe("Remove bot Sales")
    expect(await deleteBotImpl("acme", "assistant", r.deps)).toMatchObject({ ok: false, message: expect.stringContaining("last") })
    expect(r.exists("bots/assistant/bot.yaml")).toBe(true)
  })
  it("refuses the implicit Assistant (nothing on disk)", async () => {
    const r = makeRepo()
    expect(await deleteBotImpl("acme", "assistant", r.deps)).toMatchObject({ ok: false })
  })
  it("refuses a bot with uncommitted changes", async () => {
    const r = makeRepo(); r.seedAssistant()
    await createBotImpl("acme", sales, r.deps)
    r.put("bots/sales/soul.md", "hand edit")
    expect(await deleteBotImpl("acme", "sales", r.deps)).toMatchObject({ ok: false })
    expect(r.read("bots/sales/soul.md")).toBe("hand edit")
  })
  it("refuses a bot folder symlinked out of the company", async () => {
    const r = makeRepo(); r.seedAssistant()
    await createBotImpl("acme", sales, r.deps)
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-")); dirs.push(outside)
    fs.writeFileSync(path.join(outside, "bot.yaml"), "name: Evil\n")
    fs.symlinkSync(outside, path.join(r.dir, "bots", "evil"))
    expect(await deleteBotImpl("acme", "evil", r.deps)).toMatchObject({ ok: false })
    expect(fs.readdirSync(outside)).toEqual(["bot.yaml"])
  })
  it("refuses an external company", async () => {
    const r = makeRepo("external"); r.seedAssistant(); r.put("bots/b/bot.yaml", "name: B\n"); r.git("add", "."); r.git("commit", "-qm", "b")
    expect(await deleteBotImpl("acme", "b", r.deps)).toMatchObject({ ok: false })
    expect(r.exists("bots/b/bot.yaml")).toBe(true)
  })
})

describe("fix round 1", () => {
  const hook = (dir: string, on: boolean) => {
    const f = path.join(dir, ".git", "hooks", "pre-commit")
    if (on) { fs.writeFileSync(f, "#!/bin/sh\nexit 1\n"); fs.chmodSync(f, 0o755) } else fs.rmSync(f, { force: true })
  }
  it("a create whose commit failed can be retried, and a later update then works", async () => {
    const r = makeRepo(); r.seedAssistant()
    hook(r.dir, true)
    const res = await createBotImpl("acme", sales, r.deps)
    expect(res).toMatchObject({ ok: true, slug: "sales", retry: true, message: expect.stringContaining("Saved locally") })
    expect(await updateBotImpl("acme", "sales", { soul: "x" }, r.deps)).toMatchObject({ ok: false })
    hook(r.dir, false)
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml", "bots/sales/soul.md"])
    expect(r.lastSubject()).toBe("Add bot Sales")
    expect(await updateBotImpl("acme", "sales", { soul: "x" }, r.deps)).toEqual({ ok: true })
  })
  it("retrying the first bot also commits the Assistant written beside it", async () => {
    const r = makeRepo()
    hook(r.dir, true)
    await createBotImpl("acme", sales, r.deps)
    hook(r.dir, false)
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.git("status", "--porcelain")).toBe("")
  })
  it("retrying another bot never sweeps a person's own uncommitted bots/assistant into the commit", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "name: My own\n"); r.put("bots/assistant/soul.md", "mine")
    r.put("bots/sales/bot.yaml", "name: Sales\n"); r.put("bots/sales/soul.md", "")
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/sales/bot.yaml", "bots/sales/soul.md"])
    expect(r.git("status", "--porcelain")).toContain("bots/assistant/")
  })
  it("a delete whose commit failed can be retried, and the name can be used again", async () => {
    const r = makeRepo(); r.seedAssistant()
    await createBotImpl("acme", sales, r.deps)
    hook(r.dir, true)
    expect(await deleteBotImpl("acme", "sales", r.deps)).toMatchObject({ ok: true, retry: true })
    hook(r.dir, false)
    expect(await retryBotCommitImpl("acme", "sales", r.deps)).toEqual({ ok: true })
    expect(r.lastSubject()).toBe("Remove bot Sales")
    expect(r.git("status", "--porcelain")).toBe("")
    expect(await createBotImpl("acme", sales, r.deps)).toEqual({ ok: true, slug: "sales" })
  })
  it("retry with nothing pending is a no-op; bad slug and external refused", async () => {
    const r = makeRepo(); r.seedAssistant()
    const before = r.commits()
    expect(await retryBotCommitImpl("acme", "assistant", r.deps)).toEqual({ ok: true })
    expect(r.commits()).toBe(before)
    expect(await retryBotCommitImpl("acme", "../x", r.deps)).toMatchObject({ ok: false })
    const e = makeRepo("external")
    expect(await retryBotCommitImpl("acme", "assistant", e.deps)).toMatchObject({ ok: false })
  })
  it("a hand-made bots/Assistant/ doesn't break create", async () => {
    const r = makeRepo()
    r.put("bots/Assistant/notes.txt", "mine"); r.git("add", "."); r.git("commit", "-qm", "hand")
    expect(await createBotImpl("acme", sales, r.deps)).toMatchObject({ ok: true, slug: "sales" })
    expect(r.read("bots/Assistant/notes.txt")).toBe("mine")
  })
  it.each([["\u0000"], ["\u0007"], ["\u001b[31m"], ["\u007f"]])("refuses a soul with control character %j", async (c) => {
    const r = makeRepo(); r.seedAssistant()
    expect(await updateBotImpl("acme", "assistant", { soul: `a${c}b` }, r.deps)).toMatchObject({ ok: false })
  })
  it("allows tabs and newlines in the soul", async () => {
    const r = makeRepo(); r.seedAssistant()
    expect(await updateBotImpl("acme", "assistant", { soul: "a\tb\r\nc" }, r.deps)).toEqual({ ok: true })
  })
  it("readBot strips control characters from a hand-edited soul.md", async () => {
    const r = makeRepo(); r.put("bots/assistant/bot.yaml", "name: A\n"); r.put("bots/assistant/soul.md", "a\u0000b\u001bc\td\n")
    expect((await readBot(r.dir, "assistant"))?.soul).toBe("abc\td\n")
  })
  it("a field set to undefined is treated as absent", async () => {
    const r = makeRepo()
    r.put("bots/sales/bot.yaml", "name: Sales\ncolor: \"#0369a1\"\nagent: kiro\n"); r.put("bots/sales/soul.md", "keep"); r.seedAssistant()
    const before = r.commits()
    expect(await updateBotImpl("acme", "sales", { name: undefined, color: undefined, agent: undefined, soul: undefined }, r.deps)).toEqual({ ok: true })
    expect(r.commits()).toBe(before)
    expect(await readBot(r.dir, "sales")).toMatchObject({ name: "Sales", agent: "kiro", soul: "keep" })
    expect(await createBotImpl("acme", { ...sales, name: undefined } as never, r.deps)).toMatchObject({ ok: false })
  })
  it("refuses a bots/ that is a symlink, even one pointing inside the company", async () => {
    const r = makeRepo()
    fs.mkdirSync(path.join(r.dir, "elsewhere"))
    fs.symlinkSync(path.join(r.dir, "elsewhere"), path.join(r.dir, "bots"))
    expect(await createBotImpl("acme", sales, r.deps)).toMatchObject({ ok: false })
    expect(await updateBotImpl("acme", "assistant", { soul: "x" }, r.deps)).toMatchObject({ ok: false })
    expect(fs.readdirSync(path.join(r.dir, "elsewhere"))).toEqual([])
  })
})

describe("routines on a bot", () => {
  const routine = { name: "Morning brief", prompt: "What changed overnight?", time: "07:00", days: [1, 2, 3, 4, 5] }
  const withData = (r: ReturnType<typeof makeRepo>) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bot-mut-data-"))
    dirs.push(dataDir)
    return { deps: { ...r.deps, dataDir, now: () => new Date(2026, 10, 9, 6, 0) }, dataDir }
  }

  it("add: id from the name, one commit of bot.yaml, unknown keys kept", async () => {
    const r = makeRepo(); r.seedAssistant()
    r.put("bots/assistant/bot.yaml", "# kept\nname: Assistant\nfuture: thing\n"); r.git("add", "."); r.git("commit", "-qm", "x")
    const { deps } = withData(r)
    const before = r.commits()
    expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toEqual({ ok: true, id: "morning-brief" })
    expect(r.commits()).toBe(before + 1)
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml"])
    expect(r.read("bots/assistant/bot.yaml")).toContain("# kept")
    expect(r.read("bots/assistant/bot.yaml")).toContain("future: thing")
    expect((await readBot(r.dir, "assistant"))?.routines).toEqual([{ id: "morning-brief", ...routine }])
    expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toEqual({ ok: true, id: "morning-brief-2" })
  })
  it("refuses a sixth routine", async () => {
    const r = makeRepo(); r.seedAssistant()
    const { deps } = withData(r)
    for (let i = 0; i < 5; i++) expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toMatchObject({ ok: true })
    const before = r.commits()
    expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
  })
  it("edit by id keeps the id and the entry's own unknown keys", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "name: Assistant\nroutines:\n  - id: daily\n    name: Daily\n    prompt: Hi\n    time: \"08:00\"\n    note: mine\n")
    r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "x")
    const { deps } = withData(r)
    expect(await saveRoutineImpl("acme", "assistant", { id: "daily", ...routine }, deps)).toEqual({ ok: true, id: "daily" })
    expect((await readBot(r.dir, "assistant"))?.routines).toEqual([{ id: "daily", ...routine }])
    expect(r.read("bots/assistant/bot.yaml")).toContain("note: mine")
    expect(r.lastSubject()).toBe("Update routine Morning brief for bot Assistant")
  })
  it("an edit that leaves out days keeps the stored ones; one that supplies them writes them", async () => {
    const r = makeRepo(); r.seedAssistant()
    const { deps } = withData(r)
    await saveRoutineImpl("acme", "assistant", routine, deps)
    expect(await saveRoutineImpl("acme", "assistant", { id: "morning-brief", name: "Renamed", prompt: routine.prompt, time: routine.time }, deps)).toMatchObject({ ok: true })
    expect((await readBot(r.dir, "assistant"))?.routines[0]).toMatchObject({ name: "Renamed", days: [1, 2, 3, 4, 5] })
    await saveRoutineImpl("acme", "assistant", { id: "morning-brief", ...routine, days: [0, 6] }, deps)
    expect((await readBot(r.dir, "assistant"))?.routines[0].days).toEqual([0, 6])
  })
  it("the cap counts raw entries, so unreadable hand-edited ones can't grow the file past five", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", `name: Assistant\nroutines:\n${Array.from({ length: 5 }, (_, i) => `  - { id: bad${i}, time: nope }\n`).join("")}`)
    r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "x")
    const { deps } = withData(r)
    expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toMatchObject({ ok: false })
  })
  it("refuses editing an id that isn't there, or that two entries share", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "name: Assistant\nroutines:\n  - { id: dup, name: A, prompt: x, time: \"08:00\" }\n  - { id: dup, name: B, prompt: y, time: \"09:00\" }\n")
    r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "x")
    const { deps } = withData(r)
    const before = r.commits()
    expect(await saveRoutineImpl("acme", "assistant", { id: "dup", ...routine }, deps)).toMatchObject({ ok: false })
    expect(await saveRoutineImpl("acme", "assistant", { id: "ghost", ...routine }, deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
  })
  it.each([
    [{ time: "7:00" }], [{ time: "24:00" }], [{ prompt: "x".repeat(4001) }], [{ prompt: "a\u0000b" }], [{ prompt: "  " }],
    [{ name: "two\nlines" }], [{ name: "n".repeat(61) }], [{ name: "" }], [{ days: [] }], [{ days: [7] }], [{ days: "mon" }], [{ id: "../x" }],
  ])("refuses bad input %j and writes nothing", async (bad) => {
    const r = makeRepo(); r.seedAssistant()
    const { deps } = withData(r)
    const before = r.commits()
    expect(await saveRoutineImpl("acme", "assistant", { ...routine, ...(bad as object) } as never, deps)).toMatchObject({ ok: false })
    expect(r.commits()).toBe(before)
    expect(r.git("status", "--porcelain")).toBe("")
  })
  it("refuses an external company", async () => {
    const r = makeRepo("external"); r.seedAssistant()
    const { deps } = withData(r)
    expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toMatchObject({ ok: false })
    expect(r.read("bots/assistant/bot.yaml")).toBe("name: Assistant\n")
  })
  it("the implicit Assistant materialises with its first routine", async () => {
    const r = makeRepo()
    const { deps } = withData(r)
    expect(await saveRoutineImpl("acme", "assistant", routine, deps)).toEqual({ ok: true, id: "morning-brief" })
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml", "bots/assistant/soul.md"])
    const bot = await readBot(r.dir, "assistant")
    expect(bot?.implicit).toBe(false)
    expect(bot?.routines.map((x) => x.id)).toEqual(["morning-brief"])
  })
  it("delete removes the definition in one commit and its on-this-computer switch", async () => {
    const r = makeRepo(); r.seedAssistant()
    const { deps, dataDir } = withData(r)
    await saveRoutineImpl("acme", "assistant", routine, deps)
    await saveRoutineImpl("acme", "assistant", { ...routine, name: "Other" }, deps)
    expect(await setRoutineOnImpl("acme", "assistant", "morning-brief", true, deps)).toEqual({ ok: true })
    expect(await setRoutineOnImpl("acme", "assistant", "other", true, deps)).toEqual({ ok: true })
    const before = r.commits()
    expect(await deleteRoutineImpl("acme", "assistant", "morning-brief", deps)).toEqual({ ok: true })
    expect(r.commits()).toBe(before + 1)
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml"])
    expect(r.lastSubject()).toBe("Remove routine Morning brief from bot Assistant")
    expect((await readBot(r.dir, "assistant"))?.routines.map((x) => x.id)).toEqual(["other"])
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, "routines-on.json"), "utf8"))).toEqual({ "acme:assistant:other": true })
    expect(await deleteRoutineImpl("acme", "assistant", "morning-brief", deps)).toMatchObject({ ok: false })
  })
  it("fix 1: retiming an ON routine to a time already passed today waits for tomorrow; off stays off", async () => {
    const r = makeRepo(); r.seedAssistant()
    const { deps, dataDir } = withData(r)
    await saveRoutineImpl("acme", "assistant", routine, deps)
    await saveRoutineImpl("acme", "assistant", { ...routine, name: "Other" }, deps)
    expect(await setRoutineOnImpl("acme", "assistant", "morning-brief", true, deps)).toEqual({ ok: true })
    const file = path.join(dataDir, "routines-on.json")
    const at930 = { ...deps, now: () => new Date(2026, 10, 9, 9, 30) }
    // Same time, other fields: the switch is left alone.
    expect(await saveRoutineImpl("acme", "assistant", { id: "morning-brief", ...routine, prompt: "New?" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:assistant:morning-brief": true })
    expect(await saveRoutineImpl("acme", "assistant", { id: "morning-brief", ...routine, time: "09:00" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:assistant:morning-brief": { skipDate: "2026-11-09" } })
    expect(await saveRoutineImpl("acme", "assistant", { id: "morning-brief", ...routine, time: "20:00" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:assistant:morning-brief": true })
    expect(await saveRoutineImpl("acme", "assistant", { id: "other", ...routine, time: "09:00" }, at930)).toMatchObject({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).not.toHaveProperty("acme:assistant:other")
  })
  it("a new routine starts paused even over a stale switch (bot recreated; yaml hand-edited)", async () => {
    const r = makeRepo(); r.seedAssistant()
    const { deps, dataDir } = withData(r)
    const file = path.join(dataDir, "routines-on.json")
    await createBotImpl("acme", sales, deps)
    await saveRoutineImpl("acme", "sales", routine, deps)
    await setRoutineOnImpl("acme", "sales", "morning-brief", true, deps)
    await deleteBotImpl("acme", "sales", deps)
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({})
    // Stale key planted anyway (older version / failed forget): add must still start off.
    fs.writeFileSync(file, JSON.stringify({ "acme:sales:morning-brief": true, "acme:assistant:morning-brief": true }))
    await createBotImpl("acme", sales, deps)
    await saveRoutineImpl("acme", "sales", routine, deps)
    await saveRoutineImpl("acme", "assistant", routine, deps)
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({})
  })
  it("deleting a bot forgets all its switches", async () => {
    const r = makeRepo(); r.seedAssistant()
    const { deps, dataDir } = withData(r)
    await createBotImpl("acme", sales, deps)
    await saveRoutineImpl("acme", "sales", routine, deps)
    await saveRoutineImpl("acme", "assistant", routine, deps)
    await setRoutineOnImpl("acme", "sales", "morning-brief", true, deps)
    await setRoutineOnImpl("acme", "assistant", "morning-brief", true, deps)
    await deleteBotImpl("acme", "sales", deps)
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, "routines-on.json"), "utf8"))).toEqual({ "acme:assistant:morning-brief": true })
  })
  it("delete refuses an external company", async () => {
    const r = makeRepo("external")
    r.put("bots/assistant/bot.yaml", "name: Assistant\nroutines:\n  - { id: d, name: D, prompt: x, time: \"08:00\" }\n"); r.git("add", "."); r.git("commit", "-qm", "x")
    const { deps } = withData(r)
    expect(await deleteRoutineImpl("acme", "assistant", "d", deps)).toMatchObject({ ok: false })
    expect(r.read("bots/assistant/bot.yaml")).toContain("id: d")
  })
})

describe("setBotReadAloudImpl", () => {
  it("round-trips true, false and null (null deletes the key); other voice keys and comments stay", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "# mine\nname: Assistant\nvoice:\n  pitch: low\n"); r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "a")
    r.put("unrelated.txt", "x")
    expect(await setBotReadAloudImpl("acme", "assistant", true, r.deps)).toEqual({ ok: true })
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({ readAloud: true })
    expect(r.read("bots/assistant/bot.yaml")).toContain("pitch: low")
    expect(r.read("bots/assistant/bot.yaml")).toContain("# mine")
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml"])
    expect(r.git("status", "--porcelain")).toContain("unrelated.txt")
    await setBotReadAloudImpl("acme", "assistant", false, r.deps)
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({ readAloud: false })
    await setBotReadAloudImpl("acme", "assistant", null, r.deps)
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({})
    expect(r.read("bots/assistant/bot.yaml")).not.toContain("readAloud")
    expect(r.read("bots/assistant/bot.yaml")).toContain("pitch: low")
  })
  it("a malformed voice value reads as absent, and setting replaces it", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "name: Assistant\nvoice: loud\n"); r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "a")
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({})
    expect((await setBotReadAloudImpl("acme", "assistant", true, r.deps)).ok).toBe(true)
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({ readAloud: true })
  })
  it("a readAloud that is not a boolean reads as absent", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "name: Assistant\nvoice:\n  readAloud: 'yes'\n"); r.put("bots/assistant/soul.md", "")
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({})
  })
  it("the implicit Assistant is written to disk the first time", async () => {
    const r = makeRepo()
    expect(await setBotReadAloudImpl("acme", "assistant", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml", "bots/assistant/soul.md"])
    expect((await readBot(r.dir, "assistant"))?.voice).toEqual({ readAloud: true })
  })
  it("refuses an external company, a non-boolean, and writes nothing", async () => {
    const r = makeRepo("external"); r.seedAssistant()
    const n = r.commits()
    expect((await setBotReadAloudImpl("acme", "assistant", true, r.deps)).ok).toBe(false)
    const c = makeRepo(); c.seedAssistant()
    expect((await setBotReadAloudImpl("acme", "assistant", "yes" as never, c.deps)).ok).toBe(false)
    expect(r.commits()).toBe(n)
    expect(r.read("bots/assistant/bot.yaml")).not.toContain("readAloud")
  })
})

describe("setBotToolImpl", () => {
  it("on / off / idempotent; keeps comments and other keys; one-file commit", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "# mine\nname: Assistant\nvoice:\n  pitch: low\n"); r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "a")
    expect(await setBotToolImpl("acme", "assistant", "mcp:figma", true, r.deps)).toEqual({ ok: true })
    expect((await readBot(r.dir, "assistant"))?.tools).toEqual(["mcp:figma"])
    expect(r.read("bots/assistant/bot.yaml")).toContain("# mine")
    expect(r.read("bots/assistant/bot.yaml")).toContain("pitch: low")
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml"])
    const n = r.commits()
    await setBotToolImpl("acme", "assistant", "mcp:figma", true, r.deps)
    expect(r.commits()).toBe(n)
    await setBotToolImpl("acme", "assistant", "mcp:figma", false, r.deps)
    expect((await readBot(r.dir, "assistant"))?.tools).toEqual([])
  })
  it("the implicit Assistant is written first, with the tool", async () => {
    const r = makeRepo()
    expect(await setBotToolImpl("acme", "assistant", "composio:gmail", true, r.deps)).toEqual({ ok: true })
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml", "bots/assistant/soul.md"])
    expect((await readBot(r.dir, "assistant"))?.tools).toEqual(["composio:gmail"])
  })
  it("refuses an unknown bot, a bad tool id and external companies", async () => {
    const r = makeRepo(); r.seedAssistant()
    expect((await setBotToolImpl("acme", "nobody", "mcp:figma", true, r.deps)).ok).toBe(false)
    expect((await setBotToolImpl("acme", "assistant", "figma", true, r.deps)).ok).toBe(false)
    expect((await setBotToolImpl("acme", "assistant", "mcp:../x", true, r.deps)).ok).toBe(false)
    const e = makeRepo("external")
    expect((await setBotToolImpl("acme", "assistant", "mcp:figma", true, e.deps)).ok).toBe(false)
  })
  it("a later createBot/update round-trip keeps tools (writeNewBot carries them)", async () => {
    const r = makeRepo()
    await setBotToolImpl("acme", "assistant", "mcp:figma", true, r.deps)
    await updateBotImpl("acme", "assistant", { name: "Helper" }, r.deps)
    expect((await readBot(r.dir, "assistant"))?.tools).toEqual(["mcp:figma"])
  })
  it("a hand-edited grant outside the id format can be removed, but not added", async () => {
    const r = makeRepo()
    r.put("bots/assistant/bot.yaml", "name: Assistant\ntools: [figma, \"mcp:a.b\"]\n"); r.put("bots/assistant/soul.md", ""); r.git("add", "."); r.git("commit", "-qm", "a")
    expect(await setBotToolImpl("acme", "assistant", "figma", true, r.deps)).toMatchObject({ ok: false })
    expect(await setBotToolImpl("acme", "assistant", "figma", false, r.deps)).toEqual({ ok: true })
    expect((await readBot(r.dir, "assistant"))?.tools).toEqual(["mcp:a.b"])
    expect(r.lastFiles()).toEqual(["bots/assistant/bot.yaml"])
  })
})
