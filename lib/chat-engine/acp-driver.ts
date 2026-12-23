import { execFile, spawn as nodeSpawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { SHARED_FILE } from "@/lib/sharing/shared-file"
import { claudeCatalog, type AgentCatalog, type ModelOption } from "./catalog"
import { groupEfforts, variantId } from "./efforts"
import { capDetail, permissionVerb, STEP_DETAIL_MAX, stepFromAcpToolCall } from "./steps"
import type { Driver, DriverStart, EngineChild, EngineEvent, EngineSpawnFn, Level, Step } from "./types"

/**
 * Codex and Google Antigravity as live chat sessions, over the Agent Client Protocol (ACP): JSON-RPC 2.0, one message
 * per line on stdio. Antigravity serves it itself (`agy acp`); Codex through its ACP adapter (`codex-acp`, npm
 * `@agentclientprotocol/codex-acp`), which reads the same sign-in as the `codex` CLI.
 *
 * Every wire shape here was recorded from real runs on 2026-12-14 (agy 1.5.28, codex-acp 2.14.1 on codex-cli
 * 0.177.4) in throwaway folders: initialize, session/new, session/set_mode, session/set_model, session/prompt with
 * text, a command and a file write, and session/request_permission in each agent's asking mode. Unknown lines are
 * ignored, as in the Claude driver.
 *
 * Levels map onto each agent's own modes (owner, 2026-12-14: "chat must have the same privileges as the terminal"):
 * Ask is the mode that asks before edits and commands; Auto is the agent's own auto mode, which asks only about what
 * it judges unsafe, as in its Terminal. Whatever the agent does ask reaches the app's `decide()` through the session,
 * like a Claude Code permission request.
 */
export type AcpAgentId = "codex" | "google-antigravity"

type AcpConfig = {
  command: string
  args: string[]
  /** The mode for Ask (and every unattended or read-only run), and for Auto and Full access. */
  modes: { ask: string; auto: string }
  /**
   * Tried once when session/new answers "Authentication required", and only after `signedIn` confirms the CLI already
   * has a sign-in to reuse, so nothing here ever starts a new sign-in (which could open a browser from a background
   * check). codex-acp asks for it even when `codex` is signed in (measured).
   */
  auth?: { method: string; signedIn: { command: string; args: string[] } }
}

export const ACP_AGENTS: Record<AcpAgentId, AcpConfig> = {
  // Modes from session/new: default ("Ask before edits and commands"), accept-edits, auto ("Approve edits and safe
  // commands; ask before irreversible actions"), plan. Full access runs in auto too: `decide()` says yes to the
  // commands and files it still asks about, and a connected app stays a card.
  "google-antigravity": { command: "agy", args: ["acp"], modes: { ask: "default", auto: "auto" } },
  // Modes from session/new: read-only ("Requires approval to edit files and access the internet"), workspace-write,
  // agent ("Auto review: only ask for actions detected as potentially unsafe", Codex's own default), agent-full-access.
  codex: { command: "codex-acp", args: [], modes: { ask: "read-only", auto: "agent" }, auth: { method: "chat-gpt", signedIn: { command: "codex", args: ["login", "status"] } } },
}

export const isAcpAgent = (id: string): id is AcpAgentId => id in ACP_AGENTS

/** The agent's mode for a level. Unattended and read-only runs always take the mode that asks. */
export const acpMode = (agent: AcpAgentId, level: Level, o: { unattended?: boolean; readOnly?: boolean } = {}): string =>
  o.unattended || o.readOnly || level === "ask" ? ACP_AGENTS[agent].modes.ask : ACP_AGENTS[agent].modes.auto

/** Whether the CLI already holds a sign-in: its status command exits 0 (`codex login status`: 0 "Logged in using ChatGPT", 1 "Not logged in", measured). */
export type SignedInFn = (command: string, args: string[]) => Promise<boolean>
const defaultSignedIn: SignedInFn = (command, args) => new Promise((settle) => execFile(command, args, { timeout: 10_000 }, (err) => settle(!err)))

const OUTSIDE_MARKERS = [...OUTSIDE_TEXT_DIRS, SHARED_FILE]
const defaultSpawn: EngineSpawnFn = (command, args, options) => nodeSpawn(command, args, options) as unknown as EngineChild
const MAX_STDERR = 20_000
const HANDSHAKE_MS = 60_000

type Json = Record<string, unknown>
type Rpc = { jsonrpc?: string; id?: string | number; method?: string; params?: Json; result?: Json; error?: { code?: number; message?: string } }
type ToolCall = { toolCallId?: unknown; title?: unknown; kind?: unknown; status?: unknown; locations?: unknown; rawInput?: unknown; rawOutput?: unknown; content?: unknown; _meta?: unknown }
type PermissionOption = { optionId?: unknown; kind?: unknown }

const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown) => (typeof v === "string" ? v : "")
const locationsOf = (call: ToolCall): { path: string }[] =>
  Array.isArray(call.locations) ? call.locations.map(obj).filter((l) => typeof l.path === "string" && l.path).map((l) => ({ path: l.path as string })) : []
