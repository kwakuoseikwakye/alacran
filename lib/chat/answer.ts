import { spawn as nodeSpawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, readdir } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { dataPath } from "@/lib/data-dir"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { canChat, type AiExecutor, type ChatArgsOpts } from "@/lib/ai-executors"
import { readCompanySkills, type EnabledSkill } from "@/lib/assistant/skills"
import { readAssistantSettings, type AssistantSettings } from "@/lib/assistant/settings"
import { sharedKnowledgeFor } from "@/lib/sharing/shared-for-company"
import { hasChatScopeWriter, prepareChatScope } from "@/lib/executor-scope"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { gatherSingleCompanyContext } from "@/lib/ask-company-impl"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import type { AssistantPersona } from "@/lib/assistant/persona"
import { answerLocally, localAnswerDepsFor } from "@/lib/assistant/local-answer"
import { countWaitingApprovals } from "@/lib/os/pending-approvals"
import { parseChatAnswer, visibleAnswerText } from "@/lib/assistant/action-envelope"
import { chatFailure, classifyAssistantFailure, type ClassifiedFailure } from "@/lib/assistant/clean-stderr"
import { newFenceNonce } from "@/lib/company-commands/prefetch/untrusted-fence"
import { proposeFactChange, readMemory, type MemoryCoreDeps } from "@/lib/memory-core/proposals"
import { isInstallableId } from "@/lib/install-tool-impl"
import { defaultExecFile } from "@/lib/default-exec-file"
import type { ExecFileFn } from "@/lib/git-commit-file"
import { appendTurn, appendTurnSync, COMPANY_ID, chatLockFile, ensureChatDir, MAX_MESSAGE_LENGTH, READ_ALL, readRecentTurns, type ChatRef } from "./conversation"
import { listConnectedTools, type ConnectedTool } from "@/lib/tools/connected"
import { issueRelayToken } from "@/lib/tools/relay-tokens"
import { NO_TOOLS, planChatTools, writeRunMcpConfig, type RelayIssuer } from "@/lib/tools/run-config"
import { addToolAction, type ActionStoreDeps } from "@/lib/tools/actions-store"
import { composeSkillDraft } from "@/lib/assistant/mutations"
import { chatHadOutsideText, parseSkillDraft, SKILL_DRAFT_TOOL } from "./skill-draft"
import { buildChatPrompt, buildCompactPrompt, SUMMARY_MAX_CHARS } from "./prompt"
import { readChatModel, recordAiLimits } from "./chat-ai-store"
import { windowsFromEvents } from "./ai-limits"
import { createClaudeStreamParser, stripAnsi } from "./stream"
import { resolveSourceChips } from "./chips"
import { COMPACT_MESSAGE, sinceLastSummary, TURN_ID, type AssistantTurn, type ChatCard, type ChatEvent, type ChatFailure, type ChatTurn, type UserTurn } from "./thread"

export { MAX_MESSAGE_LENGTH }
/** No byte on stdout or stderr for this long ends the run: a non-streaming AI prints nothing until it is done, so this is also its whole-answer budget. */
export const IDLE_LIMIT_MS = 120_000
export const TOTAL_LIMIT_MS = 300_000
export const KILL_GRACE_MS = 5_000
const MAX_OUTPUT_CHARS = 100_000
const MAX_STDERR_CHARS = 20_000

type Stream = { on: (event: "data", listener: (chunk: Buffer | string) => void) => unknown } | null
export type ChatChild = {
  stdout: Stream
  stderr: Stream
  on(event: "close", listener: (code: number | null) => void): unknown
  on(event: "error", listener: (err: NodeJS.ErrnoException) => void): unknown
  kill: (signal?: NodeJS.Signals) => boolean
}
export type ChatSpawnFn = (command: string, args: string[], options: { cwd: string; stdio: ["ignore", "pipe", "pipe"] }) => ChatChild

const defaultChatSpawn: ChatSpawnFn = (command, args, options) => nodeSpawn(command, args, options)

export type ChatDeps = {
  agents?: () => Promise<Agent[]>
  resolveExecutor?: (agentId: string) => Promise<AiExecutor>
  spawn?: ChatSpawnFn
  /** Returns a cancel function. The idle, total and kill-grace limits all run through this, so a test drives them by hand. */
  startTimer?: (ms: number, fire: () => void) => () => void
  now?: () => Date
  newId?: () => string
  /** The chats root (conversation.ts's `chatsRoot`). */
  dataDir?: string
  /** Where an AI that can't be held to read-only runs, away from the company's files. */
  scratchDir?: string
  execFile?: ExecFileFn
  readPersona?: (rootPath: string) => Promise<AssistantPersona | null>
  gatherContext?: (rootPath: string, question: string) => Promise<string>
  memory?: MemoryCoreDeps
  answerLocally?: (question: string, agent: Agent) => Promise<string | null>
  newNonce?: () => string
  /** The assistant's settings (tool grants, routines): definitions/integrations/assistant.yaml. */
  readSettings?: (rootPath: string) => Promise<AssistantSettings>
  sharedKnowledge?: (agentId: string) => Promise<string>
  /** The company's skills (name, description, SKILL.md path): every one in .agents/skills, no switch. */
  readSkills?: (rootPath: string) => Promise<EnabledSkill[]>
  /** The company's connected tools (listConnectedTools). */
  listTools?: (rootPath: string) => Promise<ConnectedTool[]>
  /** Where a run's temporary MCP config is written. */
  runTmpDir?: string
  /** Composio's relay pass issuer; null means Composio grants contribute nothing. */
  issueRelayToken?: RelayIssuer | null
  /** Where drafted tool actions wait for Approve. */
  actions?: ActionStoreDeps
}

