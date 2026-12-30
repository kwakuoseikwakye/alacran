import { randomUUID } from "node:crypto"
import { claudeMemoryDir } from "./claude-memory"
import { existsSync } from "node:fs"
import { realpath } from "node:fs/promises"
import type { Agent } from "@/lib/adapters/types"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { dataPath } from "@/lib/data-dir"
import { ADMITTED_CHAT_AGENTS, AI_EXECUTORS, type AiExecutor, type AiExecutorId } from "@/lib/ai-executors"
import { readCompanySkills, type EnabledSkill } from "@/lib/assistant/skills"
import { readAssistantSettings, type AssistantSettings } from "@/lib/assistant/settings"
import { sharedKnowledgeForTerminal } from "@/lib/sharing/shared-for-company"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import type { AssistantPersona } from "@/lib/assistant/persona"
import { answerLocally, type Waiting } from "@/lib/assistant/local-answer"
import { expandMentions } from "@/lib/chat/mentions"
import { countWaitingApprovals } from "@/lib/os/pending-approvals"
import { visibleAnswerText } from "@/lib/assistant/action-envelope"
import { chatFailure, classifyAssistantFailure, type ClassifiedFailure } from "@/lib/assistant/clean-stderr"
import { newFenceNonce } from "@/lib/company-commands/prefetch/untrusted-fence"
import { readMemory, type MemoryCoreDeps } from "@/lib/memory-core/proposals"
import { isInstallableId } from "@/lib/install-tool-impl"
import { defaultExecFile } from "@/lib/default-exec-file"
import type { ExecFileFn } from "@/lib/git-commit-file"
import { readMcpServers } from "@/lib/mcp-servers-config"
import { listConnectedTools, type ConnectedTool } from "@/lib/tools/connected"
import { connectedApps, NO_APPS, waitingTools, type ChatApps } from "@/lib/connect/connected-apps"
import { issueRelayToken } from "@/lib/tools/relay-tokens"
import { NO_TOOLS, planChatTools, writeRunMcpConfig, type RelayIssuer } from "@/lib/tools/run-config"
import type { ActionStoreDeps } from "@/lib/tools/actions-store"
import {
  appendTurn as appendTurnToFile,
  appendTurnSync,
  clearChatAsking,
  COMPANY_ID,
  chatLockFile,
  ensureChatDir,
  isChatRef,
  markChatAsking,
  MAX_MESSAGE_LENGTH,
  READ_ALL,
  readRecentTurns,
  type ChatRef,
} from "@/lib/chat/conversation"
import { chatHadOutsideText } from "@/lib/chat/skill-draft"
import { buildCompactPrompt, skillDraftSection, SUMMARY_MAX_CHARS } from "@/lib/chat/prompt"
import { recordAiLimits } from "@/lib/chat/chat-ai-store"
import { windowsFromEvents } from "@/lib/chat/ai-limits"
import { assistantChatsDir, chatFile, listChats, MAX_TURN_TEXT } from "@/lib/chat/conversation"
import { cardsFromAnswer, chatKeyPaths } from "@/lib/chat/answer-cards"
import { CARD_BREAK, type Activity, COMPACT_MESSAGE, withBreaks, sinceLastSummary, TURN_ID, type AssistantTurn, type ChatCard, type ChatEvent, type ChatFailure, type ChatSignal, type ChatTurn, type LiveAnswer, type QueuedMessage, type UserTurn } from "@/lib/chat/thread"
import { askingOf } from "@/lib/chat/asking"
import { chatStates } from "@/lib/chat/chat-status"
import { QUEUE_MAX, withQueue } from "@/lib/chat/queue"
import { chatCatalogs, createAcpDriver, isAcpAgent } from "./acp-driver"
import { createClaudeDriver, runsAuto } from "./claude-driver"
import { gateApprovalMessage, parseGateBlocks } from "./gate"
import { decide, DENY_MESSAGE, taints } from "./policy"
import { buildSeed, seededAnswerIds } from "./seed"
import { referenceLines } from "@/lib/chat/references"
import { copyFolderFor } from "@/lib/chat/own-copy"
import { CARD_ID, readMeta, takeReactedSince } from "@/lib/chat/meta"
import { profileForSeed } from "@/lib/chat/seed-profile"
import { readClaudeDefaultLevel as defaultReadLevel, type readClaudeDefaultLevel } from "./claude-default-mode"
import { readSelection, VERIFIED_LEVELS, type AgentChoice } from "./selection"
import type { Driver, EngineEvent, EngineSpawnFn, Seed, Selection, Step } from "./types"
import { TEAM_WORKING, teamRegistry, teamWorkingIn } from "@/lib/team/live"

/**
 * One live agent session per chat (spec §6.3). The session, not the page, owns
 * an answer: leaving the page or losing the stream never stops one; Stop does.
 * Every permission the agent asks for goes through `decide`, and a carded one
 * waits for the person while the session lives, however long that takes. A switch of agent, model,
 * effort or level, an idle timeout (never while a person's answer is being written) and a crash all close the session; the next
 * message starts a fresh one from the app's own transcript (the seed).
 *
 * `startChat` is the front door every sender uses (the chat route, send-later,
 * routines and an approved gate): it refuses before saving anything, saves the
 * message, holds the chat's lock for the whole answer, answers a status
 * question from the records with no AI, and runs Summarize earlier messages
 * as a one-off run with no tools.
 */
/** Two quiet hours: a lunch or a meeting no longer ends the session (owner, 2026-12-25). */
export const IDLE_MS = 2 * 60 * 60_000
/** Nobody can press Stop on an unattended answer, so a quiet one is ended sooner. */
export const UNATTENDED_QUIET_MS = 15 * 60_000
/**
 * How many chats answer at once (owner, 2026-12-25: "run several tasks side by side"). Each is a whole AI process.
 * ponytail: one number for every computer; read the memory it has if a dozen ever proves too many for a small one.
 */
export const MAX_WORKING = 12
/** Finished chats whose AI stays open for the next message. The oldest beyond this is closed and reseeds when it is used. */
export const MAX_IDLE = 6
/** A session's tools and relay pass are issued for this long; an older session is reseeded at its next message. */
export const SESSION_MAX_MS = 24 * 60 * 60_000
export const BUSY_MESSAGE = "Your assistant is still answering. Wait for it, or press Stop."
export const FULL_MESSAGE = "Twelve chats are already working. Wait for one to finish, or press Stop in one of them."
export { MAX_MESSAGE_LENGTH }
const MAX_ANSWER_CHARS = 100_000
const LOCK_MESSAGE = "I'm still answering your last message, so wait for that to finish first."
/** Nothing is installed to ask (no catalog): Claude Code with its own default model, so the run says it isn't installed. */
const FALLBACK_SELECTION: Selection = { agentId: "claude-code", model: "", level: "ask" }

/** What a fresh session starts from: its seed, where it runs, what it may never read, its tools, and the answer's card context. */
export type SessionSetup = {
  seed: Seed
  cwd: string
  keyPaths: string[]
  mcp?: { configPath: string; tools: string[] }
  agent: { id: string; rootPath: string; canSave: boolean }
  grants: Array<{ id: string }>
  /** How the tools of the apps connected in Alacrán for this company begin (`mcp__canva__`), switched on for the chat or not. */
  appTools?: string[]
  /** The answers the seed's history carries: what this session has already seen. */
  contextIds?: string[]
  /** Removes the session's tool config and revokes its relay pass. Never throws; safe to call twice. */
  close: () => Promise<void>
}

