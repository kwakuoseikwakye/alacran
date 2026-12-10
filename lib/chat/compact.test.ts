import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { readFile, readdir, rm } from "node:fs/promises"
import path from "node:path"
import { ADMITTED_CHAT_AGENTS, type AiExecutorId } from "@/lib/ai-executors"
import type { ConnectedTool } from "@/lib/tools/connected"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { IDLE_LIMIT_MS, startChatAnswer, type ChatDeps } from "./answer"
import { handleChatPost } from "./route-impl"
import { appendTurn, chatFile, chatLockFile, READ_ALL, readRecentTurns, type ChatRef } from "./conversation"
import { buildThread, COMPACT_MESSAGE, failureActions, summaryOf, type AssistantTurn, type ChatEvent, type ChatTurn } from "./thread"
import { claudeLines, FakeChild, makeHarness, promptOf, until, type Harness } from "./test-chat-harness"

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }
const id = (n: number) => `11111111-2222-4333-8444-${String(n).padStart(12, "0")}`
const COMPACT_TURN = id(90)

let h: Harness
beforeEach(async () => {
  h = await makeHarness()
})
afterEach(async () => {
  await rm(h.base, { recursive: true, force: true })
})

const convo = () => ({ dataDir: h.chatDir })
const file = () => chatFile(REF, convo())
async function seed(extra: Partial<AssistantTurn> = {}) {
  const turns: ChatTurn[] = [
    { v: 1, id: id(1), role: "user", text: "EARLY-MARKER: we sell cakes", at: "2026-12-10T08:00:00Z" },
    { v: 1, id: id(2), role: "assistant", replyTo: id(1), status: "finished", text: "EARLY-MARKER noted.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T08:00:05Z", ...extra },
  ]
  for (const t of turns) await appendTurn(REF, t, convo())
}

/** Ask for a summary; returns the started run and the events it emitted. */
async function compact(d: ChatDeps = h.deps(), turnId = COMPACT_TURN) {
  const events: ChatEvent[] = []
  const started = await startChatAnswer({ companyId: "acme", chatId: CHAT, turnId, text: COMPACT_MESSAGE, request: "compact" }, d, (e) => void events.push(e))
  return { started, events, end: () => events.find((e): e is Extract<ChatEvent, { type: "end" }> => e.type === "end")?.answer }
}

async function finishWith(d: ChatDeps, text: string) {
  const before = h.spawns.length
  const run = await compact(d)
  if (!run.started.ok) throw new Error(run.started.message)
  await until(() => h.spawns.length > before)
  const s = h.spawns[h.spawns.length - 1]
  for (const line of claudeLines(text)) s.child.out(line)
  s.child.close(0)
  await run.started.done
  return { ...run, spawned: s }
}

describe("AC9: Summarize earlier messages", () => {
  it("a finished summary is recorded as the request and its answer; the next prompt holds the summary and only what came after", async () => {
    await seed()
    const { end } = await finishWith(h.deps(), "We sell wedding cakes in Accra.")
    expect(end()).toMatchObject({ status: "finished", text: "We sell wedding cakes in Accra.", cards: [], sources: [] })
    const turns = await readRecentTurns(REF, READ_ALL, convo())
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant", "user", "assistant"])
    expect(turns[2]).toMatchObject({ id: COMPACT_TURN, request: "compact", text: COMPACT_MESSAGE })
    // The messages stay: the earlier exchange is still there, and the summary is a note at its place.
    const thread = buildThread(turns)
    expect(thread[0].user.text).toContain("EARLY-MARKER")
    expect(summaryOf(thread[1])?.text).toBe("We sell wedding cakes in Accra.")

    // The next message: the summary, fenced, and none of the earlier turns.
    const started = await startChatAnswer({ companyId: "acme", chatId: CHAT, turnId: id(3), text: "LATE-MARKER what next?" }, h.deps())
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 2)
    const prompt = promptOf(h.spawns[1])
    const open = prompt.indexOf("--- UNTRUSTED:0123456789abcdef ---", prompt.indexOf("The conversation so far"))
    expect(open).toBeGreaterThan(0)
    expect(prompt.indexOf("We sell wedding cakes in Accra.")).toBeGreaterThan(open)
    expect(prompt.indexOf("--- END UNTRUSTED:0123456789abcdef ---", open)).toBeGreaterThan(prompt.indexOf("We sell wedding cakes in Accra."))
    expect(prompt).not.toContain("EARLY-MARKER")
    h.spawns[1].child.close(0)
    await started.done
  })

  it("with nothing new since the last summary it is refused before anything runs", async () => {
    await seed()
    await finishWith(h.deps(), "Summary one.")
    const again = await compact(h.deps(), id(91))
    expect(again.started).toMatchObject({ ok: false, status: 400, message: "There's nothing new to summarize yet, so nothing changed." })
    expect(h.spawns).toHaveLength(1)
  })
})

