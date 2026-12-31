import { spawn as nodeSpawn } from "node:child_process"
import path from "node:path"
import { absRule, CHAT_READ_DENIES } from "@/lib/ai-executors"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { SCRIPT_COMMAND } from "@/lib/scripting/command"
import { SHARED_FILE } from "@/lib/sharing/shared-file"
import { PROTECTED_CONFIG } from "./policy"
import { capDetail, pathsFromClaudeInput, permissionVerb, STEP_DETAIL_MAX, stepFromClaudeToolUse } from "./steps"
import type { Driver, DriverStart, EngineChild, EngineEvent, EngineSpawnFn, Level, Selection, Step } from "./types"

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
 * At Ask (and in every unattended run) every command and every change to the company memory asks. Auto memory is
 * off unattended: it writes outside the company folder (`~/.claude/projects/<folder>/memory/`), into the store the
 * terminal sessions in the same folder read.
 */
const ENGINE_ASK = { permissions: { ask: ["Bash", "Edit(./definitions/**)", "Write(./definitions/**)"] } }
/**
 * At Auto (owner, 2026-12-12: "like the terminal") commands are Claude Code's own auto-mode classifier's call, as in
 * the person's Terminal, so no bare `Bash` rule. Every change the agent's own file tools make still comes to the app,
 * where `decide()` judges it on real paths: protected config, outside the folder and memory-after-outside-text stay
 * cards there. A command that names an agent-config file (`echo >> AGENTS.md`, `printf > .git/hooks/x`) is asked
 * about and comes back as a card (decide() rule 4): a write there plants instructions or a hook for every later
 * session. Any other command Claude Code asks about is allowed by decide() at Auto (owner, 2026-12-13).
 */
const engineAskAuto = () => ({ permissions: { ask: ["Edit", "Write", "NotebookEdit", ...bashProtectedAsks()] } })
/** Questions and plan mode need a person at a terminal's prompt; the chat has no such prompt, in either shape. */
export const CHAT_DISALLOWED = ["AskUserQuestion", "EnterPlanMode", "ExitPlanMode"]
/**
 * Claude's own refusals, held whatever the level: no write to the key folder, no read of a `.env`, and no read of
 * other companies' shared knowledge (it is in the seed already, fenced).
 */
const ENGINE_DENIES = ["Read(./secrets/**)", "Edit(./secrets/**)", "Write(./secrets/**)", "Read(./.env*)", "Read(./**/.env*)"]
/** Auto runs in Claude Code's own auto mode, attended only: nobody can answer anything in an unattended run. */
export const runsAuto = (level: Level, unattended: boolean) => !unattended && (level === "auto-edits" || level === "approve-for-me")
/**
 * Full access, attended only (owner, 2026-12-23, and the person's own tools since 2026-12-29). Claude Code still runs in
 * the mode that asks, so every request comes to `decide()`, which says yes. Never `bypassPermissions`: that mode asks
 * nobody, so Alacrán's own saved keys and a team's planner and checker would lose the only refusal they have.
 */
export const runsFull = (level: Level, unattended: boolean) => !unattended && level === "full-access"
// Attended, the person's own auto-memory setting stands (the terminal reads the same store); unattended it is off.
export const claudeEngineSettings = (o: { unattended: boolean; level?: Level }): string =>
  JSON.stringify(o.unattended ? { autoMemoryEnabled: false, ...ENGINE_ASK } : o.level === "full-access" ? {} : o.level === "auto-edits" ? engineAskAuto() : ENGINE_ASK)

/** `Bash(*name*)` per name, leaving out (never mangling) a name that can't be one argv rule token: a comma or bracket would split or end the rule. */
const bashRules = (names: string[]) => [...new Set(names)].filter((n) => /^[^,()\s*]+$/.test(n)).map((n) => `Bash(*${n}*)`)

/**
 * At Auto, the commands that still come back as a card: any whose text names one of `decide()`'s protected config
 * entries, or the script command. Same text match, same ceiling, as `bashFloorDenies` below; a harmless `cat AGENTS.md` asks too, which is
 * the safe direction.
 */
export const bashProtectedAsks = (): string[] => bashRules([...PROTECTED_CONFIG.map((e) => e.replace(/\/$/, "")), SCRIPT_COMMAND])

/**
 * The floor for commands. `Read(...)` denies don't reach Bash, and at Auto a command no longer comes to a card, so a
 * command whose text names a key file, a `.env`, an outside-text folder or the shared file is refused by Claude Code
 * itself, at every level and in both shapes. Built from the same constants `decide()` uses.
 *
 * ponytail: text matching. `cd notes/company && cat messages/x` or a quoted path gets past it; a harmless command
 * that merely names one (`grep secrets`) is refused, which is the safe direction. The upgrade is Claude Code's
 * sandbox `denyRead`, which the OS enforces.
 */
