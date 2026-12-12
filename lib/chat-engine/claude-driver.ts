import { spawn as nodeSpawn } from "node:child_process"
import { absRule, CHAT_READ_DENIES } from "@/lib/ai-executors"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { SHARED_FILE } from "@/lib/sharing/shared-file"
import { capDetail, pathsFromClaudeInput, permissionVerb, STEP_DETAIL_MAX, stepFromClaudeToolUse } from "./steps"
import type { Driver, DriverStart, EngineChild, EngineEvent, EngineSpawnFn, Selection, Step } from "./types"

/**
 * Claude Code as a live chat session: `claude -p` reading and writing
 * stream-json, kept alive between messages, with the app as the only host
 * that answers its permission prompts (`--permission-prompt-tool stdio`).
 *
 * The wire shapes follow the Agent SDK's control protocol. `initialize`'s
 * reply was measured on 2.1.341; the permission and tool lines have not been
 * recorded from a real run yet (owner check 1), so every line is read
 * defensively and anything unknown is ignored.
 */
export const CLAUDE_TOOLS = "Read,Edit,Write,Glob,Grep,Bash"

/**
 * Every command and every change to the company memory asks, even where Claude's own auto mode would decide. Auto
 * memory is off: it writes outside the company folder (`~/.claude/projects/<folder>/memory/`), into the store the
 * terminal sessions in the same folder read.
 */
const ENGINE_ASK = { permissions: { ask: ["Bash", "Edit(./definitions/**)", "Write(./definitions/**)"] } }
/** Questions and plan mode need a person at a terminal's prompt; the chat has no such prompt, in either shape. */
export const CHAT_DISALLOWED = ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"]
/**
 * Claude's own refusals, held whatever the level: no write to the key folder, no read of a `.env`, and no read of
 * other companies' shared knowledge (it is in the seed already, fenced).
 */
const ENGINE_DENIES = ["Read(./secrets/**)", "Edit(./secrets/**)", "Write(./secrets/**)", "Read(./.env*)", "Read(./**/.env*)", `Read(./${SHARED_FILE})`]
// Attended, the person's own auto-memory setting stands (the terminal reads the same store); unattended it is off.
export const claudeEngineSettings = (o: { unattended: boolean }): string => JSON.stringify(o.unattended ? { autoMemoryEnabled: false, ...ENGINE_ASK } : ENGINE_ASK)

export function claudeEngineArgs(o: { system: string; selection: Selection; supportsEffort: boolean; keyPaths: string[]; mcp?: { configPath: string; tools: string[] }; noTools?: boolean; unattended?: boolean }): string[] {
  const unattended = o.unattended === true
  const denies = [...CHAT_DISALLOWED, ...ENGINE_DENIES, ...CHAT_READ_DENIES, ...o.keyPaths.map((p) => absRule(p.endsWith("/") ? `${p}**` : `${p}*`))]
  // Fail closed: a config file with no tool names, or tool names with no file, loads nothing.
  const mcp = o.mcp && o.mcp.configPath && o.mcp.tools.length > 0 ? o.mcp : null
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--permission-prompts",
    "host",
    "--permission-prompt-tool",
    "stdio",
    // "manual" is 2.1.341's name for the mode that asks (its --help lists no "default"); "auto" only where the level is Approve for me.
    "--permission-mode",
    o.selection.level === "approve-for-me" ? "auto" : "manual",
    // Two shapes (spec 4.1, 4.4). Attended, someone is watching: load the person's whole Claude Code setup (settings,
    // MCP servers, default tools) and let the host answer every prompt. Unattended (routines, Send later) nobody can
    // approve, so today's lockdown: no setting sources, only the app's MCP config, only these six tools.
    ...(unattended ? ["--setting-sources", "", "--strict-mcp-config"] : []),
    "--no-session-persistence",
    // A tool-less summary run passes an empty list in both shapes.
    ...(unattended || o.noTools ? ["--tools", o.noTools ? "" : CLAUDE_TOOLS] : []),
    ...(o.selection.model ? ["--model", o.selection.model] : []),
    ...(o.supportsEffort && o.selection.effort ? ["--effort", o.selection.effort] : []),
    "--append-system-prompt",
    o.system,
    "--settings",
    claudeEngineSettings({ unattended }),
    "--disallowedTools",
    denies.join(","),
    ...(mcp ? ["--mcp-config", mcp.configPath, "--allowedTools", mcp.tools.join(",")] : []),
  ]
}

const OUTSIDE_MARKERS = [...OUTSIDE_TEXT_DIRS, SHARED_FILE]

const defaultSpawn: EngineSpawnFn = (command, args, options) => nodeSpawn(command, args, options) as unknown as EngineChild
const MAX_STDERR = 20_000

