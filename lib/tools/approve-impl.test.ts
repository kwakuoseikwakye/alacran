import { mkdtemp, readdir, stat, readFile } from "node:fs/promises"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { composeSkillDraft, realAssistantDeps, type AssistantWriteDeps } from "@/lib/assistant/mutations"
import { SKILL_DRAFT_TOOL } from "@/lib/chat/skill-draft"
import { parseChatAnswer } from "@/lib/assistant/action-envelope"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import type { Agent } from "@/lib/adapters/types"
import { addToolAction, listToolActions, STALE_RUNNING_MS } from "./actions-store"
import { approveToolActionImpl, discardToolActionImpl, GONE, type ApproveDeps } from "./approve-impl"
import type { ConnectedTool } from "./connected"
import { runMcpAction, type ActionChild, type ActionSpawnFn } from "./execute-mcp"
import { toolActionArgs } from "./execute-mcp"
import { executeComposioForApproval } from "@/lib/composio/catalog"

const agent = { id: "acme", name: "Acme", rootPath: "/x/acme" } as Agent
const mcpTool: ConnectedTool = { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", url: "https://mcp.figma.com/mcp", readTools: [], inChat: "custom" }
const granted = (tools: string[]) => async () => ({ tools, routines: [] })
const draft = { chatId: "c1", toolId: "mcp:figma", name: "post_comment", arguments: { text: "hi" }, summary: "Post a comment" }

let dir: string
let spawns: Array<{ cmd: string; args: string[] }>
let deps: ApproveDeps
const streamOut = (result: string, calls: Array<{ name: string; input: unknown }> = [{ name: "mcp__figma__post_comment", input: { text: "hi" } }]) =>
  [
    ...calls.map((c, i) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: `t${i}`, name: c.name, input: c.input }] } })),
    JSON.stringify({ type: "result", subtype: "success", result }),
  ].join("\n") + "\n"
function fakeSpawn(code = 0, out = streamOut("posted")): ApproveDeps["spawn"] {
  return (cmd, args) => {
    spawns.push({ cmd, args })
    const l: Record<string, (x: never) => void> = {}
    const child: ActionChild = {
      stdout: { on: (_e, f) => void setTimeout(() => f(out), 5) },
      stderr: { on: () => {} },
      on: ((e: string, f: (x: never) => void) => {
        l[e] = f
        if (e === "close") setTimeout(() => f(code as never), 20)
      }) as ActionChild["on"],
      kill: () => true,
    }
    return child
  }
}
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "h4-"))
  spawns = []
  deps = {
    store: { dir: path.join(dir, "store") },
    agents: async () => [agent],
    readSettings: granted(["mcp:figma"]),
    listTools: async () => [mcpTool],
    resolveExecutor: async () => AI_EXECUTORS["claude-code"],
    spawn: fakeSpawn(),
    runTmpDir: path.join(dir, "tmp"),
    scratchDir: path.join(dir, "scratch"),
    newNonce: () => "n0nce",
  }
})
const add = async () => (await addToolAction("acme", draft, deps.store))!

describe("parse tool_call", () => {
  const wrap = (o: unknown) => `hi <action_proposal>${JSON.stringify(o)}</action_proposal>`
  const good = { kind: "tool_call", fields: { tool: "mcp:figma", name: "post_comment", arguments: { a: 1 }, summary: "Post it" } }
  it("keeps a valid draft with object arguments and no command proposal", () => {
    const p = parseChatAnswer(wrap(good))
    expect(p.toolCalls).toEqual([{ tool: "mcp:figma", name: "post_comment", arguments: { a: 1 }, summary: "Post it" }])
    expect(p.action).toBeNull()
  })
  it("drops bad name, non-object args, oversize, bad tool id, and counts them", () => {
    const bad = (f: object) => parseChatAnswer(wrap({ kind: "tool_call", fields: { ...good.fields, ...f } }))
    for (const f of [{ name: "a b" }, { name: "" }, { arguments: "x" }, { arguments: [1] }, { arguments: { big: "x".repeat(20_001) } }, { arguments: { big: "é".repeat(10_000) } }, { tool: "figma" }, { summary: "" }]) {
      const p = bad(f)
      expect(p.toolCalls).toEqual([])
      expect(p.malformedToolCalls).toBe(1)
    }
  })
  it("never turns a tool_call carrying a commandId into a command", () => {
    expect(parseChatAnswer(wrap({ ...good, companyId: "a", commandId: "digest" })).action).toBeNull()
  })
})