export type EngineDeps = {
  agents?: () => Promise<Agent[]>
  driverFor?: (agentId: string) => Driver | null
  /** The default Claude driver's spawn. */
  spawn?: EngineSpawnFn
  /** `alone`: a routine, Send later or a team's turn, where no connected app is offered. */
  setup?: (ref: ChatRef, turnId: string, message: string, selection: Selection, alone: boolean) => Promise<SessionSetup>
  catalogs?: () => Promise<AgentChoice[]>
  cards?: typeof cardsFromAnswer
  policy?: typeof decide
  appendTurn?: (ref: ChatRef, turn: ChatTurn) => Promise<void>
  readTurns?: (ref: ChatRef) => Promise<ChatTurn[]>
  /** Returns a cancel function. The idle limit runs through this, so a test drives it by hand. */
  startTimer?: (ms: number, fire: () => void) => () => void
  now?: () => Date
  newId?: () => string
  /** The chats root (conversation.ts's `chatsRoot`). */
  dataDir?: string
  execFile?: ExecFileFn
  readPersona?: (rootPath: string) => Promise<AssistantPersona | null>
  memory?: MemoryCoreDeps
  answerLocally?: (question: string, agent: Agent, ref: ChatRef) => Promise<string | null>
  /** The typed text as the AI is sent it: `/name` written out, `@` files named (mentions.ts). */
  expandMentions?: (text: string, rootPath: string) => Promise<{ message: string; slash: boolean }>
  newNonce?: () => string
  readSettings?: (rootPath: string) => Promise<AssistantSettings>
  sharedKnowledge?: (agentId: string) => Promise<string>
  readSkills?: (rootPath: string) => Promise<EnabledSkill[]>
  listTools?: (rootPath: string) => Promise<ConnectedTool[]>
  /** What is connected on the Apps page, and the online apps still to be switched on. */
  connectedApps?: (rootPath: string) => Promise<ChatApps>
  waitingTools?: (rootPath: string, granted: readonly string[]) => Promise<string[]>
  /** Where a session's temporary MCP config is written. */
  runTmpDir?: string
  issueRelayToken?: RelayIssuer | null
  actions?: ActionStoreDeps
  /** Claude Code's default-mode level for a company root; the real file read in production. */
  readClaudeDefaultLevel?: typeof readClaudeDefaultLevel
}

function resolve(deps: EngineDeps) {
  const dataDir = deps.dataDir ?? dataPath("chats")
  const now = deps.now ?? (() => new Date())
  const r = {
    agents: deps.agents ?? getEffectiveAgents,
    driverFor:
      deps.driverFor ??
      ((agentId: string): Driver | null =>
        // Membership of ADMITTED_CHAT_AGENTS is the one chat-eligibility question; a driver is what makes it answerable.
        !(ADMITTED_CHAT_AGENTS as ReadonlySet<string>).has(agentId)
          ? null
          : agentId === "claude-code"
            ? createClaudeDriver({ spawn: deps.spawn, now: () => now().toISOString() })
            : isAcpAgent(agentId)
              ? createAcpDriver(agentId, { now: () => now().toISOString() })
              : null),
    catalogs:
      deps.catalogs ??
      (async (): Promise<AgentChoice[]> => {
        return (await chatCatalogs()).map((c) => ({ ...c, levels: VERIFIED_LEVELS[c.agentId] ?? ["ask"] }))
      }),
    cards: deps.cards ?? cardsFromAnswer,
    policy: deps.policy ?? decide,
    appendTurn: deps.appendTurn ?? ((ref: ChatRef, turn: ChatTurn) => appendTurnToFile(ref, turn, { dataDir })),
    readTurns: deps.readTurns ?? ((ref: ChatRef) => readRecentTurns(ref, READ_ALL, { dataDir })),
    startTimer:
      deps.startTimer ??
      ((ms: number, fire: () => void) => {
        const t = setTimeout(fire, ms)
        t.unref?.()
        return () => clearTimeout(t)
      }),
    now,
    newId: deps.newId ?? randomUUID,
    dataDir,
    execFile: deps.execFile ?? defaultExecFile,
    readPersona: deps.readPersona ?? readPersonaForCompany,
    memory: deps.memory ?? {},
    answerLocally: deps.answerLocally ?? ((question: string, agent: Agent, ref: ChatRef): Promise<string | null> => answerLocally(question, () => waitingFor(r, agent, ref))),
    expandMentions: deps.expandMentions ?? expandMentions,
    newNonce: deps.newNonce ?? newFenceNonce,
    readSettings: deps.readSettings ?? readAssistantSettings,
    // The Terminal's version: the snapshot plus state/shared-knowledge.md kept current, so the chat can re-read what a
    // linked company shares during a long conversation (owner, 2026-12-14).
    sharedKnowledge: deps.sharedKnowledge ?? sharedKnowledgeForTerminal,
    readSkills: deps.readSkills ?? readCompanySkills,
    listTools: deps.listTools ?? ((root: string) => listConnectedTools(root)),
    connectedApps: deps.connectedApps ?? ((root: string) => connectedApps(root)),
    waitingTools: deps.waitingTools ?? ((root: string, granted: readonly string[]) => waitingTools(root, granted)),
    runTmpDir: deps.runTmpDir ?? dataPath("run-tmp"),
    issueRelayToken: deps.issueRelayToken === undefined ? issueRelayToken : deps.issueRelayToken,
    actions: deps.actions ?? {},
    readClaudeDefaultLevel: deps.readClaudeDefaultLevel ?? defaultReadLevel,
  }
  return { ...r, setup: deps.setup ?? ((ref: ChatRef, turnId: string, message: string, selection: Selection, alone: boolean) => realSetup(r, ref, turnId, message, selection, alone)) }
}
type Deps = ReturnType<typeof resolve>

const withoutTurn = (turns: ChatTurn[], turnId: string) => turns.filter((t) => t.id !== turnId && !(t.role === "assistant" && t.replyTo === turnId))
const executorOf = (agentId: string): AiExecutor | undefined => (Object.hasOwn(AI_EXECUTORS, agentId) ? AI_EXECUTORS[agentId as AiExecutorId] : undefined)
const labelOf = (agentId: string) => executorOf(agentId)?.label ?? "The AI"

/** The one fixing button a failure can carry: an installer, or a sign-in command. */
function withFixes(agentId: string, failure: ClassifiedFailure): ChatFailure {
  const executor = executorOf(agentId)
  return {
    ...failure,
    ...(failure.kind === "not-installed" && isInstallableId(agentId) ? { installId: agentId } : {}),
    ...(failure.kind === "signed-out" && executor?.buildSignInArgs ? { canSignIn: true } : {}),
  }
}

/** How many of the company's other chats the seed names. */
const OTHER_CHATS_MAX = 10

/** Where this company's chats are kept: readable from a chat (policy.ts), and reading one taints the session. */
const chatsDirOf = (s: Session): string => assistantChatsDir(s.ref.companyId, { dataDir: s.d.dataDir })

/** A read or search that reached the company's chats folder: an earlier chat can quote outside text. */
const readsOtherChat = (step: Step, chatsDir: string): boolean =>
  (step.kind === "read" || step.kind === "search") && step.status === "done" && (step.target ?? "").includes(chatsDir)

