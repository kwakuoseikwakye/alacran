import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { rm } from "node:fs/promises"
import { claudeLines, CLAUDE_CHOICE, makeHarness, until, type Harness } from "@/lib/chat/test-chat-harness"
import { parseSseFrames, type ChatEvent } from "@/lib/chat/thread"
import { handleChatPost } from "@/lib/chat/route-impl"
import type { ChatRef } from "@/lib/chat/conversation"
import { _resetForTests, startChat } from "./sessions"
import { chatAgents, handleAgents, handleEvents, handleGate, handlePermission, handleStop, UNREADABLE } from "./routes-impl"
import type { AgentChoice } from "./selection"

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const OTHER = "dddddddd-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }
const TURN = "11111111-2222-4333-8444-555555555555"
const HOST = "127.0.0.1:4319"

let h: Harness
beforeEach(async () => {
  h = await makeHarness()
})
afterEach(async () => {
  _resetForTests()
  await rm(h.base, { recursive: true, force: true })
})

function req(path: string, init: { method?: string; body?: unknown; raw?: string; origin?: string; signal?: AbortSignal } = {}) {
  const method = init.method ?? "POST"
  return new Request(`http://${HOST}${path}`, {
    method,
    headers: { host: HOST, origin: init.origin ?? `http://${HOST}`, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: init.raw ?? JSON.stringify(init.body ?? {}) } : {}),
    signal: init.signal,
  })
}