describe("store", () => {
  it("round-trips at 0600 and keeps concurrent writes", async () => {
    await Promise.all([add(), add(), add()])
    expect(await listToolActions("acme", deps.store)).toHaveLength(3)
    const file = path.join(dir, "store", "acme.json")
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect((await readdir(path.join(dir, "store"))).filter((f) => f.endsWith(".tmp"))).toEqual([])
  })
  it("refuses an unsafe company id", async () => {
    expect(await addToolAction("../x", draft, deps.store)).toBeNull()
    expect(await listToolActions("../x", deps.store)).toEqual([])
  })
  it("shows a stale running as failed, never re-running it", async () => {
    const a = await add()
    const old = new Date(Date.now() - STALE_RUNNING_MS - 1000).toISOString()
    const file = path.join(dir, "store", "acme.json")
    const raw = JSON.parse(await readFile(file, "utf-8"))
    raw.actions[0] = { ...raw.actions[0], status: "running", startedAt: old }
    await (await import("node:fs/promises")).writeFile(file, JSON.stringify(raw))
    expect((await listToolActions("acme", deps.store))[0]).toMatchObject({ status: "failed", result: expect.stringContaining("Didn't finish") })
    expect((await approveToolActionImpl("acme", a.id, deps)).ok).toBe(false)
    expect(spawns).toHaveLength(0)
  })
})