/** The real session setup: everything the seed needs, read once when a session starts, and the session's tools. */
type SetupDeps = Pick<Required<EngineDeps>, "agents" | "readTurns" | "now" | "memory" | "readPersona" | "sharedKnowledge" | "readSkills" | "readSettings" | "listTools" | "connectedApps" | "waitingTools" | "issueRelayToken" | "runTmpDir" | "newNonce" | "dataDir">
async function realSetup(d: SetupDeps, ref: ChatRef, turnId: string, message: string, selection: Selection, alone: boolean): Promise<SessionSetup> {
  const agent = (await d.agents()).find((a) => a.id === ref.companyId)
  if (!agent) throw new Error("I can't find that company.")
  // Throws when the chat has a copy that can't be used: the answer fails with that sentence, never in the company's folder.
  const copyPath = await copyFolderFor(ref, { dataDir: d.dataDir })
  const memDeps: MemoryCoreDeps = { agents: d.agents, now: d.now, ...d.memory }
  const [history, memory, persona, shared, skills, settings, chats, meta, apps] = await Promise.all([
    d.readTurns(ref).then((turns) => withoutTurn(turns, turnId)),
    readMemory(agent.id, memDeps),
    d.readPersona(agent.rootPath).catch(() => null),
    d.sharedKnowledge(agent.id).catch(() => ""),
    d.readSkills(agent.rootPath).catch(() => []),
    d.readSettings(agent.rootPath).catch((): AssistantSettings => ({ tools: [], routines: [] })),
    listChats(agent.id, { dataDir: d.dataDir }, OTHER_CHATS_MAX + 1),
    readMeta(ref, { dataDir: d.dataDir }),
    alone ? null : d.connectedApps(agent.rootPath).catch(() => NO_APPS),
  ])
  const otherChats = chats
    .filter((c) => c.chatId !== ref.chatId)
    .slice(0, OTHER_CHATS_MAX)
    .map((c) => ({ title: c.title, updatedAt: c.updatedAt, path: chatFile({ companyId: agent.id, chatId: c.chatId }, { dataDir: d.dataDir }) }))
  const canSave = agent.kind === "command-set"
  // Tools in chat: only an agent that enforces a tool scope AND can allowlist MCP tools by name.
  const executor = executorOf(selection.agentId)
  const toolsCapable = executor?.enforcesToolScope === true && executor.supportsMcpToolAllowlist === true
  const plan =
    toolsCapable && settings.tools.length > 0
      ? planChatTools({ companyId: agent.id, granted: settings.tools, connected: await d.listTools(agent.rootPath).catch(() => []), ttlMs: SESSION_MAX_MS + IDLE_MS }, d.issueRelayToken)
      : NO_TOOLS
  const waiting = apps && toolsCapable ? await d.waitingTools(agent.rootPath, settings.tools).catch(() => []) : []
  let cleanup = async () => {}
  let mcp: SessionSetup["mcp"]
  try {
    if (plan.mcpTools.length > 0) {
      const written = await writeRunMcpConfig(plan, d.runTmpDir)
      cleanup = written.cleanup
      mcp = { configPath: written.path, tools: plan.mcpTools }
    }
  } catch (err) {
    plan.revoke()
    throw err
  }
  const seed = buildSeed({
    companyId: agent.id,
    companyName: agent.name,
    persona,
    shared,
    memory,
    canSave,
    nonce: d.newNonce(),
    skills,
    otherChats,
    profile: profileForSeed(meta, agent.rootPath, skills),
    ...(apps ? { apps: { ...apps, waiting, ...(canSave ? { switchOnHref: `/c/${encodeURIComponent(agent.id)}/agents#tools` } : {}) } } : {}),
    ...(plan.grants.length > 0 ? { tools: { reads: plan.reads, grants: plan.grants } } : {}),
    history,
    // A team's hidden chat is kept elsewhere, so there is no file here to point at.
    ...(existsSync(chatFile(ref, { dataDir: d.dataDir })) ? { chatPath: chatFile(ref, { dataDir: d.dataDir }) } : {}),
    ...(copyPath ? { copyPath } : {}),
    message,
  })
  return {
    seed,
    contextIds: seededAnswerIds(history, persona?.userName || "The person"),
    cwd: copyPath ?? agent.rootPath,
    keyPaths: chatKeyPaths(d.runTmpDir),
    ...(mcp ? { mcp } : {}),
    agent: { id: agent.id, rootPath: agent.rootPath, canSave },
    grants: plan.grants,
    appTools: (await readMcpServers(agent.rootPath)).map((s) => `mcp__${s.name}__`),
    close: async () => {
      await cleanup()
      plan.revoke()
    },
  }
}

// ---------- the registry: one per process, on globalThis because each route is its own bundle ----------

type Live = {
  turn: UserTurn
  answerId: string
  /** The answer as the agent wrote it, blocks included. */
  text: string
  /** What the person sees of it. */
  shown: string
  steps: Step[]
  cards: ChatCard[]
  /** What the agent is doing now; the page draws its working line from it. */
  activity: Activity
  startedAt: string
  unattended: boolean
  stopping: "stopped" | "too-long" | null
  /** Its turn is being built and saved: later events are ignored, and an exit closes the session afterwards. */
  finishing: boolean
  closeAfter: boolean
  resolve: (a: AssistantTurn) => void
}
type Session = {
  key: string
  ref: ChatRef
  selection: Selection
  driver: Driver
  setup: SessionSetup | null
  /** The real path of the folder it works in, for the policy: the company's, or the chat's own copy of it. */
  root: string
  /** The company's own real path: Claude Code keeps one memory for a repository, whichever copy of it is worked in. */
  companyRoot: string
  tainted: boolean
  /** Answers this session has seen: its seed's history, then each answer it wrote. */
  contextIds: Set<string>
  /** The kind of turn that started it: a routine or Send later's session never carries a person's setup, and the reverse. */
  unattended: boolean
  /** The team role that started it: a session is never reused across roles. */
  team?: "plan" | "build" | "check"
  createdAt: number
  lastUsed: number
  live: Live | null
  /** Every request id that became a card, so a second answer to one is 409 rather than 404. */
  carded: Set<string>
  cancelIdle: () => void
  closed: boolean
  /** The chat's setup changed under a live answer: it finishes, and the next message reseeds. */
  stale?: true
  d: Deps
}
type Listener = (e: ChatEvent) => void
type Registry = { sessions: Map<string, Session>; listeners: Map<string, Set<Listener>>; oneOffs: Map<string, Driver>; listening: boolean; /** Chats that hold one of the MAX_WORKING places, from the moment it was checked. */ places: Set<string>; /** The message each chat is answering, from the moment it is saved. */ answering: Map<string, { turn: UserTurn; at: string }>; /** Chats where "Send now" was pressed: the queue goes on even though the answer was stopped. */ sendNow: Set<string>; /** Chats whose queue is being sent from; true once another answer ended meanwhile, so it looks again. */ flushing: Map<string, boolean> }
const REGISTRY = Symbol.for("alacran.chatEngineSessions")
function registry(): Registry {
  const g = globalThis as typeof globalThis & { [REGISTRY]?: Registry }
  return (g[REGISTRY] ??= { sessions: new Map(), listeners: new Map(), oneOffs: new Map(), listening: false, places: new Set(), answering: new Map(), sendNow: new Set(), flushing: new Map() })
}
const keyOf = (ref: ChatRef) => `${ref.companyId}/${ref.chatId}`
const reusable = (s: Session, selection: Selection, unattended: boolean, d: Deps, team?: Session["team"]) => !s.stale && s.unattended === unattended && s.team === team && sameSelection(s.selection, selection) && d.now().getTime() - s.createdAt <= SESSION_MAX_MS
const sameSelection = (a: Selection, b: Selection) => a.agentId === b.agentId && a.model === b.model && (a.effort ?? "") === (b.effort ?? "") && a.level === b.level

function emit(key: string, event: ChatEvent): void {
  for (const listener of registry().listeners.get(key) ?? []) {
    try {
      listener(event)
    } catch {
      // A listener that went away cannot stop the answer.
    }
  }
}

function snapshotOf(s: Session | undefined): LiveAnswer | null {
  const live = s?.live
  if (!s || !live) return null
  return { turn: live.turn, turnId: live.turn.id, text: live.shown, steps: [...live.steps], cards: [...live.cards], activity: live.activity, startedAt: live.startedAt, agentId: s.selection.agentId, model: s.selection.model, ...(s.selection.effort ? { effort: s.selection.effort } : {}) }
}

const expired = (cards: ChatCard[]): ChatCard[] => cards.map((c) => (c.kind === "permission" && c.outcome === "pending" ? { ...c, outcome: "expired" as const } : c))

/** Emits only when the value changes. */
function setActivity(s: Session, live: Live, next: Activity): void {
  if (live.activity === next) return
  live.activity = next
  emit(s.key, { type: "activity", activity: next })
}

/** What the live answer is doing, from its own state: waiting beats a running step beats writing beats thinking. */
function settledActivity(live: Live): Activity {
  if (live.cards.some((c) => c.kind === "permission" && c.outcome === "pending")) return "waiting"
  if (live.steps.some((x) => x.status === "running")) return "step"
  return live.shown ? "writing" : "thinking"
}

function upsertStep(live: Live, step: Step): void {
  const i = live.steps.findIndex((x) => x.id === step.id)
  if (i === -1) live.steps.push(step)
  else live.steps[i] = step
}

function armIdle(s: Session): void {
  s.cancelIdle()
  // An answer in progress is never idle, however quiet: a build can print nothing for half an hour, and a card can wait
  // for the person all morning. Closing here used to end the answer as "stopped" after 15 quiet minutes, and the work
  // was paid for twice. A process that dies says so itself. Only an unattended turn, which nobody can press Stop on,
  // keeps the limit.
  s.cancelIdle = s.d.startTimer(s.unattended ? UNATTENDED_QUIET_MS : IDLE_MS, () => {
    if (s.live && !s.live.unattended) armIdle(s)
    else void closeSession(s)
  })
}

/** Records the usage the CLI printed, per AI, failed answers included. */
async function recordUsage(d: Deps, agentId: string, usage: unknown): Promise<void> {
  if (!Array.isArray(usage) || usage.length === 0 || executorOf(agentId)?.chatUsageSource !== "claude-rate-limit-event") return
  await recordAiLimits(agentId, windowsFromEvents(usage, d.now()), { dataDir: d.dataDir }).catch(() => {})
}