/** The paths a tool call names, for the policy: its locations, else the path fields its input carries. */
export function acpPaths(call: ToolCall): string[] {
  const input = obj(call.rawInput)
  const fromInput = [input.Path, input.path, input.file_path, input.AbsolutePath, input.TargetFile].filter((p): p is string => typeof p === "string" && p !== "")
  return [...new Set([...locationsOf(call).map((l) => l.path), ...fromInput])]
}
/** A command's full text: Antigravity's `CommandLine`, Codex's `command` (a string, or argv). */
export function acpCommand(call: ToolCall): string | undefined {
  const input = obj(call.rawInput)
  if (typeof input.CommandLine === "string") return input.CommandLine
  if (typeof input.command === "string") return input.command
  if (Array.isArray(input.command) && input.command.every((a) => typeof a === "string")) return (input.command as string[]).join(" ")
  return undefined
}
/** What a finished tool printed: Antigravity's `rawOutput.output`, Codex's terminal deltas, or text content. */
function outputOf(call: ToolCall): string {
  const raw = obj(call.rawOutput)
  if (typeof raw.output === "string") return raw.output
  const delta = obj(obj(call._meta).terminal_output_delta)
  if (typeof delta.data === "string") return delta.data
  if (!Array.isArray(call.content)) return ""
  return call.content
    .map(obj)
    .map((c) => (c.type === "content" ? str(obj(c.content).text) : ""))
    .filter(Boolean)
    .join("\n")
}
function diffOf(call: ToolCall): { before: string; after: string } | undefined {
  if (!Array.isArray(call.content)) return undefined
  const d = call.content.map(obj).find((c) => c.type === "diff")
  if (!d || typeof d.newText !== "string") return undefined
  const half = STEP_DETAIL_MAX / 2
  return { before: capDetail(str(d.oldText), half), after: capDetail(d.newText, half) }
}
const asStepCall = (call: ToolCall, fallbackTitle?: string) => ({
  toolCallId: str(call.toolCallId),
  title: str(call.title) || acpCommand(call) || fallbackTitle,
  kind: str(call.kind) || undefined,
  locations: locationsOf(call),
})