type Block = { type?: string; id?: unknown; name?: unknown; input?: unknown; text?: unknown; tool_use_id?: unknown; is_error?: unknown; content?: unknown }
type Line = {
  type?: string
  subtype?: string
  event?: { type?: string; content_block?: Block; delta?: { type?: string; text?: unknown } }
  message?: { content?: unknown }
  request_id?: unknown
  request?: { subtype?: string; tool_name?: unknown; input?: unknown; tool_use_id?: unknown }
  is_error?: unknown
  result?: unknown
  usage?: unknown
  parent_tool_use_id?: unknown
}

const asInput = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const resultText = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((c) => (c && typeof c === "object" && typeof (c as Block).text === "string" ? (c as Block).text : "")).join("\n")
      : ""

/** An edit's change as DiffView's two texts, each side capped. */
function diffOf(name: string, input: Record<string, unknown>): { before: string; after: string } | undefined {
  const half = STEP_DETAIL_MAX / 2
  if (name === "Edit" && typeof input.old_string === "string" && typeof input.new_string === "string") return { before: capDetail(input.old_string, half), after: capDetail(input.new_string, half) }
  if (name === "Write" && typeof input.content === "string") return { before: "", after: capDetail(input.content, half) }
  return undefined
}

export function createClaudeDriver(deps: { spawn?: EngineSpawnFn; now?: () => string; stopGraceMs?: number } = {}): Driver {
  const spawn = deps.spawn ?? defaultSpawn
  const now = deps.now ?? (() => new Date().toISOString())
  const stopGraceMs = deps.stopGraceMs ?? 5_000
  let listener: (e: EngineEvent) => void = () => {}
  let child: EngineChild | null = null
  let cwd = "."
  let buffer = ""
  let stderr = ""
  let closed = false
  let gone = false
  let inTurn = false
  let stopping = false
  let stopTimer: ReturnType<typeof setTimeout> | null = null
  let stopCount = 0
  let usage: unknown[] = []
  let text = ""
  let newBlock = false
  let deltaThisMessage = false
  let sawToolSinceText = false
  let textThisTurn = false
  const tools = new Map<string, { name: string; input: Record<string, unknown>; step: Step }>()
  const pending = new Map<string, Record<string, unknown>>()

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
      child?.stdin?.write(`${JSON.stringify(o)}\n`)
    } catch {
      // The process is gone; its close says so.
    }
  }
  const emitText = (raw: string) => {
    // U+E000 is the card sentinel downstream: the agent can never type one.
    const delta = raw.replace(/\uE000/g, "")
    if (!delta) return
    if (newBlock && sawToolSinceText && textThisTurn) {
      emit({ type: "break" })
    } else if (newBlock && text.trim() && !text.endsWith("\n\n")) {
      text += "\n\n"
      emit({ type: "text", delta: "\n\n" })
    }
    newBlock = false
    sawToolSinceText = false
    textThisTurn = true
    text += delta
    emit({ type: "text", delta })
  }
  const finishTurn = (e: Extract<EngineEvent, { type: "done" }>) => {
    if (stopTimer) clearTimeout(stopTimer)
    stopTimer = null
    inTurn = false
    stopping = false
    pending.clear()
    emit(e)
  }
  const stepFor = (id: string, name: string, input: Record<string, unknown>, parent?: string): Step => {
    const known = tools.get(id)
    if (known) {
      // A permission request can arrive before the assistant line that names the subagent it belongs to.
      if (parent && !known.step.parent) {
        known.step = { ...known.step, parent }
        emit({ type: "step", step: known.step })
      }
      return known.step
    }
    const step = { ...stepFromClaudeToolUse(id, name, input, cwd, now()), ...(parent ? { parent } : {}) }
    tools.set(id, { name, input, step })
    sawToolSinceText = true
    emit({ type: "step", step })
    return step
  }

  const read = (raw: string) => {
    let o: Line
    try {
      o = JSON.parse(raw) as Line
    } catch {
      return
    }
    if (!o || typeof o !== "object") return
    if (typeof o.type === "string" && /rate.?limit|usage/i.test(o.type)) usage.push(o)
    // A line produced inside a subagent carries the id of the Task/Agent call (wire shape unrecorded on 2.1.345, spec 4.5).
    // It may add steps and settle them, but never touches the main answer's state.
    const parent = typeof o.parent_tool_use_id === "string" && o.parent_tool_use_id ? o.parent_tool_use_id : undefined
    if (parent && (o.type === "stream_event" || o.type === "result")) return
    switch (o.type) {
      case "stream_event": {
        const ev = o.event
        if (ev?.type === "message_start") deltaThisMessage = false
        if (ev?.type === "message_start" || ev?.type === "content_block_start") newBlock = true
        if (ev?.type === "content_block_start" && ev.content_block?.type === "thinking") emit({ type: "thinking" })
        if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta" && typeof ev.delta.text === "string") {
          deltaThisMessage = true
          emitText(ev.delta.text)
        }
        return
      }
      case "assistant": {
        const content = Array.isArray(o.message?.content) ? (o.message.content as Block[]) : []
        const said = content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text as string).join("")
        if (!parent && said.trim() && !deltaThisMessage) {
          newBlock = true
          emitText(said)
        }
        for (const b of content) if (b?.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string") stepFor(b.id, b.name, asInput(b.input), parent)
        return
      }
      case "user": {
        const content = Array.isArray(o.message?.content) ? (o.message.content as Block[]) : []
        for (const b of content) {
          if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue
          const known = tools.get(b.tool_use_id)
          if (!known) continue
          const full = resultText(b.content)
          const output = capDetail(full)
          const diff = diffOf(known.name, known.input)
          // Read rules reach Grep only best-effort, so a search whose result names an outside-text folder may have
          // put someone else's words in front of the agent: the whole result is checked, not the capped copy.
          const outside = known.name === "Grep" && OUTSIDE_MARKERS.some((m) => full.includes(m))
          known.step = { ...known.step, status: b.is_error === true ? "failed" : "done", endedAt: now(), detail: { ...(output ? { output } : {}), ...(diff ? { diff } : {}) }, ...(outside ? { outside: true as const } : {}) }
          emit({ type: "step", step: known.step })
        }
        return
      }
      case "control_request": {
        const id = typeof o.request_id === "string" ? o.request_id : null
        if (!id) return
        if (o.request?.subtype !== "can_use_tool" || typeof o.request.tool_name !== "string") {
          // Nothing else is asked of this host; an answer keeps the agent from waiting on one.
          write({ type: "control_response", response: { subtype: "error", request_id: id, error: "Not supported by this host." } })
          return
        }
        const input = asInput(o.request.input)
        const stepId = typeof o.request.tool_use_id === "string" ? o.request.tool_use_id : `request-${id}`
        let step = stepFor(stepId, o.request.tool_name, input)
        // The card shows the change it asks about: approval covers what was shown.
        const diff = diffOf(o.request.tool_name, input)
        const known = tools.get(stepId)
        if (diff && known && !step.detail?.diff) {
          step = known.step = { ...step, detail: { ...step.detail, diff } }
          emit({ type: "step", step })
        }
        pending.set(id, input)
        emit({
          type: "permission",
          request: { requestId: id, stepId, kind: step.kind, toolName: o.request.tool_name, verb: permissionVerb(step.kind), target: step.target ?? step.title, paths: pathsFromClaudeInput(input) },
        })
        return
      }
      case "result": {
        if (o.usage !== undefined) usage.push({ type: "result.usage", usage: o.usage })
        const failed = o.is_error === true
        finishTurn({
          type: "done",
          stop: stopping ? "stopped" : failed ? "failed" : "finished",
          ...(failed && !stopping ? { error: typeof o.result === "string" && o.result ? o.result : (o.subtype ?? "error") } : {}),
          usage,
        })
        return
      }
    }
  }

  const onExit = (error?: NodeJS.ErrnoException, code?: number | null) => {
    if (gone) return
    gone = true
    if (closed) return
    // A process that ends mid-answer is a failed answer (or a stopped one); one that ends while idle still ends the session.
    // "Process exited with code N" is the wording classifyAssistantFailure reads as "stopped before it finished".
    const why = stderr.trim() || (error ? error.message : typeof code === "number" ? `Process exited with code ${code}` : "")
    finishTurn({ type: "done", stop: stopping ? "stopped" : "failed", ...(stopping ? {} : { error: why }), ...(error?.code ? { errorCode: error.code } : {}), usage, exited: true })
  }

  return {
    onEvent(l) {
      listener = l
    },
    async start(input: DriverStart) {
      cwd = input.cwd
      const args = claudeEngineArgs({ system: input.system, selection: input.selection, supportsEffort: input.supportsEffort === true, keyPaths: input.keyPaths, mcp: input.mcp, noTools: input.noTools, unattended: input.unattended })
      try {
        child = spawn("claude", args, { cwd: input.cwd, stdio: ["pipe", "pipe", "pipe"] })
      } catch (err) {
        inTurn = true
        onExit(err as NodeJS.ErrnoException)
        return
      }
      // Attached before anything can fire (v56): a missing binary is an 'error' and never a 'close'.
      child.on("error", (err) => onExit(err))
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
    },
    send(message) {
      if (gone) {
        // The process is gone (a spawn error, a crash, a kill after Stop): this turn fails at once, and says so.
        if (!closed) listener({ type: "done", stop: "failed", error: stderr.trim() || "Claude Code isn't running.", usage: [], exited: true })
        return
      }
      inTurn = true
      stopping = false
      usage = []
      text = ""
      newBlock = false
      sawToolSinceText = false
      textThisTurn = false
      write({ type: "user", message: { role: "user", content: message } })
    },
    answer(requestId, allow, message) {
      const input = pending.get(requestId)
      if (!input) return
      pending.delete(requestId)
      write({
        type: "control_response",
        response: { subtype: "success", request_id: requestId, response: allow ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: message ?? "Denied." } },
      })
    },
    stop() {
      if (!inTurn || stopping || gone) return
      stopping = true
      write({ type: "control_request", request_id: `stop-${++stopCount}`, request: { subtype: "interrupt" } })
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