/** A saved turn's text, its card breaks turned into offsets. */
function savedText(text: string): { text: string; breaks?: number[] } {
  const w = withBreaks(text, MAX_TURN_TEXT)
  return { text: w.text, ...(w.breaks.length > 0 ? { breaks: w.breaks } : {}) }
}

/** The answer's stored turn, however it ended. Builds cards only for a finished answer. */
async function buildAnswer(s: Session, live: Live, e: Extract<EngineEvent, { type: "done" }>): Promise<AssistantTurn> {
  const d = s.d
  const sel = s.selection
  const label = labelOf(sel.agentId)
  const base = {
    v: 1 as const,
    id: live.answerId,
    role: "assistant" as const,
    replyTo: live.turn.id,
    sources: [],
    executorId: sel.agentId,
    at: d.now().toISOString(),
    startedAt: live.startedAt,
    ...(sel.model ? { model: sel.model } : {}),
    ...(sel.effort ? { effort: sel.effort } : {}),
    level: sel.level,
    ...(live.steps.length > 0 ? { steps: live.steps } : {}),
    ...(live.unattended ? { unattended: true as const } : {}),
    ...(Array.isArray(e.usage) && e.usage.length > 0 ? { usage: e.usage } : {}),
  }
  const tainted = s.tainted ? { tainted: true as const } : {}
  const cards = expired(live.cards)
  const failed = (failure: ClassifiedFailure): AssistantTurn => ({ ...base, status: "failed", ...savedText(visibleAnswerText(live.text)), cards, failure: withFixes(sel.agentId, failure), ...tainted })
  if (live.stopping === "too-long") return failed(chatFailure("other", label, { detail: `The answer ran past ${MAX_ANSWER_CHARS.toLocaleString("en-US")} characters, so it was stopped.` }))
  if (e.stop === "stopped") return { ...base, status: "stopped", ...savedText(visibleAnswerText(live.text)), cards, ...tainted }
  if (e.stop === "failed") {
    return failed(e.errorCode === "ENOENT" ? chatFailure("not-installed", label, { detail: e.error }) : classifyAssistantFailure(e.error ?? "", label, d.now(), { atAuto: runsAuto(sel.level, live.unattended) }))
  }
  const gates = parseGateBlocks(live.text, d.newId)
  const setup = s.setup!
  const history = withoutTurn(await d.readTurns(s.ref).catch(() => []), live.turn.id)
  const built = await d.cards(
    { agentId: setup.agent.id, rootPath: setup.agent.rootPath, chatId: s.ref.chatId, turn: live.turn, history, text: gates.text, grants: setup.grants, outside: s.tainted, canSave: setup.agent.canSave },
    { actions: d.actions, memory: { agents: d.agents, now: d.now, ...d.memory }, execFile: d.execFile }
  )
  // The empty-answer check: nothing to show and nothing done is a failure, as it always was.
  if (built.empty && gates.gates.length === 0 && live.steps.length === 0) return failed(classifyAssistantFailure(e.error ?? "", label, d.now(), { atAuto: runsAuto(sel.level, live.unattended) }))
  return { ...base, status: "finished", ...savedText(built.text), sources: built.sources, cards: [...cards, ...built.cards, ...gates.gates], ...tainted }
}

async function finishAnswer(s: Session, e: Extract<EngineEvent, { type: "done" }>): Promise<void> {
  const live = s.live
  if (!live || live.finishing) {
    if (live && e.exited) live.closeAfter = true
    else if (e.exited) await closeSession(s)
    return
  }
  live.finishing = true
  let answer: AssistantTurn
  try {
    answer = await buildAnswer(s, live, e)
  } catch {
    answer = { v: 1, id: live.answerId, role: "assistant", replyTo: live.turn.id, status: "failed", text: "", sources: [], cards: expired(live.cards), failure: chatFailure("other", labelOf(s.selection.agentId)), executorId: s.selection.agentId, at: s.d.now().toISOString() }
  }
  await s.d.appendTurn(s.ref, answer).catch(() => {})
  await recordUsage(s.d, s.selection.agentId, e.usage)
  if (s.live === live) s.live = null
  emit(s.key, { type: "end", answer })
  live.resolve(answer)
  if (e.exited || e.stop === "failed" || live.closeAfter) await closeSession(s)
  else if (!s.closed) {
    armIdle(s)
    const idle = [...registry().sessions.values()].filter((x) => !x.live).sort((a, b) => b.lastUsed - a.lastUsed)
    for (const old of idle.slice(MAX_IDLE)) await closeSession(old)
  }
}

async function onEngineEvent(s: Session, e: EngineEvent): Promise<void> {
  if (e.type === "done") return finishAnswer(s, e)
  const live = s.live
  // Nothing is being answered, so nobody could approve this: refused, never left waiting.
  if (!live || live.finishing) return e.type === "permission" ? s.driver.answer(e.request.requestId, false, DENY_MESSAGE.floor) : undefined
  armIdle(s)
  if (e.type === "text") {
    live.text += e.delta
    if (live.text.length > MAX_ANSWER_CHARS && !live.stopping) {
      live.stopping = "too-long"
      s.driver.stop()
    }
    const shown = visibleAnswerText(live.text)
    if (shown !== live.shown) {
      live.shown = shown
      emit(s.key, { type: "text", text: shown })
    }
    if (live.activity !== "waiting") setActivity(s, live, "writing")
    return
  }
  if (e.type === "step") {
    upsertStep(live, e.step)
    if (taints(e.step) || readsOtherChat(e.step, chatsDirOf(s))) s.tainted = true
    emit(s.key, { type: "step", step: e.step })
    // A finished step does not by itself change what the agent is doing.
    if (e.step.status === "running" && live.activity !== "waiting") setActivity(s, live, "step")
    return
  }
  if (e.type === "break") {
    if (visibleAnswerText(live.text).replace(CARD_BREAK, "").trim() && !live.text.endsWith(CARD_BREAK)) {
      live.text += CARD_BREAK
      const shown = visibleAnswerText(live.text)
      if (shown !== live.shown) {
        live.shown = shown
        emit(s.key, { type: "text", text: shown })
      }
    }
    return
  }
  if (e.type === "thinking") {
    if (live.activity !== "waiting") setActivity(s, live, "thinking")
    return
  }
  // A permission request: the app decides, never the agent.
  const r = e.request
  const verdict = await s.d.policy({ kind: r.kind, paths: r.paths, ...(r.command !== undefined ? { command: r.command } : {}), level: s.selection.level, unattended: live.unattended, ...(s.setup?.appTools?.some((t) => r.toolName.startsWith(t)) ? { app: true } : {}), ...(s.team ? { team: s.team } : {}), tainted: s.tainted, root: s.root, chatsDir: chatsDirOf(s), keyPaths: s.setup?.keyPaths ?? [], ...(s.selection.agentId === "claude-code" ? { memoryDir: claudeMemoryDir(s.companyRoot, process.env) } : {}) }).catch(() => "deny" as const)
  if (s.live !== live) return
  if (verdict === "allow") return s.driver.answer(r.requestId, true)
  if (verdict === "deny") {
    s.driver.answer(r.requestId, false, live.unattended ? DENY_MESSAGE.unattended : DENY_MESSAGE.floor)
    const step = live.steps.find((x) => x.id === r.stepId)
    if (step) {
      const denied: Step = { ...step, status: "denied", endedAt: s.d.now().toISOString() }
      upsertStep(live, denied)
      emit(s.key, { type: "step", step: denied })
    }
    return
  }
  const card: ChatCard = { kind: "permission", requestId: r.requestId, stepId: r.stepId, verb: r.verb, target: r.target, outcome: "pending" }
  s.carded.add(r.requestId)
  live.cards.push(card)
  emit(s.key, { type: "card", card })
  setActivity(s, live, "waiting")
}

/** Closes a session: an answer still waiting is saved as stopped with its pending cards expired; its tools go with it. */
async function closeSession(s: Session): Promise<void> {
  if (s.closed) return
  s.closed = true
  const reg = registry()
  if (reg.sessions.get(s.key) === s) reg.sessions.delete(s.key)
  s.cancelIdle()
  s.driver.close()
  if (s.live) await finishAnswer(s, { type: "done", stop: "stopped" })
  await s.setup?.close().catch(() => {})
}

type SendResult = { ok: true; done: Promise<AssistantTurn> } | { ok: false; status: 409 | 429 | 500; message: string }