export function createAcpDriver(agent: AcpAgentId, deps: { spawn?: EngineSpawnFn; now?: () => string; stopGraceMs?: number; handshakeMs?: number; signedIn?: SignedInFn } = {}): Driver {
  const config = ACP_AGENTS[agent]
  const label = AI_EXECUTORS[agent].label
  const spawn = deps.spawn ?? defaultSpawn
  const now = deps.now ?? (() => new Date().toISOString())
  const stopGraceMs = deps.stopGraceMs ?? 5_000
  let listener: (e: EngineEvent) => void = () => {}
  let child: EngineChild | null = null
  let cwd = "."
  let sessionId: string | null = null
  let system = ""
  let firstSent = false
  let failure: string | null = null
  let buffer = ""
  let stderr = ""
  let closed = false
  let gone = false
  let inTurn = false
  let stopping = false
  let stopTimer: ReturnType<typeof setTimeout> | null = null
  let nextId = 0
  let usage: unknown[] = []
  let sawToolSinceText = false
  let textThisTurn = false
  let thinking = false
  const calls = new Map<number, (m: Rpc) => void>()
  const steps = new Map<string, { step: Step; output: string }>()
  const pending = new Map<string, { rpcId: string | number; options: PermissionOption[] }>()

  const emit = (e: EngineEvent) => {
    if (closed) return
    try {
      listener(e)
    } catch {
      // A listener that throws can't take the session down.
    }
  }
  const write = (o: unknown) => {
    try {
      child?.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...(o as Json) })}\n`)
    } catch {
      // The process is gone; its close says so.
    }
  }
  const request = (method: string, params: Json, onReply?: (m: Rpc) => void): number => {
    const id = ++nextId
    if (onReply) calls.set(id, onReply)
    write({ id, method, params })
    return id
  }
  const call = (method: string, params: Json, ms = HANDSHAKE_MS): Promise<Rpc> =>
    new Promise((settle) => {
      const timer = setTimeout(() => settle({ error: { message: `${label} didn't answer ${method}.` } }), ms)
      request(method, params, (m) => {
        clearTimeout(timer)
        settle(m)
      })
    })
  const finishTurn = (e: Extract<EngineEvent, { type: "done" }>) => {
    if (stopTimer) clearTimeout(stopTimer)
    stopTimer = null
    inTurn = false
    stopping = false
    pending.clear()
    emit(e)
  }
  const emitText = (raw: string) => {
    // U+E000 is the card sentinel downstream: the agent can never type one.
    const delta = raw.replace(//g, "")
    if (!delta) return
    thinking = false
    if (sawToolSinceText && textThisTurn) emit({ type: "break" })
    sawToolSinceText = false
    textThisTurn = true
    emit({ type: "text", delta })
  }
  const stepFor = (tc: ToolCall): Step | null => {
    const id = str(tc.toolCallId)
    if (!id) return null
    const known = steps.get(id)
    if (known) return known.step
    const step = stepFromAcpToolCall(asStepCall(tc), cwd, now())
    steps.set(id, { step, output: "" })
    sawToolSinceText = true
    thinking = false
    emit({ type: "step", step })
    return step
  }
  const updateStep = (tc: ToolCall) => {
    const id = str(tc.toolCallId)
    const known = id ? steps.get(id) : undefined
    if (!known) {
      stepFor(tc)
      return
    }
    const piece = outputOf(tc)
    // Codex streams a command's output as deltas; Antigravity sends it whole on completion.
    if (piece) known.output = typeof obj(obj(tc._meta).terminal_output_delta).data === "string" ? known.output + piece : piece
    const status = str(tc.status)
    const diff = diffOf(tc)
    const settled = status === "completed" ? "done" : status === "failed" ? "failed" : null
    const outside = known.step.kind === "read" || known.step.kind === "search" ? [...acpPaths(tc), known.output].some((s) => OUTSIDE_MARKERS.some((m) => s.includes(m))) : false
    known.step = {
      ...known.step,
      ...(settled ? { status: settled, endedAt: now() } : {}),
      ...(known.output || diff ? { detail: { ...known.step.detail, ...(known.output ? { output: capDetail(known.output) } : {}), ...(diff ? { diff } : {}) } } : {}),
      ...(outside ? { outside: true as const } : {}),
    }
    emit({ type: "step", step: known.step })
  }

  const onUpdate = (u: Json) => {
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
        emitText(str(obj(u.content).text))
        return
      case "agent_thought_chunk":
        if (!thinking) emit({ type: "thinking" })
        thinking = true
        return
      case "tool_call":
        stepFor(u as ToolCall)
        updateStep(u as ToolCall)
        return
      case "tool_call_update":
        updateStep(u as ToolCall)
        return
      case "usage_update":
        usage.push({ type: "acp.usage_update", used: u.used, size: u.size })
        return
    }
  }

  const onPermission = (m: Rpc) => {
    const params = obj(m.params)
    const tc = obj(params.toolCall) as ToolCall
    const options = Array.isArray(params.options) ? (params.options as PermissionOption[]) : []
    const step = stepFor(tc) ?? stepFromAcpToolCall(asStepCall(tc, "A step"), cwd, now())
    const diff = diffOf(tc)
    const known = steps.get(step.id)
    if (diff && known && !known.step.detail?.diff) {
      known.step = { ...known.step, detail: { ...known.step.detail, diff } }
      emit({ type: "step", step: known.step })
    }
    const requestId = `acp-${String(m.id)}`
    pending.set(requestId, { rpcId: m.id as string | number, options })
    const command = acpCommand(tc)
    emit({
      type: "permission",
      request: { requestId, stepId: step.id, kind: step.kind, toolName: str((tc as Json).name) || str(tc.kind) || "tool", verb: permissionVerb(step.kind), target: step.target ?? step.title, paths: acpPaths(tc), ...(command !== undefined ? { command } : {}) },
    })
  }

  const read = (raw: string) => {
    let m: Rpc
    try {
      m = JSON.parse(raw) as Rpc
    } catch {
      return
    }
    if (!m || typeof m !== "object") return
    if (m.method === "session/update") {
      if (str(obj(m.params).sessionId) === sessionId) onUpdate(obj(obj(m.params).update))
      return
    }
    if (m.method === "session/request_permission" && m.id !== undefined) {
      onPermission(m)
      return
    }
    if (m.method !== undefined && m.id !== undefined) {
      // Nothing else is offered by this host (no file system, no terminal); an answer keeps the agent from waiting.
      write({ id: m.id, error: { code: -32601, message: "Not supported by this host." } })
      return
    }
    if (typeof m.id === "number" && calls.has(m.id)) {
      const reply = calls.get(m.id)!
      calls.delete(m.id)
      reply(m)
    }
  }

  const onPromptReply = (m: Rpc) => {
    const result = obj(m.result)
    if (result.usage !== undefined) usage.push({ type: "acp.result.usage", usage: result.usage })
    if (m.error) {
      finishTurn({ type: "done", stop: stopping ? "stopped" : "failed", ...(stopping ? {} : { error: m.error.message || `${label} stopped with an error.` }), usage })
      return
    }
    const reason = str(result.stopReason)
    if (stopping || reason === "cancelled") return finishTurn({ type: "done", stop: "stopped", usage })
    if (reason === "refusal") return finishTurn({ type: "done", stop: "failed", error: `${label} declined to answer that.`, usage })
    finishTurn({ type: "done", stop: "finished", usage })
  }

  const onExit = (error?: NodeJS.ErrnoException, code?: number | null) => {
    if (gone) return
    gone = true
    for (const reply of calls.values()) reply({ error: { message: stderr.trim() || `${label} stopped.` } })
    calls.clear()
    if (closed || !inTurn) return
    const why = stderr.trim() || (error ? error.message : typeof code === "number" ? `Process exited with code ${code}` : "")
    finishTurn({ type: "done", stop: stopping ? "stopped" : "failed", ...(stopping ? {} : { error: why }), ...(error?.code ? { errorCode: error.code } : {}), usage, exited: true })
  }

  const fail = (why: string) => {
    // The first reason wins: a missing binary's "isn't installed" over the "stopped" its unanswered handshake then reads.
    failure = failure ?? why
    gone = true
    try {
      child?.kill("SIGTERM")
    } catch {
      // Already gone.
    }
  }

  return {
    onEvent(l) {
      listener = l
    },
    async start(input: DriverStart) {
      cwd = input.cwd
      system = input.system
      let spawnError: NodeJS.ErrnoException | null = null
      try {
        child = spawn(config.command, config.args, { cwd: input.cwd, stdio: ["pipe", "pipe", "pipe"] })
      } catch (err) {
        spawnError = err as NodeJS.ErrnoException
      }
      if (!child || spawnError) {
        inTurn = true
        onExit(spawnError ?? undefined)
        return
      }
      // Attached before anything can fire (v56): a missing binary is an 'error' and never a 'close'.
      child.on("error", (err) => {
        failure = failure ?? (err.code === "ENOENT" ? `${label} isn't installed.` : err.message)
        onExit(err)
      })
      child.stdin?.on?.("error", () => {})
      const decoder = new TextDecoder()
      child.stdout?.on("data", (chunk) => {
        buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) if (line.trim()) read(line.trim())
      })
      const errDecoder = new TextDecoder()
      child.stderr?.on("data", (chunk) => {
        if (stderr.length < MAX_STDERR) stderr += typeof chunk === "string" ? chunk : errDecoder.decode(chunk, { stream: true })
      })
      child.on("close", (code) => {
        if (buffer.trim()) read(buffer.trim())
        buffer = ""
        onExit(undefined, code)
      })

      const ms = deps.handshakeMs ?? HANDSHAKE_MS
      const init = await call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } }, ms)
      if (init.error) return fail(init.error.message || `${label} didn't start.`)
      let created = await call("session/new", { cwd: input.cwd, mcpServers: [] }, ms)
      if (created.error && config.auth && /auth/i.test(created.error.message ?? "")) {
        const notSignedIn = `${label} isn't signed in. Sign in once in your Terminal, then try again.`
        if (!(await (deps.signedIn ?? defaultSignedIn)(config.auth.signedIn.command, config.auth.signedIn.args))) return fail(notSignedIn)
        const auth = await call("authenticate", { methodId: config.auth.method }, ms)
        if (auth.error) return fail(notSignedIn)
        created = await call("session/new", { cwd: input.cwd, mcpServers: [] }, ms)
      }
      const id = str(obj(created.result).sessionId)
      if (created.error || !id) return fail(created.error?.message || `${label} didn't open a session.`)
      sessionId = id
      const mode = await call("session/set_mode", { sessionId: id, modeId: acpMode(agent, input.selection.level, input) }, ms)
      // Fail closed: a session that couldn't take the mode that asks would run in whatever mode it started in.
      if (mode.error) return fail(`${label} wouldn't switch to the chat's level (${mode.error.message ?? "no reason given"}).`)
      if (input.selection.model) {
        const modelId = variantId(reportedModels(created.result).map((m) => m.id), input.selection.model, input.selection.effort)
        const model = await call("session/set_model", { sessionId: id, modelId }, ms)
        if (model.error) return fail(`${label} couldn't use that model (${model.error.message ?? "no reason given"}). Pick another in the chat's menu.`)
      }
    },
    send(message) {
      if (gone || !sessionId) {
        // The process is gone or never opened a session: this turn fails at once, and says so.
        if (!closed) listener({ type: "done", stop: "failed", error: failure ?? (stderr.trim() || `${label} isn't running.`), usage: [], exited: true })
        return
      }
      inTurn = true
      stopping = false
      usage = []
      sawToolSinceText = false
      textThisTurn = false
      thinking = false
      // ACP takes no system prompt argument on every agent, so the app's prompt opens the first message.
      const body = firstSent || !system ? message : `${system}\n\n---\n\n${message}`
      firstSent = true
      request("session/prompt", { sessionId, prompt: [{ type: "text", text: body }] }, onPromptReply)
    },
    answer(requestId, allow) {
      const p = pending.get(requestId)
      if (!p) return
      pending.delete(requestId)
      const want = allow ? "allow_once" : "reject_once"
      const option = p.options.find((o) => o.kind === want)
      write({ id: p.rpcId, result: option && typeof option.optionId === "string" ? { outcome: { outcome: "selected", optionId: option.optionId } } : { outcome: { outcome: "cancelled" } } })
    },
    stop() {
      if (!inTurn || stopping || gone || !sessionId) return
      stopping = true
      write({ method: "session/cancel", params: { sessionId } })
      // A pending permission answered as cancelled, so the agent isn't left waiting on one.
      for (const p of pending.values()) write({ id: p.rpcId, result: { outcome: { outcome: "cancelled" } } })
      pending.clear()
      stopTimer = setTimeout(() => {
        if (!inTurn) return
        try {
          child?.kill("SIGKILL")
        } catch {
          // Already gone.
        }
      }, stopGraceMs)
    },
    close() {
      if (closed) return
      closed = true
      if (stopTimer) clearTimeout(stopTimer)
      try {
        child?.stdin?.end()
      } catch {
        // Already closed.
      }
      try {
        child?.kill("SIGTERM")
      } catch {
        // Already gone.
      }
    },
  }
}