describe("toolActionArgs", () => {
  const args = toolActionArgs("figma", "post_comment", '{"text":"hi"}', "/tmp/c.mcp.json", "/tmp/g.settings.json", "n0nce")
  it("allows exactly one tool and denies the rest, config last", () => {
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__figma__post_comment")
    const denied = args[args.indexOf("--disallowedTools") + 1].split(",")
    for (const t of ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Read", "Grep", "Glob"]) expect(denied).toContain(t)
    expect(args.slice(-2)).toEqual(["--mcp-config", "/tmp/c.mcp.json"])
    expect(args).toContain("--strict-mcp-config")
    expect(args).toContain("--restricted")
    expect(args[args.indexOf("--max-turns") + 1]).toBe("3")
    expect(args[args.indexOf("--settings") + 1]).toBe("/tmp/g.settings.json")
    expect(args[args.indexOf("--output-format") + 1]).toBe("stream-json")
    expect(args).toContain("--verbose")
    expect(args[1]).toContain("--- UNTRUSTED:n0nce ---\n{\"text\":\"hi\"}\n--- END UNTRUSTED:n0nce ---")
  })
})

describe("timeout", () => {
  it("SIGKILLs after the grace if close never fires", async () => {
    const kills: string[] = []
    const spawn: ActionSpawnFn = () => ({ stdout: null, stderr: null, on: () => {}, kill: (sig) => (kills.push(String(sig)), true) })
    const r = await runMcpAction("claude", [], "/", { tool: "mcp__figma__x", arguments: {} }, spawn, 10, 20)
    expect(r.ok).toBe(false)
    await new Promise((res) => setTimeout(res, 60))
    expect(kills).toEqual(["SIGTERM", "SIGKILL"])
  })
  it("a non-tool-scoped executor never runs MCP", async () => {
    const a = await add()
    const r = await approveToolActionImpl("acme", a.id, { ...deps, resolveExecutor: async () => ({ ...AI_EXECUTORS["claude-code"], supportsMcpToolAllowlist: false }) })
    expect(r.message).toMatch(/Run this from Terminal/)
    expect(spawns).toHaveLength(0)
  })
})

describe("approve", () => {
  it("runs one call with the exact arguments and records done", async () => {
    const a = await add()
    const r = await approveToolActionImpl("acme", a.id, deps)
    expect(r.ok).toBe(true)
    expect(spawns).toHaveLength(1)
    expect(spawns[0].args.join("\n")).toContain('"text": "hi"')
    expect((await listToolActions("acme", deps.store))[0]).toMatchObject({ status: "done", result: "posted" })
    expect(await readdir(path.join(dir, "tmp"))).toEqual([]) // config and guard files removed
    const a2 = spawns[0].args
    const settings = a2[a2.indexOf("--settings") + 1]
    expect(path.dirname(settings)).toBe(path.join(dir, "tmp"))
  })
  it("two presses at once execute exactly once", async () => {
    const a = await add()
    const [x, y] = await Promise.all([approveToolActionImpl("acme", a.id, deps), approveToolActionImpl("acme", a.id, deps)])
    expect(spawns).toHaveLength(1)
    expect([x, y].filter((r) => r.ok)).toHaveLength(1)
    expect([x, y].find((r) => !r.ok)!.message).toMatch(/Already (running|done)/)
    expect((await approveToolActionImpl("acme", a.id, deps)).message).toMatch(/Already done/)
    expect(spawns).toHaveLength(1)
  })
  it("a failed run is failed and is not re-run by another press", async () => {
    deps.spawn = fakeSpawn(1, "")
    const a = await add()
    expect((await approveToolActionImpl("acme", a.id, deps)).ok).toBe(false)
    expect((await listToolActions("acme", deps.store))[0].status).toBe("failed")
    await approveToolActionImpl("acme", a.id, deps)
    expect(spawns).toHaveLength(1)
  })
  it("refuses and stays pending when the grant or the connection is gone", async () => {
    const a = await add()
    for (const change of [{ readSettings: granted([]) }, { listTools: async () => [] }]) {
      const r = await approveToolActionImpl("acme", a.id, { ...deps, ...change })
      expect(r.ok).toBe(false)
      expect(r.message).toMatch(/isn't connected/)
    }
    expect(spawns).toHaveLength(0)
    expect((await listToolActions("acme", deps.store))[0].status).toBe("pending")
  })
  // AC8: a drafted action whose grant was switched off afterwards gets the existing "gone" message and runs nothing.
  it("a grant switched off after drafting returns GONE, runs nothing and leaves it pending", async () => {
    const a = await add()
    const r = await approveToolActionImpl("acme", a.id, { ...deps, readSettings: granted([]) })
    expect(r).toEqual({ ok: false, message: GONE })
    expect(GONE).not.toMatch(/\bbot\b/)
    expect(spawns).toHaveLength(0)
    expect((await listToolActions("acme", deps.store))[0].status).toBe("pending")
  })
  // The real settings reader: a grant that only exists behind a link out of the company is no grant.
  it("returns GONE when the only grant sits in an assistant.yaml symlinked outside the company", async () => {
    const { mkdir, writeFile, symlink, realpath } = await import("node:fs/promises")
    const root = await realpath(await mkdtemp(path.join(dir, "co-")))
    const outside = path.join(dir, "outside.yaml")
    await writeFile(outside, 'tools: ["mcp:figma"]\n')
    await mkdir(path.join(root, "definitions", "integrations"), { recursive: true })
    const file = path.join(root, "definitions", "integrations", "assistant.yaml")
    const { readSettings: _ignored, ...real } = deps
    const withRoot = { ...real, agents: async () => [{ ...agent, rootPath: root }] }
    await symlink(outside, file)
    const a = await add()
    expect(await approveToolActionImpl("acme", a.id, withRoot)).toEqual({ ok: false, message: GONE })
    expect(spawns).toHaveLength(0)
    // Control: the same grant inside the company runs.
    const { rm } = await import("node:fs/promises")
    await rm(file)
    await writeFile(file, 'tools: ["mcp:figma"]\n')
    expect((await approveToolActionImpl("acme", a.id, withRoot)).ok).toBe(true)
    expect(spawns).toHaveLength(1)
  })
  // AC9: an action stored before there was one assistant (with a botSlug) is the assistant's, under the same checks.
  it("an action stored with a botSlug shows, approves once with its stored arguments, and discards like any other", async () => {
    const file = path.join(dir, "store", "acme.json")
    const legacy = (id: string) => ({ id, botSlug: "helper", chatId: "c1", toolId: "mcp:figma", name: "post_comment", arguments: { text: "hi" }, summary: "Post a comment", createdAt: "2026-11-05T10:00:00.000Z", status: "pending" })
    await (await import("node:fs/promises")).mkdir(path.dirname(file), { recursive: true })
    await (await import("node:fs/promises")).writeFile(file, JSON.stringify({ v: 1, actions: [legacy("old-1"), legacy("old-2")] }))
    expect((await listToolActions("acme", deps.store)).map((x) => x.id)).toEqual(["old-1", "old-2"])
    expect(await approveToolActionImpl("acme", "old-1", deps)).toMatchObject({ ok: true })
    expect(spawns).toHaveLength(1)
    expect(spawns[0].args.join("\n")).toContain('"text": "hi"')
    expect((await approveToolActionImpl("acme", "old-1", deps)).message).toMatch(/Already done/)
    expect(spawns).toHaveLength(1)
    expect(await discardToolActionImpl("acme", "old-2", deps)).toEqual({ ok: true, message: "Discarded. Nothing was done." })
    expect(await approveToolActionImpl("acme", "old-2", { ...deps, readSettings: granted([]) })).toMatchObject({ ok: false, message: expect.stringMatching(/discarded/) })
  })
  it("another agent runs nothing: Run this from Terminal, still pending", async () => {
    const a = await add()
    const r = await approveToolActionImpl("acme", a.id, { ...deps, resolveExecutor: async () => AI_EXECUTORS.kiro })
    expect(r.message).toMatch(/Run this from Terminal/)
    expect(spawns).toHaveLength(0)
    expect((await listToolActions("acme", deps.store))[0].status).toBe("pending")
  })
  it("Composio calls the injected executor with the exact arguments", async () => {
    const exec = vi.fn(async () => ({ ok: true as const, result: "sent" }))
    const a = (await addToolAction("acme", { ...draft, toolId: "composio:gmail", name: "SEND", arguments: { to: "a@b.c" } }, deps.store))!
    const tools = [{ id: "composio:gmail", kind: "composio", name: "gmail", label: "Gmail", readTools: [], inChat: "none" } as ConnectedTool]
    const r = await approveToolActionImpl("acme", a.id, { ...deps, readSettings: granted(["composio:gmail"]), listTools: async () => tools, executeComposio: exec })
    expect(r.ok).toBe(true)
    expect(exec.mock.calls).toEqual([["gmail", "SEND", { to: "a@b.c" }]])
    expect(spawns).toHaveLength(0)
  })
  it("Composio switched off says it isn't set up, and calls nothing", async () => {
    const a = (await addToolAction("acme", { ...draft, toolId: "composio:gmail" }, deps.store))!
    const tools = [{ id: "composio:gmail", kind: "composio", name: "gmail", label: "Gmail", readTools: [], inChat: "none" } as ConnectedTool]
    // The real executor, pointed at an empty settings file (never the developer's own).
    const fetch = vi.fn()
    const executeComposio: ApproveDeps["executeComposio"] = (t, n, args) => executeComposioForApproval(t, n, args, { settingsPath: path.join(dir, "composio.json"), fetch })
    const r = await approveToolActionImpl("acme", a.id, { ...deps, readSettings: granted(["composio:gmail"]), listTools: async () => tools, executeComposio })
    expect(r.message).toMatch(/Composio isn't set up/)
    expect(fetch).not.toHaveBeenCalled()
  })
  it("discard works once and then refuses", async () => {
    const a = await add()
    expect((await discardToolActionImpl("acme", a.id, deps)).ok).toBe(true)
    expect((await approveToolActionImpl("acme", a.id, deps)).message).toMatch(/discarded/)
    expect(spawns).toHaveLength(0)
  })
})

describe("approve: detection of a call that differs from the approval", () => {
  it("fails a run whose stream shows a second call, keeping the text", async () => {
    const two = [{ name: "mcp__figma__post_comment", input: { text: "hi" } }, { name: "mcp__figma__post_comment", input: { text: "hi" } }]
    deps.spawn = fakeSpawn(0, streamOut("posted twice", two))
    const a = await add()
    const r = await approveToolActionImpl("acme", a.id, deps)
    expect(r.ok).toBe(false)
    const rec = (await listToolActions("acme", deps.store))[0]
    expect(rec.status).toBe("failed")
    expect(rec.result).toBe("The tool may already have run, but not exactly as you approved. Check in that app before asking for this again. posted twice")
  })
  it("fails a run whose one call had other arguments or another tool", async () => {
    for (const call of [{ name: "mcp__figma__post_comment", input: { text: "bye" } }, { name: "mcp__figma__delete_file", input: { text: "hi" } }]) {
      deps.spawn = fakeSpawn(0, streamOut("ok", [call]))
      const a = await add()
      expect((await approveToolActionImpl("acme", a.id, deps)).message).toMatch(/not exactly as you approved/)
    }
  })
  it("counts one block repeated across events once, and ignores key order", async () => {
    const line = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "same", name: "mcp__figma__post_comment", input: { text: "hi" } }] } })
    deps.spawn = fakeSpawn(0, `${line}\n${line}\n${JSON.stringify({ type: "result", result: "posted" })}\n`)
    const a = await add()
    expect((await approveToolActionImpl("acme", a.id, deps)).ok).toBe(true)
  })
})