/** True when this chat could start answering now: fewer than MAX_WORKING others are, one whose AI is still starting included. */
export function hasRoom(ref: ChatRef): boolean {
  const reg = registry()
  const others = new Set([...reg.places, ...[...reg.sessions.values()].filter((s) => s.live).map((s) => s.key)])
  others.delete(keyOf(ref))
  return others.size < MAX_WORKING
}

/**
 * Sends one saved message to the chat's session, starting one (from the seed) when there is none or the
 * selection changed. `message` is what the agent is sent (the turn's text plus any request section); the
 * caller has saved the turn. Refuses with BUSY while an answer is live, FULL when every slot is working.
 */
export async function sendMessage(
  ref: ChatRef,
  turn: UserTurn,
  opts: { selection: Selection; unattended: boolean; message?: string; answerId?: string; team?: "plan" | "build" | "check" },
  deps: EngineDeps = {}
): Promise<SendResult> {
  // Nobody is there, so the agent never runs in a mode where it approves itself: every request reaches the policy, which denies it.
  if (opts.unattended && opts.selection.level !== "ask") opts = { ...opts, selection: { ...opts.selection, level: "ask" } }
  const d = resolve(deps)
  const reg = registry()
  const key = keyOf(ref)
  let s = reg.sessions.get(key)
  if (s?.live) return { ok: false, status: 409, message: BUSY_MESSAGE }
  if (!reg.places.has(key) && !hasRoom(ref)) return { ok: false, status: 429, message: FULL_MESSAGE }
  if (s && !reusable(s, opts.selection, opts.unattended, d, opts.team)) {
    await closeSession(s)
    s = undefined
  }
  const answerId = opts.answerId ?? d.newId()
  const message = opts.message ?? turn.text
  let resolveDone!: (a: AssistantTurn) => void
  const done = new Promise<AssistantTurn>((r) => (resolveDone = r))
  const live: Live = { turn, answerId, text: "", shown: "", steps: [], cards: [], activity: "thinking", startedAt: d.now().toISOString(), unattended: opts.unattended, stopping: null, finishing: false, closeAfter: false, resolve: resolveDone }

  if (s) {
    s.live = live
    s.lastUsed = d.now().getTime()
    s.d = d
    armIdle(s)
    s.driver.send(message)
    return { ok: true, done }
  }

  const driver = d.driverFor(opts.selection.agentId)
  const at = d.now().getTime()
  const session: Session = { key, ref, selection: opts.selection, driver: driver ?? NO_DRIVER, setup: null, root: "", companyRoot: "", tainted: false, contextIds: new Set(), unattended: opts.unattended, ...(opts.team ? { team: opts.team } : {}), createdAt: at, lastUsed: at, live, carded: new Set(), cancelIdle: () => {}, closed: false, d }
  if (!driver) {
    // Not an agent that can chat: one failed turn, no session kept.
    session.closed = true
    const answer: AssistantTurn = { v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "failed", text: "", sources: [], cards: [], failure: withFixes(opts.selection.agentId, chatFailure("unsupported", labelOf(opts.selection.agentId))), executorId: opts.selection.agentId, at: d.now().toISOString() }
    await d.appendTurn(ref, answer).catch(() => {})
    emit(key, { type: "end", answer })
    return { ok: true, done: Promise.resolve(answer) }
  }
  // Reserved before anything is awaited, so two messages can never start two sessions for one chat.
  reg.sessions.set(key, session)
  if (!reg.listening) {
    reg.listening = true
    // Next's SIGTERM cleanup, an update's restart and Linux's `trap kill` all end in process.exit.
    process.on("exit", closeAll)
  }
  driver.onEvent((e) => void onEngineEvent(session, e))
  armIdle(session)
  try {
    const setup = await d.setup(ref, turn.id, message, opts.selection, opts.unattended || opts.team !== undefined)
    session.setup = setup
    session.root = await realpath(setup.cwd).catch(() => setup.cwd)
    session.companyRoot = await realpath(setup.agent.rootPath).catch(() => setup.agent.rootPath)
    session.tainted = setup.seed.tainted
    session.contextIds = new Set(setup.contextIds ?? [])
    // Closed while it was starting (stopped, evicted, or the app moved on): nothing ran, and its tools go too.
    if (session.closed) {
      await setup.close().catch(() => {})
      return { ok: true, done }
    }
    await driver.start({ system: setup.seed.system, selection: opts.selection, cwd: setup.cwd, keyPaths: setup.keyPaths, ...(opts.unattended ? { unattended: true } : {}), ...(opts.team === "plan" || opts.team === "check" ? { readOnly: true as const } : {}), ...(setup.mcp ? { mcp: setup.mcp } : {}), supportsEffort: Boolean(opts.selection.effort) })
    if (live.stopping) {
      // Stop pressed while the session was starting: nothing is sent.
      await finishAnswer(session, { type: "done", stop: "stopped" })
      return { ok: true, done }
    }
    driver.send(setup.seed.firstMessage)
  } catch (err) {
    await finishAnswer(session, { type: "done", stop: "failed", error: `Couldn't start the assistant: ${err instanceof Error ? err.message : String(err)}`, exited: true })
  }
  return { ok: true, done }
}

const NO_DRIVER: Driver = { start: async () => {}, send: () => {}, answer: () => {}, stop: () => {}, close: () => {}, onEvent: () => {} }

/** Live events for one chat: a snapshot first (the live answer, or null), then everything as it happens. Unsubscribing never stops an answer. */
export function subscribe(ref: ChatRef, listener: Listener, deps: { dataDir?: string } = {}): () => void {
  const reg = registry()
  const key = keyOf(ref)
  const set = reg.listeners.get(key) ?? new Set<Listener>()
  reg.listeners.set(key, set)
  set.add(listener)
  try {
    const started = reg.answering.get(key)
    // Saved but its session isn't up yet (choosing the model, reading the company): already an answer in progress.
    const starting: LiveAnswer | null = started ? { turn: started.turn, turnId: started.turn.id, text: "", steps: [], cards: [], agentId: "", model: "", activity: "thinking", startedAt: started.at } : null
    listener({ type: "snapshot", live: snapshotOf(reg.sessions.get(key)) ?? starting })
  } catch {
    // Its own problem.
  }
  // The page empties its queue on a snapshot, so only a queue with something in it is sent.
  void withQueue(ref, deps, (q) => q, (items) => {
    if (items.length === 0 || !set.has(listener)) return
    try {
      listener({ type: "queue", items })
    } catch {
      // As above.
    }
  }).catch(() => {})
  return () => {
    set.delete(listener)
    if (set.size === 0 && reg.listeners.get(key) === set) reg.listeners.delete(key)
  }
}

/** The person's answer to a permission card. 404: no such card in this chat's live answer. 409: already answered or expired. */
export function answerPermission(ref: ChatRef, requestId: string, allow: boolean): { ok: true } | { ok: false; status: 404 | 409 } {
  const s = registry().sessions.get(keyOf(ref))
  const live = s?.live
  const i = live ? live.cards.findIndex((c) => c.kind === "permission" && c.requestId === requestId) : -1
  if (!s || !live || i === -1) return { ok: false, status: s?.carded.has(requestId) ? 409 : 404 }
  const card = live.cards[i] as Extract<ChatCard, { kind: "permission" }>
  if (card.outcome !== "pending") return { ok: false, status: 409 }
  const settled: ChatCard = { ...card, outcome: allow ? "allowed" : "denied" }
  live.cards[i] = settled
  s.driver.answer(requestId, allow, allow ? undefined : DENY_MESSAGE.person)
  armIdle(s)
  emit(s.key, { type: "card", card: settled })
  if (!allow) {
    const step = live.steps.find((x) => x.id === card.stepId)
    if (step) {
      const denied: Step = { ...step, status: "denied", endedAt: s.d.now().toISOString() }
      upsertStep(live, denied)
      emit(s.key, { type: "step", step: denied })
    }
  }
  setActivity(s, live, settledActivity(live))
  return { ok: true }
}

/** Stop: the answer ends and is saved as stopped. The session stays for the next message. */
export function stopAnswer(ref: ChatRef): void {
  const key = keyOf(ref)
  registry().oneOffs.get(key)?.stop()
  const s = registry().sessions.get(key)
  if (!s?.live) return
  s.live.stopping ??= "stopped"
  s.driver.stop()
}

/** Each message's newest answer: a settled card is a second record of the same one. */
const latestAnswers = (turns: ChatTurn[]): AssistantTurn[] => [...new Map(turns.flatMap((t) => (t.role === "assistant" ? [[t.replyTo, t] as const] : []))).values()]
const openGates = (answers: AssistantTurn[]) => answers.flatMap((t) => t.cards).flatMap((c) => (c.kind === "gate" && c.outcome === "pending" ? [c] : []))