/**
 * The picker's models for an ACP agent, from `session/new` in an empty temporary folder: initialize, open a session,
 * read its model list, close. No prompt is sent, so no model is called (measured). Cached an hour on success, never
 * on failure (v70), one probe at a time per agent.
 */
type Cache = { at: number; value: AgentCatalog } | null
const KEY = Symbol.for("alacran.acpCatalog")
type Slot = Record<string, { cache: Cache; inFlight: Promise<AgentCatalog | null> | null }>
const slots = (): Slot => {
  const g = globalThis as typeof globalThis & { [KEY]?: Slot }
  return (g[KEY] ??= {})
}
export const _resetAcpCatalogCache = () => {
  const s = slots()
  for (const k of Object.keys(s)) delete s[k]
}
export const ACP_CATALOG_TTL_MS = 60 * 60_000

/** Every chat agent's catalog that resolved (installed, and signed in where that can be checked), probed at once. */
export async function chatCatalogs(): Promise<AgentCatalog[]> {
  const all = await Promise.all([claudeCatalog(), acpCatalog("codex"), acpCatalog("google-antigravity")])
  return all.filter((c): c is AgentCatalog => c !== null)
}

/** session/new's `models` as reported: each id carries its effort (`gemini-4-neon-high`, `gpt-6-luna[high]`). */
function reportedModels(result: unknown): ModelOption[] {
  const list = obj(obj(result).models).availableModels
  if (!Array.isArray(list)) return []
  return list
    .map(obj)
    .filter((m) => typeof m.modelId === "string" && m.modelId)
    .map((m) => ({ id: m.modelId as string, label: str(m.name) || (m.modelId as string), efforts: [], suggested: true, supportsAuto: true }))
}