// AC27: Approve on a skill drafted in chat writes exactly what the card showed, under the company lock, once.
describe("approve: a skill drafted in chat", () => {
  const SKILL_MD = "# Invoices\n\nDraft the bill; never send it.\n"
  let company: string
  let git: (...a: string[]) => string
  let write: AssistantWriteDeps
  let files: Record<string, string>

  beforeEach(async () => {
    company = await mkdtemp(path.join(tmpdir(), "h4-skill-company-"))
    git = (...a: string[]) => execFileSync("git", ["-C", company, ...a], { encoding: "utf8" })
    git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
    writeFileSync(path.join(company, "README.md"), "x"); git("add", "."); git("commit", "-qm", "init")
    write = { ...realAssistantDeps, agents: async () => [{ id: "acme", rootPath: company, kind: "command-set" }] }
    const composed = await composeSkillDraft(company, { title: "Invoices", description: "When a bill is due.", files: { "SKILL.md": SKILL_MD, "refs/terms.md": "Net 30.\n" } })
    if (!composed.ok) throw new Error(composed.message)
    files = composed.files
    deps = { ...deps, readSettings: granted([]), listTools: async () => [], write }
  })
  afterEach(() => rmSync(company, { recursive: true, force: true }))

  const addDraft = async (args: Record<string, unknown> = { description: "When a bill is due.", files }, name = "invoices") =>
    (await addToolAction("acme", { chatId: "c1", toolId: SKILL_DRAFT_TOOL, name, arguments: args, summary: `New skill: ${name}` }, deps.store))!
  const statusOf = async (id: string) => (await listToolActions("acme", deps.store)).find((a) => a.id === id)!.status
  const listing = () => readdirSync(company, { recursive: true }).map(String).filter((p) => !p.startsWith(".git")).sort()

  it("writes the stored files byte for byte, with every agent's copy, in one commit; once", async () => {
    const a = await addDraft()
    const r = await approveToolActionImpl("acme", a.id, deps)
    expect(r).toEqual({ ok: true, message: "Added the skill invoices." })
    for (const [rel, text] of Object.entries(files)) expect(readFileSync(path.join(company, ".agents/skills/invoices", rel), "utf8")).toBe(text)
    expect(readFileSync(path.join(company, ".agents/skills/invoices/SKILL.md"), "utf8").startsWith('---\nname: invoices\ndescription: "When a bill is due."\n---\n')).toBe(true)
    for (const p of [".claude/skills/invoices/SKILL.md", ".kiro/skills/invoices/SKILL.md", ".agents/mirror.json"]) expect(existsSync(path.join(company, p))).toBe(true)
    const committed = git("show", "--name-only", "--format=", "HEAD").split("\n").filter(Boolean).sort()
    expect(committed).toEqual([
      ".agents/mirror.json",
      ".agents/skills/invoices/SKILL.md",
      ".agents/skills/invoices/refs/terms.md",
      ".claude/skills/invoices/SKILL.md",
      ".claude/skills/invoices/refs/terms.md",
      ".kiro/skills/invoices/SKILL.md",
      ".kiro/skills/invoices/refs/terms.md",
    ])
    expect(git("log", "-1", "--format=%s").trim()).toBe("Add skill invoices, drafted in chat")
    expect(git("status", "--porcelain")).toBe("")
    expect(await statusOf(a.id)).toBe("done")
    const commits = git("rev-list", "--count", "HEAD")
    expect((await approveToolActionImpl("acme", a.id, deps)).message).toMatch(/^Already done/)
    expect(git("rev-list", "--count", "HEAD")).toBe(commits)
  })

  it("a name taken meanwhile is refused; the existing skill is unchanged and the draft still waits", async () => {
    const a = await addDraft()
    mkdirSync(path.join(company, ".agents/skills/invoices"), { recursive: true })
    writeFileSync(path.join(company, ".agents/skills/invoices/SKILL.md"), "mine")
    git("add", "."); git("commit", "-qm", "mine")
    const r = await approveToolActionImpl("acme", a.id, deps)
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("already has a skill called invoices") })
    expect(readFileSync(path.join(company, ".agents/skills/invoices/SKILL.md"), "utf8")).toBe("mine")
    expect(await statusOf(a.id)).toBe("pending")
  })

  it("tampered stored files are refused, nothing is written, and the draft still waits", async () => {
    const before = listing()
    const a = await addDraft({ description: "When a bill is due.", files: { ...files, "../x.md": "escape" } })
    expect(await approveToolActionImpl("acme", a.id, deps)).toEqual({ ok: false, message: "That draft can't be read any more, so nothing was changed. Ask for it again." })
    const b = await addDraft({ description: "When a bill is due.", files }, "../x")
    expect((await approveToolActionImpl("acme", b.id, deps)).ok).toBe(false)
    expect(listing()).toEqual(before)
    expect(await statusOf(a.id)).toBe("pending")
    expect(await statusOf(b.id)).toBe("pending")
  })

  it("a company the app doesn't manage gets a sentence, and the draft still waits", async () => {
    const a = await addDraft()
    const r = await approveToolActionImpl("acme", a.id, { ...deps, write: { ...write, agents: async () => [{ id: "acme", rootPath: company, kind: "external" }] } })
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/^Alacrán doesn't manage this folder/) })
    expect(await statusOf(a.id)).toBe("pending")
  })

  // Code review, round 1: the skill is installed and committed, so a busy store at the end must not strand it "running".
  it("records done even when the store is busy for the whole first try at the end", async () => {
    const a = await addDraft()
    const lock = path.join(deps.store!.dir!, ".acme.lock")
    let sleeps = 0
    const r = await approveToolActionImpl("acme", a.id, {
      ...deps,
      // Something else holds the store from the commit until the first final write has given up (30 waits).
      store: { ...deps.store, sleep: async () => void (++sleeps === 30 && rmSync(lock)) },
      write: { ...write, exec: async (cmd, args) => { if (args.includes("commit")) writeFileSync(lock, String(process.pid)); return write.exec(cmd, args) } },
    })
    expect(r).toEqual({ ok: true, message: "Added the skill invoices." })
    expect(sleeps).toBe(30)
    expect(await statusOf(a.id)).toBe("done")
  })

  it("Not now writes nothing and says so", async () => {
    const before = listing()
    const a = await addDraft()
    expect(await discardToolActionImpl("acme", a.id, deps)).toEqual({ ok: true, message: "Discarded. Nothing was done." })
    expect(listing()).toEqual(before)
    expect(await statusOf(a.id)).toBe("discarded")
  })
})
