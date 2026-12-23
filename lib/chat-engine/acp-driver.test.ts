import { describe, it, expect, afterEach, vi } from "vitest"
import { EventEmitter } from "node:events"
import { readFileSync } from "node:fs"
import path from "node:path"
import { acpCatalog, acpMode, acpModels, createAcpDriver, _resetAcpCatalogCache, type AcpAgentId, type SignedInFn } from "./acp-driver"
import type { EngineEvent, Selection } from "./types"

/**
 * The ACP driver against the real traffic recorded on 2026-12-14 (agy 1.5.28, codex-acp 2.14.1) in throwaway
 * folders, replayed by a fake agent: it answers the handshake, and on session/prompt plays the recorded turn back.
 */
const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "fixtures", name), "utf-8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)

type Msg = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown }

class FakeAgent extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  sent: Msg[] = []
  signals: string[] = []
  sessionId: string
  /** session/new answers this first (then succeeds), as codex-acp does before authenticate. */
  authFirst = false
  turn: Record<string, unknown>[] = []
  /** session/new's `models`, when the test needs the agent to report some. */
  models: unknown = undefined
  stdin = { write: (s: string) => void this.receive(JSON.parse(s) as Msg), end: () => {}, on: () => {} }
  constructor(sessionId: string) {
    super()
    this.sessionId = sessionId
  }
  out(o: unknown) {
    this.stdout.emit("data", Buffer.from(`${JSON.stringify(o)}\n`))
  }
  kill(signal: NodeJS.Signals = "SIGTERM") {
    this.signals.push(signal)
    return true
  }
  receive(m: Msg) {
    this.sent.push(m)
    const reply = (result: unknown) => queueMicrotask(() => this.out({ jsonrpc: "2.0", id: m.id, result }))
    switch (m.method) {
      case "initialize":
        return reply({ protocolVersion: 1 })
      case "authenticate":
        this.authFirst = false
        return reply({})
      case "session/new":
        if (this.authFirst) return queueMicrotask(() => this.out({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Authentication required" } }))
        return reply({ sessionId: this.sessionId, ...(this.models ? { models: this.models } : {}) })
      case "session/set_mode":
      case "session/set_model":
        return reply({})
      case "session/prompt":
        // The recorded turn, with its final reply re-addressed to this prompt's id.
        return queueMicrotask(() => {
          for (const line of this.turn) this.out("result" in line || "error" in line ? { ...line, id: m.id } : line)
        })
    }
  }
}

const AGY_SESSION = "66378744-7cf3-4cdb-936f-4fa44df25e5e"
const CODEX_SESSION = "01a2723e-4533-7d12-b405-4ffc8a358558"
const sel = (agentId: AcpAgentId, level: Selection["level"] = "auto-edits", model = "", effort?: string): Selection => ({ agentId, model, level, ...(effort ? { effort } : {}) })
const flush = () => new Promise((r) => setTimeout(r, 0))

async function started(agent: AcpAgentId, o: { level?: Selection["level"]; model?: string; effort?: string; models?: unknown; turn?: string; authFirst?: boolean; signedIn?: SignedInFn; session?: string; unattended?: boolean } = {}) {
  const child = new FakeAgent(o.session ?? (agent === "codex" ? CODEX_SESSION : AGY_SESSION))
  child.authFirst = o.authFirst === true
  if (o.turn) child.turn = fixture(o.turn)
  if (o.models) child.models = o.models
  const spawned: { command: string; args: string[] }[] = []
  const driver = createAcpDriver(agent, { spawn: (command, args) => (spawned.push({ command, args }), child as never), now: () => "T", signedIn: o.signedIn ?? (async () => true) })
  const events: EngineEvent[] = []
  driver.onEvent((e) => events.push(e))
  await driver.start({ system: "RULES", selection: sel(agent, o.level, o.model, o.effort), cwd: "/co", keyPaths: [], ...(o.unattended ? { unattended: true } : {}) })
  return { child, driver, events, spawned }
}
const sentMethod = (c: FakeAgent, method: string) => c.sent.filter((m) => m.method === method)
const done = (events: EngineEvent[]) => events.filter((e): e is Extract<EngineEvent, { type: "done" }> => e.type === "done")

afterEach(() => {
  vi.useRealTimers()
  _resetAcpCatalogCache()
})

describe("acpMode", () => {
  it("Auto is each agent's own auto mode, Ask the mode that asks; unattended and read-only always ask", () => {
    expect(acpMode("google-antigravity", "auto-edits")).toBe("auto")
    expect(acpMode("google-antigravity", "ask")).toBe("default")
    expect(acpMode("codex", "auto-edits")).toBe("agent")
    // Full access is the same mode: the app says yes to what the agent asks, so a connected app can still be a card.
    expect(acpMode("codex", "full-access")).toBe("agent")
    expect(acpMode("google-antigravity", "full-access")).toBe("auto")
    expect(acpMode("codex", "ask")).toBe("read-only")
    expect(acpMode("codex", "auto-edits", { unattended: true })).toBe("read-only")
    expect(acpMode("google-antigravity", "auto-edits", { readOnly: true })).toBe("default")
  })
})

describe("createAcpDriver: Antigravity", () => {
  it("spawns `agy acp`, opens a session in the company folder and sets the level's mode and the model", async () => {
    const { child, spawned } = await started("google-antigravity", { model: "gemini-4-neon-low" })
    expect(spawned).toEqual([{ command: "agy", args: ["acp"] }])
    expect(sentMethod(child, "session/new")[0].params).toEqual({ cwd: "/co", mcpServers: [] })
    expect(sentMethod(child, "session/set_mode")[0].params).toEqual({ sessionId: AGY_SESSION, modeId: "auto" })
    expect(sentMethod(child, "session/set_model")[0].params).toEqual({ sessionId: AGY_SESSION, modelId: "gemini-4-neon-low" })
  })

  it("at Ask it sets the mode that asks, and sets no model when the chat chose none", async () => {
    const { child } = await started("google-antigravity", { level: "ask" })
    expect(sentMethod(child, "session/set_mode")[0].params).toMatchObject({ modeId: "default" })
    expect(sentMethod(child, "session/set_model")).toEqual([])
  })

  it("plays a real turn: steps from the tool calls, the permission it asked, the answer text and a finished turn", async () => {
    const { child, driver, events } = await started("google-antigravity", { turn: "agy-acp-turn.jsonl" })
    driver.send("List the files")
    await flush()
    // The app's prompt opens the first message, once.
    const prompt = sentMethod(child, "session/prompt")[0].params as { prompt: { text: string }[] }
    expect(prompt.prompt[0].text).toBe("RULES\n\n---\n\nList the files")
    const permissions = events.filter((e): e is Extract<EngineEvent, { type: "permission" }> => e.type === "permission")
    expect(permissions.map((p) => [p.request.kind, p.request.command ?? p.request.paths[0]])).toEqual([
      ["command", "ls -la"],
      ["edit", "/co/test.md"],
    ])
    expect(permissions[0].request.requestId).toBe("acp-1")
    const steps = events.filter((e): e is Extract<EngineEvent, { type: "step" }> => e.type === "step").map((e) => e.step)
    expect(steps.find((s) => s.title === "Ran ls -la" && s.status === "done")?.detail?.output).toContain("README.md")
    expect(steps.find((s) => s.title === "Edited test.md" && s.status === "done")?.detail?.diff).toEqual({ before: "", after: "hello" })
    const text = events.filter((e): e is Extract<EngineEvent, { type: "text" }> => e.type === "text").map((e) => e.delta).join("")
    expect(text).toBe("Files in this folder:\n- `.git/`\n- [README.md](file:///co/README.md)\n\nCreated [test.md](file:///co/test.md) containing `hello`.")
    expect(events.some((e) => e.type === "break")).toBe(false)
    expect(done(events)).toMatchObject([{ stop: "finished" }])

    driver.send("again")
    await flush()
    expect((sentMethod(child, "session/prompt")[1].params as { prompt: { text: string }[] }).prompt[0].text).toBe("again")
  })

  it("answers a permission with the agent's own allow or deny option", async () => {
    const { child, driver, events } = await started("google-antigravity", { turn: "agy-acp-turn.jsonl" })
    // Hold the replay at the first permission request.
    child.turn = child.turn.slice(0, child.turn.findIndex((l) => l.method === "session/request_permission") + 1)
    driver.send("List the files")
    await flush()
    const req = events.find((e): e is Extract<EngineEvent, { type: "permission" }> => e.type === "permission")!
    driver.answer(req.request.requestId, false)
    expect(child.sent.at(-1)).toEqual({ jsonrpc: "2.0", id: "1", result: { outcome: { outcome: "selected", optionId: "deny" } } })
    // A second answer to the same request writes nothing.
    driver.answer(req.request.requestId, true)
    expect(child.sent.filter((m) => m.id === "1")).toHaveLength(1)
  })
})

describe("createAcpDriver: Codex", () => {
  it("spawns `codex-acp` and, when it asks for sign-in, reuses the CLI's own sign-in", async () => {
    const { child, spawned } = await started("codex", { authFirst: true })
    expect(spawned).toEqual([{ command: "codex-acp", args: [] }])
    expect(sentMethod(child, "authenticate")[0].params).toEqual({ methodId: "chat-gpt" })
    expect(sentMethod(child, "session/new")).toHaveLength(2)
    expect(sentMethod(child, "session/set_mode")[0].params).toMatchObject({ modeId: "agent" })
  })

  it("never starts a sign-in when the CLI has none: the turn fails with a sentence", async () => {
    const { child, driver, events } = await started("codex", { authFirst: true, signedIn: async () => false })
    expect(sentMethod(child, "authenticate")).toEqual([])
    driver.send("hi")
    expect(done(events)).toMatchObject([{ stop: "failed", error: "Codex CLI isn't signed in. Sign in once in your Terminal, then try again." }])
  })

  it("plays a real turn: a command's streamed output is collected on its step", async () => {
    const { driver, events } = await started("codex", { turn: "codex-acp-turn.jsonl" })
    driver.send("List the files")
    await flush()
    const steps = events.filter((e): e is Extract<EngineEvent, { type: "step" }> => e.type === "step").map((e) => e.step)
    const ran = steps.filter((s) => s.kind === "command" && s.status === "done")
    expect(ran.map((s) => s.detail?.output)).toEqual(["/co\nREADME.md\n", "test.md\nREADME.md\n"])
    // Text, then a tool, then more text: the answer breaks into two cards.
    expect(events.filter((e) => e.type === "break")).toHaveLength(1)
    expect(done(events)).toMatchObject([{ stop: "finished" }])
  })

  it("in read-only mode passes the command it asked about, and denies with its reject option", async () => {
    const { child, driver, events } = await started("codex", { level: "ask", turn: "codex-acp-ask.jsonl" })
    child.turn = child.turn.slice(0, child.turn.findIndex((l) => l.method === "session/request_permission") + 1)
    driver.send("Create ask.md")
    await flush()
    const req = events.find((e): e is Extract<EngineEvent, { type: "permission" }> => e.type === "permission")!
    expect(req.request).toMatchObject({ kind: "command", command: "printf 'hi\\n' > ask.md" })
    driver.answer(req.request.requestId, false)
    expect(child.sent.at(-1)).toMatchObject({ result: { outcome: { outcome: "selected", optionId: "cancel" } } })
  })
})

describe("createAcpDriver: stop, failure and safety", () => {
  it("Stop sends session/cancel and cancels a waiting permission; a cancelled reply is a stopped turn", async () => {
    const { child, driver, events } = await started("google-antigravity", { turn: "agy-acp-turn.jsonl" })
    child.turn = child.turn.slice(0, child.turn.findIndex((l) => l.method === "session/request_permission") + 1)
    driver.send("List the files")
    await flush()
    driver.stop()
    expect(sentMethod(child, "session/cancel")[0].params).toEqual({ sessionId: AGY_SESSION })
    expect(child.sent.at(-1)).toMatchObject({ id: "1", result: { outcome: { outcome: "cancelled" } } })
    const prompt = sentMethod(child, "session/prompt")[0]
    child.out({ jsonrpc: "2.0", id: prompt.id, result: { stopReason: "cancelled" } })
    expect(done(events)).toMatchObject([{ stop: "stopped" }])
  })

  it("a missing agent: the next message fails at once, saying it isn't installed", async () => {
    const child = new FakeAgent(AGY_SESSION)
    child.receive = () => {}
    const driver = createAcpDriver("google-antigravity", { spawn: () => child as never, handshakeMs: 50 })
    const events: EngineEvent[] = []
    driver.onEvent((e) => events.push(e))
    const starting = driver.start({ system: "", selection: sel("google-antigravity"), cwd: "/co", keyPaths: [] })
    child.emit("error", Object.assign(new Error("spawn agy ENOENT"), { code: "ENOENT" }))
    await starting
    driver.send("hi")
    expect(done(events).at(-1)).toMatchObject({ stop: "failed", error: "Google Antigravity isn't installed." })
  })

  it("fails closed when the agent won't take the level's mode", async () => {
    const child = new FakeAgent(AGY_SESSION)
    const base = child.receive.bind(child)
    child.receive = (m) => (m.method === "session/set_mode" ? (child.sent.push(m), queueMicrotask(() => child.out({ jsonrpc: "2.0", id: m.id, error: { message: "no such mode" } }))) : base(m))
    const driver = createAcpDriver("google-antigravity", { spawn: () => child as never })
    const events: EngineEvent[] = []
    driver.onEvent((e) => events.push(e))
    await driver.start({ system: "", selection: sel("google-antigravity", "ask"), cwd: "/co", keyPaths: [] })
    driver.send("hi")
    expect(sentMethod(child, "session/prompt")).toEqual([])
    expect(done(events)[0]).toMatchObject({ stop: "failed" })
    expect(done(events)[0].error).toMatch(/wouldn't switch/)
  })

  it("a read of another person's messages marks the step as outside text", async () => {
    const { child, driver, events } = await started("google-antigravity")
    child.turn = [
      { jsonrpc: "2.0", method: "session/update", params: { sessionId: AGY_SESSION, update: { sessionUpdate: "tool_call", toolCallId: "r1", kind: "read", title: "Read", status: "in_progress", locations: [{ path: "/co/notes/company/messages/2026-12-13.md" }] } } },
      { jsonrpc: "2.0", method: "session/update", params: { sessionId: AGY_SESSION, update: { sessionUpdate: "tool_call_update", toolCallId: "r1", status: "completed" } } },
      { jsonrpc: "2.0", id: 0, result: { stopReason: "end_turn" } },
    ]
    driver.send("read it")
    await flush()
    const step = events.filter((e): e is Extract<EngineEvent, { type: "step" }> => e.type === "step").at(-1)!.step
    expect(step).toMatchObject({ kind: "read", status: "done", outside: true })
  })
})

describe("acpModels and acpCatalog", () => {
  it("reads session/new's models as picker rows, each with its effort in the name", () => {
    expect(acpModels({ models: { availableModels: [{ modelId: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" }, { modelId: "" }, { name: "no id" }] } })).toEqual([
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", efforts: [], suggested: true, supportsAuto: true },
    ])
    expect(acpModels(null)).toEqual([])
  })

  it("folds Codex's per-level models into one model with its levels, and the session start asks for the chosen variant", async () => {
    const models = { availableModels: ["low", "medium", "high"].map((e) => ({ modelId: `gpt-6-luna[${e}]`, name: `6 Luna (${e})` })) }
    expect(acpModels({ models })).toEqual([{ id: "gpt-6-luna", label: "6 Luna", efforts: ["low", "medium", "high"], suggested: true, supportsAuto: true }])
    const { child } = await started("codex", { model: "gpt-6-luna", effort: "medium", models })
    expect(sentMethod(child, "session/set_model")[0].params).toEqual({ sessionId: CODEX_SESSION, modelId: "gpt-6-luna[medium]" })
  })

  it("probes with initialize and session/new only (no prompt), and offers nothing when Codex isn't signed in", async () => {
    const child = new FakeAgent(CODEX_SESSION)
    const base = child.receive.bind(child)
    child.receive = (m) => (m.method === "session/new" ? (child.sent.push(m), queueMicrotask(() => child.out({ jsonrpc: "2.0", id: m.id, result: { sessionId: "s", models: { availableModels: [{ modelId: "gpt-6-luna[low]", name: "6 Luna (low)" }] } } }))) : base(m))
    const spawn = vi.fn(() => child as never)
    const catalog = await acpCatalog("codex", { spawn, signedIn: async () => true })
    expect(catalog).toMatchObject({ agentId: "codex", label: "Codex CLI", models: [{ id: "gpt-6-luna[low]" }] })
    expect(child.sent.map((m) => m.method)).toEqual(["initialize", "session/new"])
    _resetAcpCatalogCache()
    const none = vi.fn(() => child as never)
    expect(await acpCatalog("codex", { spawn: none, signedIn: async () => false })).toBeNull()
    expect(none).not.toHaveBeenCalled()
  })
})