/** What waits for the person: the tray, this chat's open Approve cards, and the company's other chats with the red dot. */
async function waitingFor(d: Required<Pick<EngineDeps, "readTurns" | "dataDir">>, agent: Agent, ref: ChatRef): Promise<Waiting> {
  const [tray, turns, states] = await Promise.all([countWaitingApprovals(agent), d.readTurns(ref), chatStates({ dataDir: d.dataDir })])
  const others = Object.entries(states[ref.companyId] ?? {}).filter(([chatId, state]) => state === "asking" && chatId !== ref.chatId)
  return { tray, cards: openGates(latestAnswers(turns)).length, chats: others.length }
}

/** A gate card's answer. Approve settles it and sends the approval as the next message; Not now only settles it. */
export async function settleGate(ref: ChatRef, cardId: string, approve: boolean, deps: EngineDeps = {}): Promise<{ ok: true } | { ok: false; status: 404 | 409; message?: string }> {
  const d = resolve(deps)
  if (!isChatRef(ref) || typeof cardId !== "string") return { ok: false, status: 404 }
  const turns = await d.readTurns(ref).catch(() => [] as ChatTurn[])
  const latest = latestAnswers(turns)
  const owner = latest.find((t) => t.cards.some((c) => c.kind === "gate" && c.id === cardId))
  const card = owner?.cards.find((c): c is Extract<ChatCard, { kind: "gate" }> => c.kind === "gate" && c.id === cardId)
  if (!owner || !card) return { ok: false, status: 404 }
  if (card.outcome !== "pending") return { ok: false, status: 409 }
  const withOutcome = (outcome: "pending" | "approved" | "not-now"): AssistantTurn => ({ ...owner, cards: owner.cards.map((c) => (c.kind === "gate" && c.id === cardId ? { ...c, outcome } : c)) })
  // Settled first, so a fresh session's transcript already reads it as approved.
  await d.appendTurn(ref, withOutcome(approve ? "approved" : "not-now"))
  if (!approve) {
    if (openGates(latest).every((c) => c.id === cardId)) await clearChatAsking(ref, { dataDir: d.dataDir }).catch(() => {})
    return { ok: true }
  }
  const started = await startChat({ companyId: ref.companyId, chatId: ref.chatId, turnId: d.newId(), text: gateApprovalMessage(card) }, deps)
  if (started.ok) return { ok: true }
  // Nothing was sent (another answer holds the chat): the card goes back to waiting.
  await d.appendTurn(ref, withOutcome("pending")).catch(() => {})
  return { ok: false, status: 409, message: started.message }
}

/** App quit: every child is killed, and an answer with anything to show is kept as stopped. Synchronous: it runs in `exit`. */
export function closeAll(): void {
  const reg = registry()
  for (const s of reg.sessions.values()) {
    s.closed = true
    s.cancelIdle()
    s.driver.close()
    const live = s.live
    // An answer whose turn is already being saved is complete: never marked stopped. One with nothing shown yet reads as interrupted.
    if (live && !live.finishing && (live.shown || live.steps.length > 0)) {
      const sel = s.selection
      appendTurnSync(
        s.ref,
        {
          v: 1,
          id: live.answerId,
          role: "assistant",
          replyTo: live.turn.id,
          status: "stopped",
          ...savedText(live.shown),
          sources: [],
          cards: expired(live.cards),
          executorId: sel.agentId,
          at: s.d.now().toISOString(),
          startedAt: live.startedAt,
          ...(sel.model ? { model: sel.model } : {}),
          ...(sel.effort ? { effort: sel.effort } : {}),
          level: sel.level,
          ...(live.steps.length > 0 ? { steps: live.steps } : {}),
          ...(live.unattended ? { unattended: true as const } : {}),
          ...(s.tainted ? { tainted: true as const } : {}),
        },
        { dataDir: s.d.dataDir }
      )
    }
    // Its waiters (the chat's lock among them) are let go with what was kept; one already being saved finishes itself.
    if (live && !live.finishing) live.resolve({ v: 1, id: live.answerId, role: "assistant", replyTo: live.turn.id, status: "stopped", ...savedText(live.shown), sources: [], cards: expired(live.cards), executorId: s.selection.agentId, at: s.d.now().toISOString() })
    // ponytail: a session's MCP config file is removed asynchronously, which `exit` can't wait for; it is 0600 and its relay pass dies with the process.
  }
  reg.sessions.clear()
  for (const driver of reg.oneOffs.values()) driver.close()
  reg.oneOffs.clear()
}

export function _resetForTests(): void {
  const reg = registry()
  for (const s of reg.sessions.values()) {
    s.closed = true
    s.cancelIdle()
    s.driver.close()
  }
  reg.sessions.clear()
  reg.listeners.clear()
  reg.oneOffs.clear()
  reg.places.clear()
  reg.answering.clear()
  reg.sendNow.clear()
  reg.flushing.clear()
}

// ---------- the front door ----------

export type ChatStart = { ok: true; turn: UserTurn; done: Promise<AssistantTurn> } | { ok: false; status: number; message: string }
const refuse = (status: number, message: string): ChatStart => ({ ok: false, status, message })

/** The chat's selection, for callers outside this file. */
export const selectionFor = (ref: ChatRef, deps: EngineDeps = {}): Promise<Selection> => chatSelection(resolve(deps), ref)

/** Closes the chat's session, if it has one. */
export async function endSession(ref: ChatRef): Promise<void> {
  const s = registry().sessions.get(keyOf(ref))
  if (s) await closeSession(s)
}

/** The chat's setup changed: its session starts again from the new one at the next message. A live answer is never stopped. */
export async function refreshSession(ref: ChatRef): Promise<void> {
  const s = registry().sessions.get(keyOf(ref))
  if (s?.live) s.stale = true
  else if (s) await closeSession(s)
}

/** Something every chat of this company was told has changed (an app was switched on or off for its assistant). */
export async function refreshCompany(companyId: string): Promise<void> {
  const open = [...registry().sessions.values()].filter((s) => s.ref.companyId === companyId)
  await Promise.all(open.map((s) => refreshSession(s.ref)))
}

/** Is an answer being written here, from the moment its message is saved until the answer is? */
export const isAnswering = (ref: ChatRef): boolean => registry().answering.has(keyOf(ref))

/**
 * What each busy chat is doing, by `<company>/<chat>`: working from the moment its message is accepted, asking while a
 * card waits for Allow. A team's turns run in hidden chats, so they count for the chat the team was started in, which
 * asks whenever its team has stopped to wait for the person. In memory only; chat-status.ts adds what is on disk.
 */
export function liveStates(): Map<string, ChatSignal> {
  const { places, sessions } = registry()
  const waiting = (key: string) => sessions.get(key)?.live?.activity === "waiting"
  const out = new Map<string, ChatSignal>()
  for (const key of places) out.set(key, waiting(key) ? "asking" : "working")
  for (const c of teamRegistry().controllers.values()) {
    if (c.chatId) out.set(`${c.companyId}/${c.chatId}`, c.running && !waiting(`${c.companyId}/${c.activeChatId}`) ? "working" : "asking")
  }
  return out
}

/** What the chat is saying right now, or null. */
export const liveSnapshot = (ref: ChatRef): LiveAnswer | null => snapshotOf(registry().sessions.get(keyOf(ref)))

/** The chat's selection: its own choice, the company's chat default, or the first agent installed. */
async function chatSelection(d: Deps, ref: ChatRef): Promise<Selection> {
  const catalogs = await d.catalogs().catch(() => [])
  const rootPath = (await d.agents().catch(() => [])).find((a) => a.id === ref.companyId)?.rootPath
  return (await readSelection(ref, catalogs, { dataDir: d.dataDir, rootPath, readClaudeDefaultLevel: d.readClaudeDefaultLevel }))?.selection ?? FALLBACK_SELECTION
}

/**
 * One message in, one answer. Everything that can refuse does so BEFORE the message is saved, with a status
 * and one plain sentence, so the text goes back in the box. After that the message is saved first, the answer
 * is written under a per-chat lock that also spans send-later, and the answer is saved however it ends.
 */