describe("AC10: Summarize's safety", () => {
  const figma: ConnectedTool = { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", url: "https://mcp.figma.com/mcp", readTools: ["get_metadata"], inChat: "reads" }

  it("runs in the chat's read-only scope with no tools, even when the assistant has tools granted and connected", async () => {
    await seed()
    const d = h.deps({ readSettings: async () => ({ tools: ["mcp:figma"], routines: [] }), listTools: async () => [figma] })
    const { spawned } = await finishWith(d, "Summary.")
    expect(spawned.command).toBe("claude")
    expect(spawned.args).not.toContain("--mcp-config")
    expect(spawned.args.join(" ")).not.toContain("mcp__")
    expect(spawned.args).toContain("--restricted")
    expect(spawned.args[spawned.args.indexOf("--disallowedTools") + 1]).toContain("Bash,Edit,Write")
    expect(await readdir(path.join(h.base, "data", "run-tmp")).catch(() => [])).toEqual([])
  })

  it("is refused while an answer holds the chat's lock, and holds it while it runs", async () => {
    await seed()
    const lock = chatLockFile(REF, convo())
    expect(await acquireLock(lock)).toBe(true)
    expect((await compact()).started).toMatchObject({ ok: false, status: 409 })
    await releaseLock(lock)

    const run = await compact()
    if (!run.started.ok) throw new Error(run.started.message)
    await until(() => h.spawns.length === 1)
    const message = await handleChatPost(
      new Request(`http://127.0.0.1:4319/api/chat/acme/${CHAT}`, {
        method: "POST",
        headers: { host: "127.0.0.1:4319", origin: "http://127.0.0.1:4319", "content-type": "application/json" },
        body: JSON.stringify({ turnId: id(5), text: "hello" }),
      }),
      "acme",
      CHAT,
      h.deps()
    )
    expect(message.status).toBe(409)
    h.spawns[0].child.close(0)
    await run.started.done
  })

  it("carries the taint of a summarized turn, so a later skill draft treats the chat as tainted", async () => {
    await seed({ tainted: true })
    const { end } = await finishWith(h.deps(), "Summary.")
    expect(end()?.tainted).toBe(true)
    const saved = (await readRecentTurns(REF, READ_ALL, convo())).pop() as AssistantTurn
    expect(saved.tainted).toBe(true)
  })

  it("an untainted span gives an untainted summary", async () => {
    await seed()
    expect((await finishWith(h.deps(), "Summary.")).end()?.tainted).toBeUndefined()
  })

  it("fact, action and skill blocks in the summary never become cards", async () => {
    await seed()
    const out =
      'The summary.\n<fact_proposal>\n{"field":"company_summary.domain","value":"Cakes","reason":"said"}\n</fact_proposal>\n<action_proposal>\n{"kind":"tool_call","fields":{"tool":"mcp:figma","name":"x","arguments":{},"summary":"do it"}}\n</action_proposal>'
    const { end } = await finishWith(h.deps(), out)
    expect(end()).toMatchObject({ text: "The summary.", cards: [] })
    expect(await readdir(path.join(h.base, "data", "memory-proposals")).catch(() => [])).toEqual([])
    expect(await readdir(path.join(h.base, "data", "tool-actions")).catch(() => [])).toEqual([])
  })

  it.each([
    ["out of usage", (c: FakeChild) => (c.out(JSON.stringify({ type: "result", is_error: true, result: `Claude AI usage limit reached|${Math.floor(Date.parse("2026-12-10T15:00:00Z") / 1000)}` }) + "\n"), c.close(1)), "out-of-usage"],
    ["signed out", (c: FakeChild) => (c.err("Invalid API key · Please run /login"), c.close(1)), "signed-out"],
    ["not installed", (c: FakeChild) => c.emit("error", Object.assign(new Error("spawn claude ENOENT"), { code: "ENOENT" })), "not-installed"],
    ["other", (c: FakeChild) => (c.err("Error: unexpected token"), c.close(2)), "other"],
  ] as const)("%s: the chat is byte-identical and the failure shows with its one fixing button", async (_name, act, kind) => {
    await seed()
    const bytes = await readFile(file())
    const run = await compact()
    if (!run.started.ok) throw new Error(run.started.message)
    await until(() => h.spawns.length === 1)
    act(h.spawns[0].child)
    await run.started.done
    const end = run.end()!
    expect(end.status).toBe("failed")
    expect(end.failure?.kind).toBe(kind)
    expect(end.failure?.resetAt).toBeUndefined()
    if (kind === "out-of-usage") expect(failureActions(end.failure!)).toEqual(["try-again", "switch-ai"])
    if (kind === "not-installed") expect(end.failure?.installId).toBe("claude-code")
    expect(await readFile(file())).toEqual(bytes)
  })

  it("timed out: unchanged too", async () => {
    await seed()
    const bytes = await readFile(file())
    const idle: Array<() => void> = []
    const d = h.deps({ startTimer: (ms, fire) => (ms === IDLE_LIMIT_MS && idle.push(fire), () => {}) })
    const run = await compact(d)
    if (!run.started.ok) throw new Error(run.started.message)
    await until(() => h.spawns.length === 1)
    idle[idle.length - 1]()
    h.spawns[0].child.close(null)
    await run.started.done
    expect(run.end()?.failure?.kind).toBe("timed-out")
    expect(await readFile(file())).toEqual(bytes)
  })

  it("Stop: shown as stopped, never saved", async () => {
    await seed()
    const bytes = await readFile(file())
    const stop = new AbortController()
    const events: ChatEvent[] = []
    const started = await startChatAnswer({ companyId: "acme", chatId: CHAT, turnId: COMPACT_TURN, text: COMPACT_MESSAGE, request: "compact" }, h.deps(), (e) => void events.push(e), stop.signal)
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1)
    stop.abort()
    h.spawns[0].child.close(null)
    await started.done
    expect(events.find((e) => e.type === "end")).toMatchObject({ answer: { status: "stopped" } })
    expect(await readFile(file())).toEqual(bytes)
  })
})