/** Starts an answer and has the agent ask to run a command, which always becomes a permission card. */
async function askingForCommand(ref: ChatRef = REF) {
  const started = await startChat({ ...ref, turnId: TURN, text: "check the repo" }, h.deps())
  if (!started.ok) throw new Error(started.message)
  await until(() => h.spawns.length > 0 && h.spawns.at(-1)!.child.written.length > 0)
  const s = h.spawns.at(-1)!
  s.child.out(JSON.stringify({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Bash", tool_use_id: "t1", input: { command: "git status" } } }) + "\n")
  return { started, s }
}

/** Reads an event stream until `count` events have arrived, then cancels it. */
async function firstEvents(res: Response, count: number): Promise<ChatEvent[]> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let text = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (value) text += decoder.decode(value)
    const parsed = parseSseFrames(text).events as ChatEvent[]
    if (parsed.length >= count || done) {
      await reader.cancel().catch(() => {})
      return parsed
    }
  }
}

describe("the chat engine's routes", () => {
  it("every handler refuses a cross-origin request", async () => {
    const evil = "http://evil.example"
    const responses = await Promise.all([
      handleEvents(req(`/api/chat/acme/${CHAT}/events`, { method: "GET", origin: evil }), REF),
      handlePermission(req("/p", { origin: evil, body: { requestId: "r1", allow: true } }), REF),
      handleGate(req("/g", { origin: evil, body: { cardId: "c1", approve: true } }), REF, h.deps()),
      handleStop(req("/s", { origin: evil }), REF),
      handleAgents(req("/api/chat-agents", { origin: evil, body: { companyId: "acme", chatId: CHAT } }), { agents: async () => [{ id: "acme", rootPath: "/co" }], readClaudeDefaultLevel: async () => null, catalogs: async () => [CLAUDE_CHOICE], dataDir: h.chatDir }),
      handleChatPost(req(`/api/chat/acme/${CHAT}`, { origin: evil, body: { turnId: TURN, text: "hi" } }), "acme", CHAT, h.deps()),
    ])
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403, 403, 403])
    expect(h.spawns).toEqual([])
  })

  it("permission with a requestId from another chat is 404, and the card stays waiting", async () => {
    const { s } = await askingForCommand()
    await until(() => s.child.written.length === 1)
    const res = await handlePermission(req("/p", { body: { requestId: "r1", allow: true } }), { companyId: "acme", chatId: OTHER })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ ok: false, message: "That isn't waiting for an answer any more, so nothing changed." })
    // Nothing went to the agent: only the first message is on its stdin.
    expect(s.child.written).toHaveLength(1)
  })

  it("permission answered twice is 409, and only the first answer reaches the agent", async () => {
    const { s, started } = await askingForCommand()
    // The policy is async: retry until the card exists.
    let first: Response | null = null
    for (let i = 0; i < 200 && (!first || first.status === 404); i++) {
      first = await handlePermission(req("/p", { body: { requestId: "r1", allow: true } }), REF)
      if (first.status === 404) await new Promise((r) => setTimeout(r, 2))
    }
    expect(first!.status).toBe(200)
    expect(JSON.parse(s.child.written[1])).toMatchObject({ type: "control_response", response: { request_id: "r1", response: { behavior: "allow" } } })
    const second = await handlePermission(req("/p", { body: { requestId: "r1", allow: false } }), REF)
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ ok: false, message: "That was already answered, so nothing changed." })
    expect(s.child.written).toHaveLength(2)
    for (const line of claudeLines("Clean.")) s.child.out(line)
    s.child.close(0)
    await started.done
  })

  it("aborting the send request does not stop the answer", async () => {
    const leave = new AbortController()
    const res = await handleChatPost(req(`/api/chat/acme/${CHAT}`, { body: { turnId: TURN, text: "hi" }, signal: leave.signal }), "acme", CHAT, h.deps())
    expect(res.status).toBe(200)
    await until(() => h.spawns.length === 1 && h.spawns[0].child.written.length === 1)
    leave.abort()
    await res.body!.cancel().catch(() => {})
    await new Promise((r) => setTimeout(r, 20))
    const child = h.spawns[0].child
    // No interrupt was written and no signal sent: the agent is still answering.
    expect(child.written).toHaveLength(1)
    expect(child.signals).toEqual([])
    // A reattach sees the answer still live.
    const [snap] = await firstEvents(await handleEvents(req(`/api/chat/acme/${CHAT}/events`, { method: "GET" }), REF), 1)
    expect(snap).toMatchObject({ type: "snapshot", live: { turnId: TURN, agentId: "claude-code" } })
  })

  it("events sends a snapshot first: null with nothing running, the live answer while one is", async () => {
    const [idle] = await firstEvents(await handleEvents(req(`/api/chat/acme/${CHAT}/events`, { method: "GET" }), REF), 1)
    expect(idle).toEqual({ type: "snapshot", live: null })
    const started = await startChat({ ...REF, turnId: TURN, text: "hi" }, h.deps())
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1 && h.spawns[0].child.written.length === 1)
    h.spawns[0].child.out(claudeLines("Half an answer", 1).slice(0, 3).join(""))
    await new Promise((r) => setTimeout(r, 10))
    const [live] = await firstEvents(await handleEvents(req(`/api/chat/acme/${CHAT}/events`, { method: "GET" }), REF), 1)
    expect(live).toMatchObject({ type: "snapshot", live: { turnId: TURN, text: "Half an answer", model: "opus" } })
    h.spawns[0].child.close(0)
    await started.done
  })

  it("stop ends the live answer through the agent's interrupt", async () => {
    const started = await startChat({ ...REF, turnId: TURN, text: "hi" }, h.deps())
    if (!started.ok) throw new Error(started.message)
    await until(() => h.spawns.length === 1 && h.spawns[0].child.written.length === 1)
    expect((await handleStop(req("/s"), REF)).status).toBe(200)
    expect(JSON.parse(h.spawns[0].child.written[1])).toMatchObject({ type: "control_request", request: { subtype: "interrupt" } })
    h.spawns[0].child.close(null)
    expect(await started.done).toMatchObject({ status: "stopped" })
  })

  it("agents lists only admitted agents and their verified levels", async () => {
    const stranger: AgentChoice = { ...CLAUDE_CHOICE, agentId: "kimi", label: "Kimi Code", levels: ["ask", "full-access"] }
    const loose: AgentChoice = { ...CLAUDE_CHOICE, levels: ["ask", "approve-for-me", "full-access"] }
    const agents = await chatAgents({ catalogs: async () => [loose, stranger] })
    expect(agents.map((a) => [a.agentId, a.levels])).toEqual([["claude-code", ["ask", "auto-edits", "full-access"]]])

    const res = await handleAgents(req("/api/chat-agents", { body: { companyId: "acme", chatId: CHAT } }), { agents: async () => [{ id: "acme", rootPath: "/co" }], readClaudeDefaultLevel: async () => null, catalogs: async () => [loose, stranger], dataDir: h.chatDir })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.agents.map((a: AgentChoice) => a.agentId)).toEqual(["claude-code"])
    expect(body.agents[0].levels).toEqual(["ask", "auto-edits", "full-access"])
    expect(body.selection).toMatchObject({ agentId: "claude-code", level: "full-access" })
    expect(body.source).toBe("fallback")
    // No company default saved: the default row still names one, the first suggested model.
    expect(body.companyDefault).toEqual(body.selection)
  })

  it("agents for a new chat, with no id yet, gives the company's default", async () => {
    const res = await handleAgents(req("/api/chat-agents", { body: { companyId: "acme" } }), { agents: async () => [{ id: "acme", rootPath: "/co" }], readClaudeDefaultLevel: async () => null, catalogs: async () => [CLAUDE_CHOICE], dataDir: h.chatDir })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, selection: { agentId: "claude-code", model: "opus", effort: "high", level: "full-access" }, source: "fallback" })
  })

  it("a new chat's picker follows Claude Code's default mode too", async () => {
    const res = await handleAgents(req("/api/chat-agents", { body: { companyId: "acme" } }), {
      agents: async () => [{ id: "acme", rootPath: "/co" }],
      readClaudeDefaultLevel: async () => "ask",
      catalogs: async () => [CLAUDE_CHOICE],
      dataDir: h.chatDir,
    })
    expect(await res.json()).toMatchObject({ selection: { level: "ask" }, companyDefault: { level: "ask" }, source: "fallback" })
  })

  it(`a malformed body is 400 with "${UNREADABLE}"`, async () => {
    const cases = await Promise.all([
      handlePermission(req("/p", { raw: "{not json" }), REF),
      handlePermission(req("/p", { body: { requestId: "r1", allow: "yes" } }), REF),
      handleGate(req("/g", { body: { cardId: 7, approve: true } }), REF, h.deps()),
      handleStop(req("/s", { raw: "[]" }), REF),
      handleAgents(req("/api/chat-agents", { body: { companyId: "acme", chatId: "../../x" } }), { agents: async () => [{ id: "acme", rootPath: "/co" }], readClaudeDefaultLevel: async () => null, catalogs: async () => [CLAUDE_CHOICE], dataDir: h.chatDir }),
    ])
    for (const r of cases) {
      expect(r.status).toBe(400)
      expect(await r.json()).toEqual({ ok: false, message: UNREADABLE })
    }
  })

  it("a chat id that isn't a chat is 400 before anything is touched", async () => {
    const bad = { companyId: "acme", chatId: "../../etc" }
    expect((await handleEvents(req("/e", { method: "GET" }), bad)).status).toBe(400)
    expect((await handleStop(req("/s"), bad)).status).toBe(400)
    expect((await handlePermission(req("/p", { body: { requestId: "r1", allow: true } }), bad)).status).toBe(400)
  })
})