export async function startChat(
  /** `resend`: send-later's, never the route's. `unattended`: a routine or send-later; nobody is there to approve. */
  input: { companyId: string; chatId: unknown; turnId: unknown; text: unknown; answerId?: unknown; request?: unknown; replyTo?: unknown; resend?: boolean; unattended?: boolean },
  deps: EngineDeps = {}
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
  // A team holds this company: a person's turn could change files the run then calls its own. A routine is
  // unattended (it changes nothing) and a team role turn goes straight to sendMessage, so neither stops here.
  if (!input.unattended && teamWorkingIn(agent.id)) return refuse(409, TEAM_WORKING)
  const ref: ChatRef = { companyId: agent.id, chatId: input.chatId }
  if (!hasRoom(ref)) return refuse(429, FULL_MESSAGE)
  // Held in the same breath as the check: chats started together would otherwise each count all the others and give up.
  const { places } = registry()
  const key = keyOf(ref)
  const held = !places.has(key)
  places.add(key)
  const leave = () => void (held && places.delete(key))
  const started = await begin(d, agent, ref, { ...input, turnId: input.turnId, text, answerId }, deps, leave).catch((): ChatStart => refuse(500, UNSAVED))
  if (!started.ok) leave()
  return started
}

const UNSAVED = "Couldn't save your message, so nothing was sent. Try again."

/** The rest of startChat, with a place held. `leave` gives it back once the answer is saved; a refusal's is given back above. */
async function begin(
  d: Deps,
  agent: Agent,
  ref: ChatRef,
  input: { turnId: string; text: string; answerId: string; request?: unknown; replyTo?: unknown; resend?: boolean; unattended?: boolean },
  deps: EngineDeps,
  leave: () => void
): Promise<ChatStart> {
  const { text, answerId } = input
  const convo = { dataDir: d.dataDir }
  const lock = chatLockFile(ref, convo)
  try {
    await ensureChatDir(ref, convo)
    if (!(await acquireLock(lock))) return refuse(409, LOCK_MESSAGE)
  } catch {
    return refuse(500, UNSAVED)
  }

  let turn: UserTurn
  let history: ChatTurn[]
  let saved = false
  // "Summarize earlier messages": saved only with its finished summary, so a failure leaves the chat as it was.
  const compact = input.request === "compact"
  try {
    // ponytail: one full read per message; index the latest summary's offset if a real chat ever makes this measurable.
    const earlier = await d.readTurns(ref)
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
    // Try again: the same message, never a second copy. A request is the app's, kept only where the company can
    // hold what it makes (command-set); a summary is any chat's.
    const request = compact ? ({ request: "compact" } as const) : input.request === "skill" && agent.kind === "command-set" ? ({ request: "skill" } as const) : {}
    saved = existing !== undefined
    // A reply names a card; one that isn't a card id is ignored, never a refusal.
    const replyTo = typeof input.replyTo === "string" && CARD_ID.test(input.replyTo) && !compact ? { replyTo: input.replyTo } : {}
    turn = existing ?? { v: 1, id: input.turnId, role: "user", text: compact ? COMPACT_MESSAGE : text, at: d.now().toISOString(), ...request, ...replyTo }
    if (!existing && !compact) await d.appendTurn(ref, turn)
    // Whatever the chat asked, this is the person's reply to it.
    if (!compact) await clearChatAsking(ref, convo).catch(() => {})
    history = withoutTurn(earlier, turn.id)
  } catch {
    await releaseLock(lock)
    return refuse(500, UNSAVED)
  }

  const key = keyOf(ref)
  if (!compact) registry().answering.set(key, { turn, at: d.now().toISOString() })
  emit(key, { type: "start", turn })
  const done = (compact ? summarize(d, agent, ref, turn, saved, answerId, history) : answer(d, agent, ref, turn, answerId, input.unattended === true))
    .catch(async () => {
      const fallback: AssistantTurn = { v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "failed", text: "", sources: [], cards: [], failure: chatFailure("other", "The AI"), executorId: "unknown", at: d.now().toISOString() }
      // A failed summary is never recorded: the chat stays as it was.
      if (!compact) await d.appendTurn(ref, fallback).catch(() => {})
      emit(keyOf(ref), { type: "end", answer: fallback })
      return fallback
    })
    .then(async (saved) => {
      // Before the chat stops counting as working, so its mark goes from one to the other. A question isn't marked
      // while the chat is open somewhere: the person is reading it.
      const kind = compact ? null : askingOf(saved)
      if (kind === "approval" || (kind === "question" && !registry().listeners.get(key)?.size)) await markChatAsking(ref, kind, convo).catch(() => {})
      return saved
    })
    .finally(() => {
      registry().answering.delete(key)
      leave()
      return releaseLock(lock)
    })
  void done.then((a) => (a.status === "finished" || registry().sendNow.has(key) ? flushQueue(ref, deps) : undefined)).catch(() => {})
  return { ok: true, turn, done }
}

// ---------- the queue: messages typed while an answer is being written ----------

const announceQueue = (ref: ChatRef) => (items: QueuedMessage[]) => emit(keyOf(ref), { type: "queue", items })

/**
 * Sends the first queued message, if the chat is free. Each finished answer calls this, so the queue empties one
 * answer at a time. After a stopped or failed answer it waits: Stop means stop, and a failure (no usage left, signed
 * out) would only fail again for every message in it. A refusal leaves the message where it is.
 */
async function flushQueue(ref: ChatRef, deps: EngineDeps): Promise<void> {
  const reg = registry()
  const key = keyOf(ref)
  if (reg.flushing.has(key)) return void reg.flushing.set(key, true)
  reg.flushing.set(key, false)
  try {
    const [next] = await withQueue(ref, deps, (q) => q)
    reg.sendNow.delete(key)
    if (!next) return
    const started = await startChat({ companyId: ref.companyId, chatId: ref.chatId, turnId: next.id, text: next.text, ...(next.replyTo ? { replyTo: next.replyTo } : {}) }, deps)
    if (started.ok) await withQueue(ref, deps, (q) => q.filter((m) => m.id !== next.id), announceQueue(ref))
  } finally {
    const again = reg.flushing.get(key)
    reg.flushing.delete(key)
    // An answer that ended before its own message had left the queue still sends the next one.
    if (again) await flushQueue(ref, deps)
  }
}

type QueueResult = { ok: true; items: QueuedMessage[] } | { ok: false; status: number; message: string }

/** Adds a message to the chat's queue. If the answer ended while it was on its way, it is sent at once. */
export async function queueMessage(ref: ChatRef, input: { id: unknown; text: unknown; replyTo?: unknown }, deps: EngineDeps = {}): Promise<QueueResult> {
  const no = (status: number, message: string): QueueResult => ({ ok: false, status, message })
  const text = typeof input.text === "string" ? input.text.trim() : ""
  if (typeof input.id !== "string" || !TURN_ID.test(input.id)) return no(400, "That message couldn't be queued, so try again.")
  if (!text) return no(400, "There's nothing to send yet.")
  if (text.length > MAX_MESSAGE_LENGTH) return no(400, `That's too long to send in one message (${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters at most), so it's still in the box.`)
  if (text.includes("\0")) return no(400, "That message has a character that can't be sent, so it's still in the box.")
  if (!(await resolve(deps).agents()).some((a) => a.id === ref.companyId)) return no(404, "I can't find that company.")
  const item: QueuedMessage = { id: input.id, text, ...(typeof input.replyTo === "string" && CARD_ID.test(input.replyTo) ? { replyTo: input.replyTo } : {}) }
  let full = false
  await ensureChatDir(ref, { dataDir: deps.dataDir })
  const items = await withQueue(
    ref,
    deps,
    (q) => {
      if (q.some((m) => m.id === item.id)) return q
      full = q.length >= QUEUE_MAX
      return full ? q : [...q, item]
    },
    announceQueue(ref)
  )
  if (full) return no(409, `${QUEUE_MAX} messages are already waiting, so that one is still in the box.`)
  if (!registry().answering.has(keyOf(ref))) void flushQueue(ref, deps).catch(() => {})
  return { ok: true, items }
}

/** Takes a queued message back. One already sent is simply not there. */
export async function unqueueMessage(ref: ChatRef, id: string, deps: EngineDeps = {}): Promise<QueueResult> {
  return { ok: true, items: await withQueue(ref, deps, (q) => (q.some((m) => m.id === id) ? q.filter((m) => m.id !== id) : q), announceQueue(ref)) }
}