describe("AC11: Summarize runs only where canChat is true", () => {
  it.each(["kimi", "google-antigravity"] as const)("%s: no process, the chat's can't-answer refusal, nothing changed", async (agent) => {
    await seed()
    const bytes = await readFile(file())
    h.executor.id = agent
    const run = await compact()
    if (!run.started.ok) throw new Error(run.started.message)
    await run.started.done
    expect(h.spawns).toEqual([])
    expect(run.end()?.failure?.kind).toBe("unsupported")
    expect(run.end()?.failure?.message).toMatch(/can't answer in the chat/)
    expect(await readFile(file())).toEqual(bytes)
  })

  it("the decision is canChat's: taking Kiro out of the chat set makes Kiro refuse too", async () => {
    await seed()
    h.executor.id = "kiro"
    const admitted = ADMITTED_CHAT_AGENTS as Set<AiExecutorId>
    admitted.delete("kiro")
    try {
      const run = await compact()
      if (!run.started.ok) throw new Error(run.started.message)
      await run.started.done
      expect(h.spawns).toEqual([])
      expect(run.end()?.failure?.kind).toBe("unsupported")
    } finally {
      admitted.add("kiro")
    }
    // Admitted again: Kiro runs it.
    const { spawned } = await (async () => {
      const run = await compact()
      if (!run.started.ok) throw new Error(run.started.message)
      await until(() => h.spawns.length === 1)
      h.spawns[0].child.out("Summary from Kiro.")
      h.spawns[0].child.close(0)
      await run.started.done
      return { spawned: h.spawns[0] }
    })()
    expect(spawned.command).toBe("kiro-cli")
  })
})