/** The picker's rows: each family folded into one model whose levels are its efforts, as Claude Code's are (efforts.ts). */
export const acpModels = (result: unknown): ModelOption[] => groupEfforts(reportedModels(result))

export async function acpCatalog(agent: AcpAgentId, deps: { spawn?: EngineSpawnFn; nowMs?: () => number; timeoutMs?: number; signedIn?: SignedInFn } = {}): Promise<AgentCatalog | null> {
  const nowMs = deps.nowMs ?? Date.now
  const slot = (slots()[agent] ??= { cache: null, inFlight: null })
  if (slot.cache && nowMs() - slot.cache.at < ACP_CATALOG_TTL_MS) return slot.cache.value
  if (slot.inFlight) return slot.inFlight
  slot.inFlight = (async () => {
    let dir: string | null = null
    try {
      dir = await mkdtemp(path.join(os.tmpdir(), "alacran-acp-catalog-"))
      const auth = ACP_AGENTS[agent].auth
      // Not signed in: not offered, and never a sign-in started from here.
      if (auth && !(await (deps.signedIn ?? defaultSignedIn)(auth.signedIn.command, auth.signedIn.args))) return null
      const models = await probeModels(agent, deps.spawn ?? defaultSpawn, dir, deps.timeoutMs ?? 20_000)
      if (!models || models.length === 0) return null
      const value: AgentCatalog = { agentId: agent, label: AI_EXECUTORS[agent].label, version: null, models }
      slot.cache = { at: nowMs(), value }
      return value
    } catch {
      return null
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
      slot.inFlight = null
    }
  })()
  return slot.inFlight
}