const resolve = (deps: ChatDeps) => ({
  agents: deps.agents ?? getEffectiveAgents,
  resolveExecutor: deps.resolveExecutor ?? resolveAiExecutorForAgent,
  spawn: deps.spawn ?? defaultChatSpawn,
  startTimer:
    deps.startTimer ??
    ((ms: number, fire: () => void) => {
      const t = setTimeout(fire, ms)
      return () => clearTimeout(t)
    }),
  now: deps.now ?? (() => new Date()),
  newId: deps.newId ?? randomUUID,
  dataDir: deps.dataDir ?? dataPath("chats"),
  scratchDir: deps.scratchDir ?? dataPath("chat-scratch"),
  execFile: deps.execFile ?? defaultExecFile,
  readPersona: deps.readPersona ?? readPersonaForCompany,
  gatherContext: deps.gatherContext ?? ((root: string, question: string) => gatherSingleCompanyContext(root, undefined, undefined, { question })),
  memory: deps.memory ?? {},
  answerLocally:
    deps.answerLocally ??
    ((question: string, agent: Agent) => answerLocally(question, localAnswerDepsFor(agent.rootPath, () => countWaitingApprovals(agent)))),
  newNonce: deps.newNonce ?? newFenceNonce,
  readSettings: deps.readSettings ?? readAssistantSettings,
  sharedKnowledge: deps.sharedKnowledge ?? sharedKnowledgeFor,
  readSkills: deps.readSkills ?? readCompanySkills,
  listTools: deps.listTools ?? ((root: string) => listConnectedTools(root)),
  runTmpDir: deps.runTmpDir ?? dataPath("run-tmp"),
  issueRelayToken: deps.issueRelayToken === undefined ? issueRelayToken : deps.issueRelayToken,
  actions: deps.actions ?? {},
})
type Deps = ReturnType<typeof resolve>

/**
 * Where a chat answer runs, derived from facts the executor already declares
 * rather than a list of ids: an AI whose read-only scope is in its argv
 * (Claude Code) runs in the company folder; every other one runs in its own
 * empty folder for this company (`<scratchDir>/<company>/<executor>`, apart
 * from the chats), so an AI that cannot be
 * held to read-only never has the company's files under it.
 */
export async function chatCwd(executor: AiExecutor, rootPath: string, companyId: string, scratchDir: string): Promise<{ cwd: string; readFrom: string | null }> {
  if (executor.enforcesToolScope && !hasChatScopeWriter(executor.id)) return { cwd: rootPath, readFrom: rootPath }
  const cwd = path.join(scratchDir, companyId, executor.id)
  await mkdir(cwd, { recursive: true, mode: 0o700 })
  // Kiro's read-only agent may read the company by its absolute path (a parked live check); Codex gets none.
  return { cwd, readFrom: hasChatScopeWriter(executor.id) ? rootPath : null }
}

/** True when the company has any file under an outside-text folder; unreadable or absent counts as none. */
async function hasOutsideText(root: string): Promise<boolean> {
  for (const dir of OUTSIDE_TEXT_DIRS) {
    const entries = await readdir(path.join(root, dir), { recursive: true, withFileTypes: true }).catch(() => [])
    if (entries.some((e) => !e.isDirectory())) return true
  }
  return false
}

export type ChatStart = { ok: true; turn: UserTurn; done: Promise<AssistantTurn> } | { ok: false; status: number; message: string }

const refuse = (status: number, message: string): ChatStart => ({ ok: false, status, message })