/** Send now: the message goes to the front, and the answer in progress is stopped to make room. Its session, and all it knows, stays. */
export async function sendQueuedNow(ref: ChatRef, id: string, deps: EngineDeps = {}): Promise<QueueResult> {
  let found = false
  const items = await withQueue(
    ref,
    deps,
    (q) => {
      const item = q.find((m) => m.id === id)
      found = item !== undefined
      return item ? [item, ...q.filter((m) => m !== item)] : q
    },
    announceQueue(ref)
  )
  if (!found) return { ok: false, status: 404, message: "That message isn't waiting any more." }
  const reg = registry()
  if (reg.answering.has(keyOf(ref))) {
    reg.sendNow.add(keyOf(ref))
    stopAnswer(ref)
  } else await flushQueue(ref, deps)
  return { ok: true, items }
}

/**
 * What the person did to earlier answers since the AI last heard, by reference only. The chat lock is held, and the
 * marks lock is taken inside it (never the reverse). Reactions are read here, once: they are cleared as they are taken.
 * ponytail: cleared before the send is known to succeed, so a failed send loses the reaction hint (the reaction
 * itself stays on the card). Upgrade path: push the taken entries back into reactedSince when the send fails.
 */
async function referencesFor(d: Deps, agent: Agent, ref: ChatRef, turn: UserTurn, selection: Selection, unattended: boolean): Promise<string[]> {
  const reactions = await takeReactedSince(ref, { dataDir: d.dataDir })
  if (reactions.length === 0 && !turn.replyTo) return []
  const turns = await d.readTurns(ref).catch((): ChatTurn[] => [])
  const s = registry().sessions.get(keyOf(ref))
  // A live session has seen what it has seen; a new one will be seeded from the same selection of history.
  const seen = s && reusable(s, selection, unattended, d) ? s.contextIds : new Set(seededAnswerIds(withoutTurn(turns, turn.id), (await d.readPersona(agent.rootPath).catch(() => null))?.userName || "The person"))
  return referenceLines({ reactions, ...(turn.replyTo ? { replyTo: turn.replyTo } : {}), turns, inContext: (id) => seen.has(id) })
}

async function answer(d: Deps, agent: Agent, ref: ChatRef, turn: UserTurn, answerId: string, unattended: boolean): Promise<AssistantTurn> {
  const selection = await chatSelection(d, ref)
  // `/name` and `@file` are written out here, so every AI gets the same message (mentions.ts).
  const expanded = await d.expandMentions(turn.text, agent.rootPath).catch(() => ({ message: turn.text, slash: false }))
  // "What's waiting for my OK?" has an exact answer on disk: no AI, no tokens. A request (the skill-request flag) and a `/command` always go to the AI.
  const local = turn.request || expanded.slash ? null : await d.answerLocally(turn.text, agent, ref).catch(() => null)
  if (local) {
    const a: AssistantTurn = { v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "finished", text: local, sources: [], cards: [], executorId: selection.agentId, at: d.now().toISOString(), local: true }
    await d.appendTurn(ref, a).catch(() => {})
    emit(keyOf(ref), { type: "end", answer: a })
    return a
  }
  let message = expanded.message
  if (turn.request === "skill") {
    const persona = await d.readPersona(agent.rootPath).catch(() => null)
    message = `${message}\n\n${skillDraftSection(persona?.userName || "the person")}`
  }
  const lines = await referencesFor(d, agent, ref, turn, selection, unattended)
  if (lines.length > 0) message = [...lines, message].join("\n\n")
  const sent = await sendMessage(ref, turn, { selection, unattended, message, answerId }, d)
  if (sent.ok) {
    const a = await sent.done
    registry().sessions.get(keyOf(ref))?.contextIds.add(a.id)
    return a
  }
  const failed: AssistantTurn = { v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "failed", text: "", sources: [], cards: [], failure: { ...chatFailure("other", labelOf(selection.agentId)), message: sent.message }, executorId: selection.agentId, at: d.now().toISOString() }
  await d.appendTurn(ref, failed).catch(() => {})
  emit(keyOf(ref), { type: "end", answer: failed })
  return failed
}

/**
 * "Summarize earlier messages": the chat's agent writes a summary of the conversation since the last one, as a
 * one-off run with no tools. Only a finished summary is recorded, as the request turn and its answer; a failed
 * or stopped one is shown and never saved, so the chat is unchanged. The chat's live session is then closed, so
 * the next message starts from the summary. Nothing in a summary becomes a card.
 */
async function summarize(d: Deps, agent: Agent, ref: ChatRef, turn: UserTurn, saved: boolean, answerId: string, history: ChatTurn[]): Promise<AssistantTurn> {
  const key = keyOf(ref)
  const selection = await chatSelection(d, ref)
  const label = labelOf(selection.agentId)
  const at = () => d.now().toISOString()
  const shownOnly = (a: AssistantTurn) => (emit(key, { type: "end", answer: a }), a)
  const fail = (failure: ClassifiedFailure, text = "") => {
    // The request was never saved, so there is nothing to send later; Try again and Switch AI instead.
    const kept: ClassifiedFailure = { ...failure }
    delete kept.resetAt
    delete kept.resetLabel
    return shownOnly({ v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "failed", text, sources: [], cards: [], failure: withFixes(selection.agentId, kept), executorId: selection.agentId, at: at(), ...(selection.model ? { model: selection.model } : {}) })
  }
  const driver = d.driverFor(selection.agentId)
  if (!driver) return fail(chatFailure("unsupported", label))
  const persona = await d.readPersona(agent.rootPath).catch(() => null)
  const prompt = buildCompactPrompt({ companyName: agent.name, persona, turns: history, nonce: d.newNonce() })
  let raw = ""
  let shown = ""
  const ended = new Promise<Extract<EngineEvent, { type: "done" }>>((settle) =>
    driver.onEvent((e) => {
      if (e.type === "done") return settle(e)
      if (e.type === "permission") return driver.answer(e.request.requestId, false, DENY_MESSAGE.floor)
      if (e.type !== "text") return
      raw += e.delta
      const next = visibleAnswerText(raw)
      if (next !== shown) {
        shown = next
        emit(key, { type: "text", text: next })
      }
      if (raw.length > MAX_ANSWER_CHARS) driver.stop()
    })
  )
  const reg = registry()
  reg.oneOffs.set(key, driver)
  let e: Extract<EngineEvent, { type: "done" }>
  try {
    await driver.start({ system: "", selection, cwd: agent.rootPath, keyPaths: chatKeyPaths(d.runTmpDir), noTools: true, unattended: true, supportsEffort: Boolean(selection.effort) })
    driver.send(prompt)
    e = await ended
  } finally {
    if (reg.oneOffs.get(key) === driver) reg.oneOffs.delete(key)
    driver.close()
  }
  await recordUsage(d, selection.agentId, e.usage)
  if (e.stop === "stopped") return shownOnly({ v: 1, id: answerId, role: "assistant", replyTo: turn.id, status: "stopped", text: "", sources: [], cards: [], executorId: selection.agentId, at: at() })
  if (raw.length > MAX_ANSWER_CHARS) return fail(chatFailure("other", label, { detail: `The summary ran past ${MAX_ANSWER_CHARS.toLocaleString("en-US")} characters, so it was stopped.` }))
  if (e.stop === "failed" || !shown) {
    return fail(e.errorCode === "ENOENT" ? chatFailure("not-installed", label, { detail: e.error }) : classifyAssistantFailure(e.error ?? "", label, d.now()))
  }
  // The summary carries the taint of what it summarized.
  const { summary: previous, after } = sinceLastSummary(history)
  const tainted = chatHadOutsideText(previous ? [previous, ...after] : after)
  const summary: AssistantTurn = {
    v: 1,
    id: answerId,
    role: "assistant",
    replyTo: turn.id,
    status: "finished",
    text: shown.slice(0, SUMMARY_MAX_CHARS),
    sources: [],
    cards: [],
    executorId: selection.agentId,
    at: at(),
    ...(selection.model ? { model: selection.model } : {}),
    ...(Array.isArray(e.usage) && e.usage.length > 0 ? { usage: e.usage } : {}),
    ...(tainted ? { tainted: true as const } : {}),
  }
  try {
    if (!saved) await d.appendTurn(ref, turn)
    await d.appendTurn(ref, summary)
  } catch {
    return fail(chatFailure("other", label, { detail: "Couldn't save the summary." }))
  }
  // The next message starts a fresh session from the summary.
  const live = reg.sessions.get(key)
  if (live) await closeSession(live)
  return shownOnly(summary)
}