export function bashFloorDenies(keyPaths: string[]): string[] {
  return bashRules(["secrets", ".env", ...OUTSIDE_TEXT_DIRS.map((d) => d.replace(/\/$/, "")), ...keyPaths.map((p) => path.basename(p))])
}

/** The sentence a chat shows when Auto was asked for and Claude Code would not run in its auto mode. */
export const AUTO_UNAVAILABLE = "Claude Code didn't start in auto mode (--permission-mode auto), so it stopped before doing anything."

export function claudeEngineArgs(o: { system: string; selection: Selection; supportsEffort: boolean; keyPaths: string[]; mcp?: { configPath: string; tools: string[] }; noTools?: boolean; unattended?: boolean; readOnly?: boolean }): string[] {
  const unattended = o.unattended === true
  const full = runsFull(o.selection.level, unattended)
  // At Full access only Alacrán's own saved keys stay out of reach: the company's `.env`, `secrets/` and message notes
  // are the person's, and a text match on their names refused ordinary commands halfway through a job.
  const files = full ? [] : [...ENGINE_DENIES, ...CHAT_READ_DENIES]
  const commands = full ? bashRules(o.keyPaths.map((p) => path.basename(p))) : bashFloorDenies(o.keyPaths)
  const denies = [...CHAT_DISALLOWED, ...files, ...o.keyPaths.map((p) => absRule(p.endsWith("/") ? `${p}**` : `${p}*`)), ...commands, ...(o.readOnly ? ["Edit", "Write", "NotebookEdit"] : [])]
  // `tools` are the ones that only read, allowed without asking; an app's others come to `decide()`. Fail closed: tool
  // names with no file load nothing, and with nobody there neither does a file with no read tools.
  const mcp = o.mcp && o.mcp.configPath && (o.mcp.tools.length > 0 || !unattended) ? o.mcp : null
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
    // "manual" is 2.1.341's name for the mode that asks (its --help lists no "default"). Auto is Claude Code's own
    // auto mode, the one the owner's Terminal runs through `defaultMode: "auto"`; never unattended.
    "--permission-mode",
    runsAuto(o.selection.level, unattended) ? "auto" : "manual",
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
    claudeEngineSettings({ unattended, level: o.selection.level }),
    "--disallowedTools",
    denies.join(","),
    ...(mcp ? ["--mcp-config", mcp.configPath, ...(mcp.tools.length > 0 ? ["--allowedTools", mcp.tools.join(",")] : [])] : []),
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
  permissionMode?: unknown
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
  let autoAsked = false
  let refused: string | null = null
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
    if (!o || typeof o !== "object" || refused) return
    // AC14: Auto was asked for and Claude Code says it is running some other mode (an env scrub or a
    // `disableAutoMode` setting falls back silently). Stopped before any tool can run, with a sentence. A line with
    // no mode can't tell, and carries on: in the mode that asks, every command still comes to a card.
    if (autoAsked && o.type === "system" && o.subtype === "init" && typeof o.permissionMode === "string" && o.permissionMode !== "auto") {
      refused = AUTO_UNAVAILABLE
      gone = true
      try {
        child?.kill("SIGTERM")
      } catch {
        // Already gone.
      }
      finishTurn({ type: "done", stop: "failed", error: refused, usage, exited: true })
      return
    }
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
          // At Full access Read reaches those folders too, so what it opened counts as well.
          const outside =
            (known.name === "Grep" && OUTSIDE_MARKERS.some((m) => full.includes(m))) ||
            (known.name === "Read" && pathsFromClaudeInput(known.input).some((p) => OUTSIDE_TEXT_DIRS.some((d) => p.includes(d))))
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
          request: { requestId: id, stepId, kind: step.kind, toolName: o.request.tool_name, verb: permissionVerb(step.kind), target: step.target ?? step.title, paths: pathsFromClaudeInput(input), ...(typeof input.command === "string" ? { command: input.command } : {}) },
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
      autoAsked = runsAuto(input.selection.level, input.unattended === true)
      const args = claudeEngineArgs({ system: input.system, selection: input.selection, supportsEffort: input.supportsEffort === true, keyPaths: input.keyPaths, mcp: input.mcp, noTools: input.noTools, unattended: input.unattended, readOnly: input.readOnly })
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
        if (!closed) listener({ type: "done", stop: "failed", error: refused ?? (stderr.trim() || "Claude Code isn't running."), usage: [], exited: true })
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
