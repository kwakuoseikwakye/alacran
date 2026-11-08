import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { createBotImpl, updateBotImpl, deleteBotImpl, retryBotCommitImpl, realBotDeps, type BotWriteDeps } from "./mutations"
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