function probeModels(agent: AcpAgentId, spawn: EngineSpawnFn, cwd: string, timeoutMs: number): Promise<ModelOption[] | null> {
  const config = ACP_AGENTS[agent]
  return new Promise((settle) => {
    let child: EngineChild
    try {
      child = spawn(config.command, config.args, { cwd, stdio: ["pipe", "pipe", "pipe"] })
    } catch {
      settle(null)
      return
    }
    let done = false
    let buffer = ""
    let authed = false
    const finish = (value: ModelOption[] | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        child.kill("SIGTERM")
      } catch {
        // Already gone.
      }
      settle(value)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    const send = (o: Json) => {
      try {
        child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...o })}\n`)
      } catch {
        finish(null)
      }
    }
    child.on("error", () => finish(null))
    child.on("close", () => finish(null))
    child.stdin?.on?.("error", () => {})
    const decoder = new TextDecoder()
    child.stdout?.on("data", (chunk) => {
      buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        let m: Rpc
        try {
          m = JSON.parse(line) as Rpc
        } catch {
          continue
        }
        if (m.id === 1) send({ id: 2, method: "session/new", params: { cwd, mcpServers: [] } })
        else if (m.id === 2 && m.error && config.auth && !authed && /auth/i.test(m.error.message ?? "")) {
          // Reached only after acpCatalog confirmed the CLI's own sign-in, which this reuses.
          authed = true
          send({ id: 3, method: "authenticate", params: { methodId: config.auth.method } })
        } else if (m.id === 3) {
          if (m.error) finish(null)
          else send({ id: 2, method: "session/new", params: { cwd, mcpServers: [] } })
        } else if (m.id === 2) finish(m.error ? null : acpModels(m.result))
        else if (m.method !== undefined && m.id !== undefined) send({ id: m.id, error: { code: -32601, message: "Not supported by this host." } })
      }
    })
    // initialize, then session/new once it answers. No prompt is ever sent.
    send({ id: 1, method: "initialize", params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } } })
  })
}