const fold = (s: string) => s.toLowerCase().replace(/["“”'‘’]/g, "").replace(/\s+/g, " ").trim()
/** A quote is the person's only if their own words in this conversation contain it (AC29). */
function theirQuote(quote: string | undefined, said: string[]): string | undefined {
  if (!quote || fold(quote).length < 3) return undefined
  return said.some((text) => fold(text).includes(fold(quote))) ? quote : undefined
}

/**
 * One chat answer. Everything that can refuse does so BEFORE the message is
 * saved, with a status and one plain sentence, so the text goes back in the
 * box. After that the message is saved first (AC14), the answer is written
 * under a per-chat lock that also spans send-later, and the answer is saved
 * however it ends — finished, stopped or failed — before the lock is released.
 */
export async function startChatAnswer(
  /** `resend`: send-later's, never the route's. The message must still be in the chat (a cleared chat's is not). */
  input: { companyId: string; chatId: unknown; turnId: unknown; text: unknown; answerId?: unknown; request?: unknown; resend?: boolean },
  deps: ChatDeps = {},
  onEvent: (event: ChatEvent) => void = () => {},
  signal?: AbortSignal
): Promise<ChatStart> {
  const d = resolve(deps)
  const agent = COMPANY_ID.test(input.companyId) ? (await d.agents()).find((a) => a.id === input.companyId) : undefined
  if (!agent) return refuse(404, "I can't find that company.")
  if (typeof input.chatId !== "string" || !TURN_ID.test(input.chatId)) return refuse(400, "That chat couldn't be found, so nothing was sent.")
  if (typeof input.turnId !== "string" || !TURN_ID.test(input.turnId)) return refuse(400, "That message couldn't be sent, so try again.")
  // The page names its answer up front, so its own "stopped" copy and the saved one are the same turn.
  const answerId = typeof input.answerId === "string" && TURN_ID.test(input.answerId) ? input.answerId : d.newId()
  const text = typeof input.text === "string" ? input.text.trim() : ""
  if (!text) return refuse(400, "There's nothing to send yet.")
  if (text.length > MAX_MESSAGE_LENGTH) {
    return refuse(400, `That's too long to send in one message (${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters at most), so it's still in the box.`)
  }
  if (text.includes("\0")) return refuse(400, "That message has a character that can't be sent, so it's still in the box.")
  const ref: ChatRef = { companyId: agent.id, chatId: input.chatId }
  const convo = { dataDir: d.dataDir }
  const lock = chatLockFile(ref, convo)
  try {
    await ensureChatDir(ref, convo)
    if (!(await acquireLock(lock))) return refuse(409, "I'm still answering your last message, so wait for that to finish first.")
  } catch {
    return refuse(500, "Couldn't save your message, so nothing was sent. Try again.")
  }

  let turn: UserTurn
  let history: ChatTurn[]
  let saved = false
  // "Summarize earlier messages": saved only with its finished summary, so a failure leaves the chat as it was.
  const compact = input.request === "compact"
  try {
    // The whole chat: Try again finds its message however long ago it was sent, and a summary is found
    // however far back it sits. ponytail: one full read per message; index the latest summary's offset
    // if a real chat ever makes this measurable next to an AI call.
    const earlier = await readRecentTurns(ref, READ_ALL, convo)
    const existing = earlier.find((t): t is UserTurn => t.role === "user" && t.id === input.turnId)
    // A message queued to send later whose chat was cleared: nothing to send, and nothing is recreated.
    if (input.resend && !existing) {
      await releaseLock(lock)
      return refuse(410, "That message isn't in this chat any more, so it wasn't sent.")
    }
    if (compact && !sinceLastSummary(earlier).after.some((t) => t.role === "user" && t.request !== "compact")) {
      await releaseLock(lock)
      return refuse(400, "There's nothing new to summarize yet, so nothing changed.")
    }
    // Try again: the same message, never a second copy of it.
    // A request is the app's, kept only where the company can hold what it makes (command-set); a summary is any chat's.
    const request = compact ? ({ request: "compact" } as const) : input.request === "skill" && agent.kind === "command-set" ? ({ request: "skill" } as const) : {}
    saved = existing !== undefined
    turn = existing ?? { v: 1, id: input.turnId, role: "user", text: compact ? COMPACT_MESSAGE : text, at: d.now().toISOString(), ...request }
    if (!existing && !compact) await appendTurn(ref, turn, convo)
    history = earlier.filter((t) => t.id !== turn.id && !(t.role === "assistant" && t.replyTo === turn.id))
  } catch {
    await releaseLock(lock)
    return refuse(500, "Couldn't save your message, so nothing was sent. Try again.")
  }

  const emit = (event: ChatEvent) => {
    try {
      onEvent(event)
    } catch {
      // A listener that went away cannot stop the answer being saved.
    }
  }
  emit({ type: "start", turn })
  const done = (compact ? summarize(d, agent, ref, turn, saved, answerId, history, emit, signal) : answer(d, agent, ref, turn, answerId, history, emit, signal))
    .catch(async () => {
      const fallback = failedTurn(d, answerId, turn, "unknown", chatFailure("other", "The AI"), "")
      // A failed summary is never recorded: the chat stays as it was.
      if (!compact) await appendTurn(ref, fallback, convo).catch(() => {})
      emit({ type: "end", answer: fallback })
      return fallback
    })
    .finally(() => releaseLock(lock))
  return { ok: true, turn, done }
}

function failedTurn(d: Deps, id: string, turn: UserTurn, executorId: string, failure: ChatFailure, text: string): AssistantTurn {
  return { v: 1, id, role: "assistant", replyTo: turn.id, status: "failed", text, sources: [], cards: [], failure, executorId, at: d.now().toISOString() }
}

/** The one fixing button a failure can carry: an installer, or a sign-in command. */
function withFixes(executor: AiExecutor, failure: ClassifiedFailure): ChatFailure {
  return {
    ...failure,
    ...(failure.kind === "not-installed" && isInstallableId(executor.id) ? { installId: executor.id } : {}),
    ...(failure.kind === "signed-out" && executor.buildSignInArgs ? { canSignIn: true } : {}),
  }
}

/** Every run, tools or not: the files that hold keys, and where a run's tool config is written, are never readable.
 *  The key files are globbed so their atomic-write temp files (`composio.json.<uuid>.tmp`) are covered too. */
const chatDenyReadPaths = (d: Deps) => [`${path.resolve(d.runTmpDir)}/**`, `${path.resolve(dataPath("composio.json"))}*`, `${path.resolve(dataPath("voice.json"))}*`]

/** An AI that can read files and is not held off the outside folders in argv could have read outside text. */
const couldReadOutside = (executor: AiExecutor, readFrom: string | null) => readFrom !== null && (!executor.enforcesToolScope || executor.chatStream === null)

/**
 * Answers being written right now, so a quitting server can keep what had already appeared (AC4). On
 * globalThis because each route is its own bundle: one map and one exit listener per process.
 */
type InFlight = { ref: ChatRef; dataDir: string; turn: AssistantTurn }
type InFlightRegistry = { entries: Map<string, InFlight>; listening: boolean }
const IN_FLIGHT = Symbol.for("alacran.answersInFlight")
function inFlight(): InFlightRegistry {
  const g = globalThis as typeof globalThis & { [IN_FLIGHT]?: InFlightRegistry }
  return (g[IN_FLIGHT] ??= { entries: new Map(), listening: false })
}
function trackInFlight(entry: InFlight): void {
  const registry = inFlight()
  registry.entries.set(entry.turn.id, entry)
  if (!registry.listening) {
    registry.listening = true
    // Next's SIGTERM cleanup, an update's restart and Linux's `trap kill` all end in process.exit.
    process.on("exit", saveAnswersInFlight)
  }
}
const untrackInFlight = (answerId: string) => void inFlight().entries.delete(answerId)

/**
 * The exit flush: each answer still being written is saved as stopped with the text shown so far, so Try
 * again sits beside it after a restart. Synchronous (it runs in `exit`), never creates a chat file, and an
 * answer with no text yet is left to show as interrupted. Exported for tests.
 */
export function saveAnswersInFlight(): void {
  const registry = inFlight()
  for (const { ref, dataDir, turn } of registry.entries.values()) {
    if (turn.text) appendTurnSync(ref, turn, { dataDir })
  }
  registry.entries.clear()
}

type RunEnd =
  | { end: "error"; error: NodeJS.ErrnoException }
  | { end: "exited" | "stopped" | "timed-out" | "too-long"; code: number | null; text: string; stderr: string; isError: boolean; resultText?: string; usage: unknown[]; usedMcp: boolean }

async function answer(d: Deps, agent: Agent, ref: ChatRef, turn: UserTurn, answerId: string, history: ChatTurn[], emit: (e: ChatEvent) => void, signal?: AbortSignal): Promise<AssistantTurn> {
  const convo = { dataDir: d.dataDir }
  const save = async (a: AssistantTurn) => {
    await appendTurn(ref, a, convo).catch(() => {})
    emit({ type: "end", answer: a })
    return a
  }
  // The company's AI is the only source: there is no per-assistant override.
  const executor = await d.resolveExecutor(agent.id)
  const label = executor.label
  // The chat's chosen model, once it is known: set before the run, saved on every turn the run ends with.
  const chosen: { model?: string } = {}
  const withModel = () => (chosen.model ? { model: chosen.model } : {})
  const fail = (failure: ClassifiedFailure, text = "") => save({ ...failedTurn(d, answerId, turn, executor.id, withFixes(executor, failure), text), ...withModel() })

  // Status questions have exact answers on disk: no AI, no tokens. A request always goes to the AI.
  const local = turn.request ? null : await d.answerLocally(turn.text, agent).catch(() => null)
  if (local) return save({ v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "finished", text: local, sources: [], cards: [], executorId: executor.id, at: d.now().toISOString(), local: true })

  if (!executor.chatArgs || !canChat(executor)) return fail(chatFailure("unsupported", label))

  let cwd: string
  let readFrom: string | null
  try {
    ;({ cwd, readFrom } = await chatCwd(executor, agent.rootPath, agent.id, d.scratchDir))
    await prepareChatScope(executor.id, cwd)
  } catch (err) {
    // No read-only scope, no run: Kiro with an unwritten agent file runs unscoped.
    return fail(chatFailure("other", label, { detail: `Couldn't set up a read-only answer: ${err instanceof Error ? err.message : String(err)}` }))
  }

  const memDeps: MemoryCoreDeps = { agents: d.agents, now: d.now, ...d.memory }
  const [memory, context, persona, shared, skills, settings, storedModel] = await Promise.all([
    readMemory(agent.id, memDeps),
    d.gatherContext(agent.rootPath, turn.text).catch(() => ""),
    d.readPersona(agent.rootPath).catch(() => null),
    d.sharedKnowledge(agent.id).catch(() => ""),
    d.readSkills(agent.rootPath).catch(() => []),
    d.readSettings(agent.rootPath).catch((): AssistantSettings => ({ tools: [], routines: [] })),
    readChatModel(agent.id, { dataDir: d.dataDir }).catch(() => null),
  ])
  // Only a model this AI lists: a choice made on Claude Code is ignored by any other AI, and kept for when it's back.
  const model = executor.chatModels?.find((m) => m.id === storedModel)?.id
  chosen.model = model
  const canSave = agent.kind === "command-set"
  // Tools in chat: only an AI that enforces a tool scope AND can allowlist MCP tools by name. Anything else gets none.
  const toolsCapable = executor.enforcesToolScope && executor.supportsMcpToolAllowlist
  const plan =
    toolsCapable && settings.tools.length > 0
      ? planChatTools(
          { companyId: agent.id, granted: settings.tools, connected: await d.listTools(agent.rootPath).catch(() => []), ttlMs: TOTAL_LIMIT_MS + 60_000 },
          d.issueRelayToken
        )
      : NO_TOOLS
  let cleanupConfig = async () => {}
  try {
  const prompt = buildChatPrompt({
    companyId: agent.id,
    companyName: agent.name,
    persona,
    memory,
    context,
    shared,
    history,
    message: turn.text,
    canSave,
    draftSkill: turn.request === "skill",
    nonce: d.newNonce(),
    readFrom,
    skills,
    ...(plan.grants.length > 0 ? { tools: { reads: plan.reads, grants: plan.grants } } : {}),
  })

  if (signal?.aborted) {
    return save({ v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "stopped", text: "", sources: [], cards: [], executorId: executor.id, at: d.now().toISOString() })
  }
  const denyReadPaths = chatDenyReadPaths(d)
  let toolOpts: ChatArgsOpts = { denyReadPaths }
  if (plan.mcpTools.length > 0) {
    try {
      const written = await writeRunMcpConfig(plan, d.runTmpDir)
      cleanupConfig = written.cleanup
      toolOpts = { mcpConfigPath: written.path, mcpTools: plan.mcpTools, denyReadPaths }
    } catch {
      return fail(chatFailure("other", label, { detail: "Couldn't prepare the assistant's tools for this answer." }))
    }
  }
  // What has appeared so far, for the exit flush. Tainted whenever this run could have read outside text.
  const flight: InFlight = {
    ref,
    dataDir: d.dataDir,
    turn: { v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "stopped", text: "", sources: [], cards: [], executorId: executor.id, at: d.now().toISOString(), ...withModel(), ...(plan.mcpTools.length > 0 || couldReadOutside(executor, readFrom) ? { tainted: true as const } : {}) },
  }
  trackInFlight(flight)
  const run = await runChild(d, executor, executor.chatArgs(prompt, model ? { ...toolOpts, model } : toolOpts), cwd, signal, (text) => {
    flight.turn.text = text
    emit({ type: "text", text })
  })
  // The run is over, so the exit flush stops covering it: a quit from here on must never save a complete answer as stopped.
  untrackInFlight(answerId)
  // The run is over: the tools' config and the relay pass are not needed another second.
  await cleanupConfig()
  plan.revoke()
  // The usage the CLI itself printed, kept per AI (not per chat), failed answers included: "Limit reached" is a reading too.
  if (run.end !== "error" && executor.chatUsageSource === "claude-rate-limit-event") {
    await recordAiLimits(executor.id, windowsFromEvents(run.usage, d.now()), { dataDir: d.dataDir }).catch(() => {})
  }
  if (run.end === "error") {
    return fail(run.error.code === "ENOENT" ? chatFailure("not-installed", label, { detail: run.error.message }) : chatFailure("other", label, { detail: run.error.message }))
  }
  const shown = visibleAnswerText(run.text)
  // Provenance is the app's call. Claude Code is denied the outside folders in argv; anything else with
  // file access could have read them unfenced, so its cards are all outside when the company holds any.
  // The model's own `source` can only add the label (proposeFactChange), never remove it.
  // A tool that ran brings in text written outside the company, so its cards are marked too. The same answer
  // for a stopped turn: what it read before Stop is in the history a later skill draft is written from.
  const mayHaveReadOutside = run.usedMcp || (couldReadOutside(executor, readFrom) && (await hasOutsideText(readFrom!)))
  if (run.end === "stopped") {
    // The person pressed Stop: their words so far are kept, and it is not a failure.
    return save({ v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "stopped", text: shown, sources: [], cards: [], executorId: executor.id, at: d.now().toISOString(), ...withModel(), ...(mayHaveReadOutside ? { tainted: true as const } : {}) })
  }
  if (run.end === "timed-out") return fail(chatFailure("timed-out", label), shown)
  if (run.end === "too-long") return fail(chatFailure("other", label, { detail: `The answer ran past ${MAX_OUTPUT_CHARS.toLocaleString("en-US")} characters, so it was stopped.` }), shown)
  const parsed = parseChatAnswer(run.text)
  // An answer that is only a Save card, with no prose, is still an answer.
  const asked = turn.request === "skill"
  const empty =
    !shown && !parsed.action && parsed.facts.length === 0 && parsed.toolCalls.length === 0 && parsed.droppedToolCalls === 0 && parsed.malformedToolCalls === 0 && !(asked && parsed.skillDraft)
  if (run.code !== 0 || run.isError || empty) {
    const raw = [...new Set([run.isError ? run.resultText : "", run.stderr, run.code !== 0 ? stripAnsi(run.text) : ""].map((s) => (s ?? "").trim()).filter(Boolean))].join("\n")
    return fail(classifyAssistantFailure(raw || (run.code !== 0 ? `Process exited with code ${run.code}` : ""), label, d.now()), shown)
  }

  const cards: ChatCard[] = []
  if (parsed.action && canSave) cards.push({ kind: "job", proposal: { ...parsed.action, companyId: agent.id }, ...(mayHaveReadOutside ? { outside: true as const } : {}) })
  // Drafted tool actions: kept only for a tool the assistant is granted AND that is connected right now (plan.grants);
  // nothing runs here; the card shows in this chat and waits for the person's OK.
  // Stored regardless of canSave and for routine turns too: nothing runs without an Approve click.
  for (const call of parsed.toolCalls) {
    if (!plan.grants.some((g) => g.id === call.tool)) {
      cards.push({ kind: "note", text: "The assistant can't use that tool, so the drafted action wasn't kept." })
      continue
    }
    const saved = await addToolAction(agent.id, { chatId: ref.chatId, toolId: call.tool, name: call.name, arguments: call.arguments, summary: call.summary, ...(mayHaveReadOutside ? { outside: true } : {}) }, d.actions).catch(() => null)
    if (saved) cards.push({ kind: "action", actionId: saved.id, summary: call.summary, ...(mayHaveReadOutside ? { outside: true as const } : {}) })
    else cards.push({ kind: "note", text: "The drafted action couldn't be saved. Ask again in a moment." })
  }
  for (let i = 0; i < parsed.malformedToolCalls; i++) cards.push({ kind: "note", text: "A drafted action couldn't be read, so it wasn't kept." })
  if (parsed.droppedToolCalls > 0) cards.push({ kind: "note", text: "Only the first three drafted actions were kept." })
  const said = [...history.filter((t) => t.role === "user").map((t) => t.text), turn.text]
  for (const fact of canSave ? parsed.facts : []) {
    const quote = theirQuote(fact.quote, said)
    const proposed = await proposeFactChange(
      agent.id,
      { changes: [{ field: fact.field, value: fact.value }], reason: fact.reason, ...(quote ? { quote } : {}), ...(fact.source ? { source: fact.source } : {}), ...(mayHaveReadOutside ? { outside: true } : {}), origin: turn.routine ? "routine" : "chat", chatId: ref.chatId },
      memDeps
    )
    if (proposed.ok) cards.push({ kind: "fact", proposal: proposed.proposal })
    else if (proposed.code !== "unchanged") cards.push({ kind: "note", text: proposed.message })
  }
  // Only when the app asked: a <skill_draft> anywhere else is stripped from the text and ignored.
  if (asked && canSave) cards.push(await keepSkillDraft(d, agent, ref.chatId, parsed.skillDraft, mayHaveReadOutside || chatHadOutsideText(history)))
  const sources = parsed.sources.length > 0 ? await resolveSourceChips(agent.rootPath, parsed.sources, d.execFile).catch(() => []) : []
  return save({
    v: 1,
    id: answerId,
    role: "assistant",
    replyTo: turn.id,
    status: "finished",
    text: parsed.text,
    sources,
    cards,
    executorId: executor.id,
    at: d.now().toISOString(),
    ...withModel(),
    ...(run.usage.length > 0 ? { usage: run.usage } : {}),
    ...(mayHaveReadOutside ? { tainted: true as const } : {}),
  })
  } finally {
    // Every exit (refused, failed, aborted, spawn error, thrown) removes the file and ends the relay pass.
    await cleanupConfig()
    plan.revoke()
    untrackInFlight(answerId)
  }
}

/**
 * "Summarize earlier messages" (AC9-AC11): the company's AI writes a summary of the conversation since the
 * last one, under the same lock, in the chat answer's read-only scope and with no tools. Only a finished
 * summary is recorded, as the request turn and its answer; a failed or stopped one is shown and never saved,
 * so the chat is unchanged. Nothing in the summary becomes a card. Not in the exit flush: a half summary is
 * not one.
 */
async function summarize(d: Deps, agent: Agent, ref: ChatRef, turn: UserTurn, saved: boolean, answerId: string, history: ChatTurn[], emit: (e: ChatEvent) => void, signal?: AbortSignal): Promise<AssistantTurn> {
  const executor = await d.resolveExecutor(agent.id)
  const label = executor.label
  const chosen: { model?: string } = {}
  const shownOnly = (a: AssistantTurn) => (emit({ type: "end", answer: a }), a)
  const fail = (failure: ClassifiedFailure, text = "") => {
    // Out of usage: the request was never saved, so there is nothing to send later; Try again and Switch AI instead.
    const kept: ClassifiedFailure = { ...failure }
    delete kept.resetAt
    delete kept.resetLabel
    return shownOnly({ ...failedTurn(d, answerId, turn, executor.id, withFixes(executor, kept), text), ...(chosen.model ? { model: chosen.model } : {}) })
  }
  // The one chat-eligibility question: no AI that can't answer in the chat is ever spawned for this.
  if (!executor.chatArgs || !canChat(executor)) return fail(chatFailure("unsupported", label))

  let cwd: string
  let readFrom: string | null
  try {
    ;({ cwd, readFrom } = await chatCwd(executor, agent.rootPath, agent.id, d.scratchDir))
    await prepareChatScope(executor.id, cwd)
  } catch (err) {
    return fail(chatFailure("other", label, { detail: `Couldn't set up a read-only answer: ${err instanceof Error ? err.message : String(err)}` }))
  }
  const [persona, storedModel] = await Promise.all([d.readPersona(agent.rootPath).catch(() => null), readChatModel(agent.id, { dataDir: d.dataDir }).catch(() => null)])
  chosen.model = executor.chatModels?.find((m) => m.id === storedModel)?.id
  const prompt = buildCompactPrompt({ companyName: agent.name, persona, turns: history, nonce: d.newNonce() })
  const stopped = () => shownOnly({ v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "stopped", text: "", sources: [], cards: [], executorId: executor.id, at: d.now().toISOString() })
  if (signal?.aborted) return stopped()
  // The chat answer's own read-only scope, and never the assistant's tools.
  const opts: ChatArgsOpts = { denyReadPaths: chatDenyReadPaths(d), ...(chosen.model ? { model: chosen.model } : {}) }
  const run = await runChild(d, executor, executor.chatArgs(prompt, opts), cwd, signal, (text) => emit({ type: "text", text }))
  if (run.end !== "error" && executor.chatUsageSource === "claude-rate-limit-event") {
    await recordAiLimits(executor.id, windowsFromEvents(run.usage, d.now()), { dataDir: d.dataDir }).catch(() => {})
  }
  if (run.end === "error") {
    return fail(run.error.code === "ENOENT" ? chatFailure("not-installed", label, { detail: run.error.message }) : chatFailure("other", label, { detail: run.error.message }))
  }
  // Fact, action, skill and sources blocks are removed: a summary never makes a card.
  const shown = visibleAnswerText(run.text)
  if (run.end === "stopped") return stopped()
  if (run.end === "timed-out") return fail(chatFailure("timed-out", label))
  if (run.end === "too-long") return fail(chatFailure("other", label, { detail: `The summary ran past ${MAX_OUTPUT_CHARS.toLocaleString("en-US")} characters, so it was stopped.` }))
  if (run.code !== 0 || run.isError || !shown) {
    const raw = [...new Set([run.isError ? run.resultText : "", run.stderr, run.code !== 0 ? stripAnsi(run.text) : ""].map((s) => (s ?? "").trim()).filter(Boolean))].join("\n")
    return fail(classifyAssistantFailure(raw || (run.code !== 0 ? `Process exited with code ${run.code}` : ""), label, d.now()))
  }
  // The summary carries the taint of what it summarized, and of anything this run could have read.
  const { summary: previous, after } = sinceLastSummary(history)
  const tainted = (couldReadOutside(executor, readFrom) && (await hasOutsideText(readFrom!))) || chatHadOutsideText(previous ? [previous, ...after] : after)
  const summary: AssistantTurn = {
    v: 1,
    id: answerId,
    role: "assistant",
    replyTo: turn.id,
    status: "finished",
    text: shown.slice(0, SUMMARY_MAX_CHARS),
    sources: [],
    cards: [],
    executorId: executor.id,
    at: d.now().toISOString(),
    ...(chosen.model ? { model: chosen.model } : {}),
    ...(run.usage.length > 0 ? { usage: run.usage } : {}),
    ...(tainted ? { tainted: true as const } : {}),
  }
  const convo = { dataDir: d.dataDir }
  try {
    if (!saved) await appendTurn(ref, turn, convo)
    await appendTurn(ref, summary, convo)
  } catch {
    return fail(chatFailure("other", label, { detail: "Couldn't save the summary." }))
  }
  return shownOnly(summary)
}

const NOT_DRAFTED = "A skill couldn't be drafted from this chat. Try again, or use New skill in Skills."

/**
 * The drafted skill, kept as a pending action in app data (never in the company) under an id the model can't
 * produce, or a note saying why not. The app writes the frontmatter and picks the folder name.
 */
async function keepSkillDraft(d: Deps, agent: Agent, chatId: string, body: string | undefined, outside: boolean): Promise<ChatCard> {
  const draft = body === undefined ? null : parseSkillDraft(body)
  if (!draft) return { kind: "note", text: NOT_DRAFTED }
  const composed = await composeSkillDraft(agent.rootPath, draft).catch(() => null)
  if (!composed) return { kind: "note", text: NOT_DRAFTED }
  if (!composed.ok) return { kind: "note", text: composed.message }
  const summary = `New skill: ${composed.slug}`
  const saved = await addToolAction(
    agent.id,
    { chatId, toolId: SKILL_DRAFT_TOOL, name: composed.slug, arguments: { description: draft.description, files: composed.files }, summary, ...(outside ? { outside: true } : {}) },
    d.actions
  ).catch(() => null)
  if (!saved) return { kind: "note", text: "The drafted skill couldn't be saved. Ask again in a moment." }
  return { kind: "action", actionId: saved.id, summary, ...(outside ? { outside: true as const } : {}) }
}

/** Spawns one answer and settles exactly once, however it ends. The `error` listener is attached before anything can fire. */
function runChild(d: Deps, executor: AiExecutor, args: string[], cwd: string, signal: AbortSignal | undefined, onText: (text: string) => void): Promise<RunEnd> {
  return new Promise((settle) => {
    let child: ChatChild
    try {
      child = d.spawn(executor.binaryName, args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    } catch (err) {
      settle({ end: "error", error: err as NodeJS.ErrnoException })
      return
    }
    const parser = executor.chatStream === "claude-stream-json" ? createClaudeStreamParser() : null
    const outDecoder = new TextDecoder()
    const errDecoder = new TextDecoder()
    let out = ""
    let err = ""
    let shown = ""
    let reason: "stopped" | "timed-out" | "too-long" | null = null
    let settled = false
    const cancels: Array<() => void> = []
    let cancelIdle = () => {}

    const finish = (result: RunEnd) => {
      if (settled) return
      settled = true
      cancelIdle()
      for (const cancel of cancels) cancel()
      signal?.removeEventListener("abort", onAbort)
      settle(result)
    }
    const kill = (why: "stopped" | "timed-out" | "too-long") => {
      if (settled || reason) return
      reason = why
      try {
        child.kill("SIGTERM")
      } catch {
        // Already gone.
      }
      cancels.push(
        d.startTimer(KILL_GRACE_MS, () => {
          try {
            child.kill("SIGKILL")
          } catch {
            // Already gone.
          }
        })
      )
    }
    const armIdle = () => {
      cancelIdle()
      cancelIdle = d.startTimer(IDLE_LIMIT_MS, () => kill("timed-out"))
    }
    const onAbort = () => kill("stopped")
    const textSoFar = () => (parser ? parser.text() : out)

    child.on("error", (error) => finish({ end: "error", error }))
    child.stdout?.on("data", (chunk) => {
      armIdle()
      const s = typeof chunk === "string" ? chunk : outDecoder.decode(chunk, { stream: true })
      if (parser) {
        parser.push(s)
        const next = visibleAnswerText(parser.text())
        if (next !== shown) {
          shown = next
          onText(next)
        }
      } else {
        out += s
      }
      if (textSoFar().length > MAX_OUTPUT_CHARS) kill("too-long")
    })
    child.stderr?.on("data", (chunk) => {
      armIdle()
      if (err.length < MAX_STDERR_CHARS) err += typeof chunk === "string" ? chunk : errDecoder.decode(chunk, { stream: true })
    })
    child.on("close", (code) => {
      parser?.end()
      const result = parser?.result()
      finish({
        end: reason ?? "exited",
        code,
        text: parser ? parser.text() : stripAnsi(out),
        stderr: err,
        isError: result?.isError === true,
        ...(result?.text !== undefined ? { resultText: result.text } : {}),
        usage: parser?.usageEvents() ?? [],
        usedMcp: parser?.usedMcpTool() === true,
      })
    })

    cancels.push(d.startTimer(TOTAL_LIMIT_MS, () => kill("timed-out")))
    armIdle()
    if (signal?.aborted) onAbort()
    else signal?.addEventListener("abort", onAbort)
  })
}
