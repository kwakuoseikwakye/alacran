import type { ActionProposal } from "@/lib/assistant/action-envelope"
import type { ClassifiedFailure } from "@/lib/assistant/clean-stderr"
import type { CompanyMemory, ProposalView } from "@/lib/memory-core/proposals"
import { isUnfilled } from "@/lib/memory-core/unfilled"
import type { GateRow, Level, Step } from "@/lib/chat-engine/types"

/**
 * The Home chat's conversation as data: what is stored, how it reads back, and
 * how the page's state moves. Isomorphic and pure — the server writes these
 * shapes and the browser renders them, so neither can drift from the other.
 */

export type UserTurn = {
  v: 1
  id: string
  role: "user"
  text: string
  at: string
  /** Sent by a routine (lib/routines/run.ts), not typed: the chat is titled by the routine's name. */
  routine?: { id: string; name: string }
  /**
   * "Make a skill from this chat": the app asked for a draft. Stored, so Try again and send-later ask again.
   * "Summarize earlier messages" (compact): saved only together with its finished summary, which is then the
   * AI's context for everything before it (sinceLastSummary).
   */
  request?: "skill" | "compact"
  /** The card (`<answer id>#<index>`) this message replies to. Not an AssistantTurn's `replyTo`, which is a message id. */
  replyTo?: string
  /** The team run (lib/team/runner.ts) this message started: its id. */
  team?: string
}

/** What the "Make a skill from this chat" button sends, as the person's message. */
export const MAKE_SKILL_MESSAGE = "Make a skill from this chat."
/** What Continue sends after an answer that was cut off: the session still knows what it did, or the seed says so. */
export const CONTINUE_MESSAGE = "Continue from where you stopped. Check what is already done and don't repeat it."
/** What "Summarize earlier messages" sends, as the person's message. */
export const COMPACT_MESSAGE = "Summarize earlier messages."
/** Where a summary sits in the chat, and what is announced when one is made. */
export const SUMMARIZED_NOTE = "Earlier messages were summarized for the assistant."
export type AnswerStatus = "finished" | "stopped" | "failed"
export type SourceChip = { path: string; name: string; date?: string }
export type ChatFailure = ClassifiedFailure & {
  /** A verified installer exists for this AI (Connected tools' InstallButton). */
  installId?: string
  /** This AI has a verified sign-in command. */
  canSignIn?: boolean
}
export type ChatCard =
  | { kind: "fact"; proposal: ProposalView }
  | { kind: "job"; proposal: ActionProposal; /** Decided by the app, never the model. */ outside?: true }
  | { kind: "note"; text: string }
  /** A tool action the assistant drafted: its card (from the app's store, never this turn) waits for the person's OK; nothing has run. */
  | { kind: "action"; actionId: string; summary: string; outside?: true }
  /** A step the agent asked to take; it waits for the person while the session lives, and is `expired` once it ends. */
  | { kind: "permission"; requestId: string; stepId: string; verb: string; target: string; outcome: "pending" | "allowed" | "denied" | "expired" }
  /** The agent stopped at a gate row (lib/chat-engine/gate.ts): nothing happens until Approve sends the next message. */
  | { kind: "gate"; id: string; row: GateRow; title: string; draft: string; next: string; outcome: "pending" | "approved" | "not-now" }
export type AssistantTurn = {
  v: 1
  id: string
  role: "assistant"
  replyTo: string
  status: AnswerStatus
  text: string
  /** Offsets in `text` where the answer splits into cards (where a tool step fell between two runs of text). */
  breaks?: number[]
  sources: SourceChip[]
  cards: ChatCard[]
  failure?: ChatFailure
  executorId: string
  at: string
  /** When the AI started on it, so "Worked for" measures the work: `at` is when it was saved, which can be much later. */
  startedAt?: string
  /** Answered from the company's own records, with no AI. */
  local?: boolean
  /** Decided by the app: this answer may have read text written outside the company (a tool's output, an outside folder). */
  tainted?: true
  usage?: unknown
  /** The model the chat chose for this answer; absent is the AI's own default. */
  model?: string
  /** What the agent did while answering (chat engine), in order. */
  steps?: Step[]
  effort?: string
  /** The approval level the answer ran at. */
  level?: Level
  /** A routine or a send-later turn: nobody was there, so every request was denied. */
  unattended?: true
}
export type ChatTurn = UserTurn | AssistantTurn

/** What the marks beside a chat's name say: an answer is being written, or the chat is waiting for the person. */
export type ChatSignal = "working" | "asking"
/** Company id, then chat id. A chat that is doing neither is not there. */
export type ChatSignals = Record<string, Record<string, ChatSignal>>

/** The six reactions a card can carry. Here rather than in meta.ts so the client can use them (meta.ts reads files). */
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀", "🙏"] as const
export type Reaction = (typeof REACTIONS)[number]

/** Marks a card break in the LIVE answer text only; saved text uses `breaks` offsets instead. */
export const CARD_BREAK = "\uE000"

/** The live text's cards, split on CARD_BREAK. */
export const splitLive = (text: string): string[] => text.split(CARD_BREAK).map((p) => p.trim()).filter(Boolean)

/** A saved answer's cards: its text cut at `breaks`, each trimmed, none empty. */
export function cardsOf(answer: Pick<AssistantTurn, "text" | "breaks">): string[] {
  const cuts = [0, ...(answer.breaks ?? []), answer.text.length]
  return cuts.slice(1).map((end, i) => answer.text.slice(cuts[i], end).trim()).filter(Boolean)
}

/** Sentinels become "\n\n" (so the text reads as it always did) plus the offset just after each one. */
export function withBreaks(text: string, maxLength: number): { text: string; breaks: number[] } {
  if (!text.includes(CARD_BREAK)) return { text, breaks: [] }
  const parts = splitLive(text)
  const breaks: number[] = []
  let at = 0
  for (const p of parts.slice(0, -1)) {
    at += p.length + 2
    breaks.push(at)
  }
  const joined = parts.join("\n\n")
  return { text: joined, breaks: breaks.filter((b) => b < Math.min(joined.length, maxLength)) }
}

/** The answer being written right now, as a page that (re)attaches sees it. `turnId` is the message it answers. */
export type Activity = "thinking" | "writing" | "step" | "waiting"

/** A message typed while the chat was answering: it is sent, in order, once the answer is done. */
export type QueuedMessage = { id: string; text: string; replyTo?: string }

export type LiveAnswer = { /** The message itself, so a page that never saw it sent can show it. */ turn?: UserTurn; turnId: string; text: string; steps: Step[]; cards: ChatCard[]; agentId: string; model: string; effort?: string; activity: Activity; startedAt: string }

/** What the chat routes stream. `text` is the visible answer so far, never a delta. */
export type ChatEvent =
  | { type: "start"; turn: UserTurn }
  | { type: "text"; text: string }
  | { type: "end"; answer: AssistantTurn }
  /** Sent first on every subscription: the live answer, or null when nothing is being written. */
  | { type: "snapshot"; live: LiveAnswer | null }
  | { type: "step"; step: Step }
  | { type: "card"; card: ChatCard }
  | { type: "activity"; activity: Activity }
  /** Everything still queued in this chat. After a snapshot, and whenever it changes. */
  | { type: "queue"; items: QueuedMessage[] }

/** A client-made id, so Try again can name the message it repeats. */
export const TURN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `<answer id>#<card index>` */
export const CARD_ID = new RegExp(`^${TURN_ID.source.slice(1, -1)}#\\d{1,3}$`, "i")

export function isChatTurn(o: unknown): o is ChatTurn {
  const t = o as ChatTurn
  if (!t || typeof t !== "object" || t.v !== 1 || typeof t.id !== "string" || typeof t.at !== "string" || typeof t.text !== "string") return false
  if (t.role === "user") {
    // A malformed routine tag is dropped, never trusted: it decides a fact's origin and a chat's title.
    const r = t.routine as unknown as { id?: unknown; name?: unknown } | undefined
    if (r !== undefined && (!r || typeof r !== "object" || typeof r.id !== "string" || typeof r.name !== "string")) delete t.routine
    // Only the one request the app knows; anything else is dropped, never acted on.
    if (t.request !== undefined && t.request !== "skill" && t.request !== "compact") delete t.request
    // A reply names a card or nothing; anything else is dropped and the turn kept.
    if (t.replyTo !== undefined && !(typeof t.replyTo === "string" && CARD_ID.test(t.replyTo))) delete t.replyTo
    // A team tag names a run id or nothing: it becomes a path segment when the card loads the run.
    if (t.team !== undefined && !(typeof t.team === "string" && TURN_ID.test(t.team))) delete t.team
    return true
  }
  const ok =
    t.role === "assistant" &&
    typeof t.replyTo === "string" &&
    ["finished", "stopped", "failed"].includes(t.status) &&
    Array.isArray(t.sources) &&
    Array.isArray(t.cards) &&
    typeof t.executorId === "string"
  // A model that isn't a string is dropped, never shown; so are steps that aren't a list.
  if (ok && t.model !== undefined && typeof t.model !== "string") delete t.model
  if (ok && t.steps !== undefined && !Array.isArray(t.steps)) delete t.steps
  if (ok && t.startedAt !== undefined && typeof t.startedAt !== "string") delete t.startedAt
  // Breaks must be strictly ascending positive integers inside the text, or the answer is one card.
  if (ok && t.breaks !== undefined && !(Array.isArray(t.breaks) && t.breaks.every((b, i) => Number.isInteger(b) && b > 0 && b < t.text.length && (i === 0 || b > t.breaks![i - 1])))) delete t.breaks
  return ok
}

export type ThreadEntry = {
  user: UserTurn
  answer: AssistantTurn | null
  /** No answer was ever saved and none is being written: the app closed, crashed or restarted mid-answer. */
  interrupted: boolean
}

/** One entry per message, with its latest answer (Try again adds a newer one). */
export function buildThread(turns: ChatTurn[], answeringTurnId: string | null = null): ThreadEntry[] {
  const latest = new Map<string, AssistantTurn>()
  for (const t of turns) if (t.role === "assistant") latest.set(t.replyTo, t)
  return turns
    .filter((t): t is UserTurn => t.role === "user")
    .map((user) => {
      const answer = latest.get(user.id) ?? null
      return { user, answer, interrupted: answer === null && user.id !== answeringTurnId }
    })
}

/** The finished summary a compact request got, if this entry is one. */
export const summaryOf = (entry: ThreadEntry): AssistantTurn | null =>
  entry.user.request === "compact" && entry.answer?.status === "finished" ? entry.answer : null

/**
 * The latest finished summary and every turn after its request: what the AI is given in place of the
 * turns before it. No summary: every turn.
 */
export function sinceLastSummary(turns: ChatTurn[]): { summary: AssistantTurn | null; after: ChatTurn[] } {
  const latest = new Map<string, AssistantTurn>()
  for (const t of turns) if (t.role === "assistant") latest.set(t.replyTo, t)
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    const answer = t.role === "user" && t.request === "compact" ? latest.get(t.id) : undefined
    if (answer?.status === "finished") return { summary: answer, after: turns.slice(i + 1).filter((x) => !(x.role === "assistant" && x.replyTo === t.id)) }
  }
  return { summary: null, after: turns }
}

/** Add-only by id, kept in time order. While an answer streams the page's own state wins, so a refresh changes nothing. */
export function mergeServerTurns(local: ChatTurn[], server: ChatTurn[], streaming: boolean): ChatTurn[] {
  if (streaming) return local
  const have = new Set(local.map((t) => t.id))
  const added = server.filter((t) => !have.has(t.id))
  if (added.length === 0) return local
  return [...local, ...added].map((t, i) => ({ t, i })).sort((a, b) => (a.t.at < b.t.at ? -1 : a.t.at > b.t.at ? 1 : a.i - b.i)).map((x) => x.t)
}

export type ChatState = {
  turns: ChatTurn[]
  /** The answer being written right now, for the message `turnId`, with its steps and cards so far. */
  live: LiveAnswer | null
  /** Answers that arrived while this page was open: only their job cards can be pressed. */
  liveAnswers: string[]
  /** A message whose answer never arrived because the connection itself failed. */
  dropped: Record<string, ChatFailure>
}

export type ChatAction =
  /** A message this page sent, or one the chat's events say was sent elsewhere (a gate's Approve, another window). */
  | { type: "send"; turn: UserTurn }
  | { type: "retry"; turnId: string }
  | { type: "text"; text: string }
  | { type: "end"; answer: AssistantTurn }
  /** Refused before the message was saved: it leaves the conversation and goes back in the box. */
  | { type: "refused"; turnId: string; unsaved: boolean }
  | { type: "dropped"; turnId: string; failure: ChatFailure }
  | { type: "server"; turns: ChatTurn[] }
  /** What the server is writing right now (reattach): replaces the page's own idea of it. */
  | { type: "snapshot"; live: LiveAnswer | null }
  | { type: "step"; step: Step }
  | { type: "card"; card: ChatCard }
  | { type: "activity"; activity: Activity }

export function initialChatState(turns: ChatTurn[]): ChatState {
  return { turns, live: null, liveAnswers: [], dropped: {} }
}

/** A live answer the page started: who answers is filled in by the server's snapshot. */
const startedLive = (turnId: string): LiveAnswer => ({ turnId, text: "", steps: [], cards: [], agentId: "", model: "", activity: "thinking", startedAt: new Date().toISOString() })

/** Permission cards are keyed by request, gate cards by id; other cards never change once shown. */
const cardKey = (c: ChatCard): string | null => (c.kind === "permission" ? `permission:${c.requestId}` : c.kind === "gate" ? `gate:${c.id}` : null)

function upsert<T>(list: T[], item: T, same: (a: T) => boolean): T[] {
  const i = list.findIndex(same)
  return i === -1 ? [...list, item] : list.map((x, j) => (j === i ? item : x))
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "send":
      return {
        ...state,
        turns: state.turns.some((t) => t.id === action.turn.id) ? state.turns : [...state.turns, action.turn],
        live: state.live?.turnId === action.turn.id ? state.live : startedLive(action.turn.id),
      }
    case "retry": {
      const dropped = { ...state.dropped }
      delete dropped[action.turnId]
      return { ...state, live: startedLive(action.turnId), dropped }
    }
    case "text":
      return state.live ? { ...state, live: { ...state.live, text: action.text } } : state
    case "end":
      return {
        ...state,
        turns: state.turns.some((t) => t.id === action.answer.id) ? state.turns : [...state.turns, action.answer],
        // The next queued message can already be under way: only its own answer ends it.
        live: state.live && state.live.turnId !== action.answer.replyTo ? state.live : null,
        liveAnswers: state.liveAnswers.includes(action.answer.id) ? state.liveAnswers : [...state.liveAnswers, action.answer.id],
      }
    case "refused":
      return {
        ...state,
        live: null,
        turns: action.unsaved ? state.turns.filter((t) => t.id !== action.turnId) : state.turns,
      }
    case "dropped":
      return { ...state, live: null, dropped: { ...state.dropped, [action.turnId]: action.failure } }
    case "server": {
      // While an answer is written only what came before the first message here goes in ("Show earlier messages").
      const first = state.turns[0]
      const turns = mergeServerTurns(state.turns, state.live ? action.turns.filter((t) => first && t.at < first.at) : action.turns, false)
      return turns === state.turns ? state : { ...state, turns }
    }
    case "snapshot": {
      // An older server's snapshot has neither field: thinking, since now.
      const turn = action.live?.turn
      const turns = turn && !state.turns.some((t) => t.id === turn.id) ? [...state.turns, turn] : state.turns
      return { ...state, turns, live: action.live && { ...action.live, activity: action.live.activity ?? "thinking", startedAt: action.live.startedAt ?? new Date().toISOString() } }
    }
    case "activity":
      return state.live ? { ...state, live: { ...state.live, activity: action.activity } } : state
    case "step":
      return state.live ? { ...state, live: { ...state.live, steps: upsert(state.live.steps, action.step, (s) => s.id === action.step.id) } } : state
    case "card": {
      const key = cardKey(action.card)
      if (!key) return state
      // A card already in a saved answer (a gate card settled) changes there; one in the live answer changes there.
      const owner = state.turns.find((t) => t.role === "assistant" && t.cards.some((c) => cardKey(c) === key))
      if (owner) {
        return {
          ...state,
          turns: state.turns.map((t) => (t === owner && t.role === "assistant" ? { ...t, cards: t.cards.map((c) => (cardKey(c) === key ? action.card : c)) } : t)),
        }
      }
      return state.live ? { ...state, live: { ...state.live, cards: upsert(state.live.cards, action.card, (c) => cardKey(c) === key) } } : state
    }
  }
}

/** Complete `data:` frames out of an event-stream buffer, plus what is left over. Malformed frames are skipped. */
export function parseSseFrames(buffer: string): { events: unknown[]; rest: string } {
  const frames = buffer.split("\n\n")
  const rest = frames.pop() ?? ""
  const events: unknown[] = []
  for (const frame of frames) {
    const data = frame
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n")
    if (!data) continue
    try {
      events.push(JSON.parse(data))
    } catch {
      // A frame that isn't JSON is not an event.
    }
  }
  return { events, rest }
}

export type FailureButton = "send-later" | "switch-ai" | "try-again" | "sign-in" | "install" | "details"

/** The one fixing button for each failure (AC32), and Show details only where the cause is unknown. */
export function failureActions(failure: Pick<ChatFailure, "kind" | "resetAt">): FailureButton[] {
  switch (failure.kind) {
    case "out-of-usage":
      return failure.resetAt ? ["send-later", "switch-ai"] : ["try-again", "switch-ai"]
    case "signed-out":
      return ["sign-in"]
    case "not-installed":
      return ["install"]
    case "stopped":
    case "timed-out":
      return ["try-again"]
    case "unsupported":
      return ["switch-ai", "try-again"]
    default:
      return ["try-again", "details"]
  }
}

/**
 * When the request itself fails — no connection, a non-2xx page, a dropped
 * stream, a restarted server. The sentence never carries a status code or
 * "Failed to fetch"; those go only to Show details.
 */
export function describeTransportFailure(input: { status?: number; error?: unknown; dropped?: boolean }): ChatFailure {
  const detail = input.status !== undefined ? `HTTP ${input.status}` : input.error instanceof Error ? input.error.message : input.dropped ? "The answer stream ended early." : String(input.error ?? "")
  return {
    kind: "other",
    message: "That didn't go through. Alacrán lost touch with the answer. Your message is still here.",
    ...(detail ? { detail } : {}),
  }
}

/** Per chat: "new" is the unsent draft of a chat that has no id yet. */
/** The literal `assistant` keeps drafts typed before there was one assistant. */
export const draftKey = (ref: { companyId: string; chatId: string | "new" }) => `alacran.chat.draft.${ref.companyId}.assistant.${ref.chatId}`

const WEEK_MS = 7 * 86_400_000
const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

/**
 * Little prompts computed from what the company holds on disk — never from a
 * browser flag, so a reload or a second window agrees (AC26).
 */
export function chatTips(memory: Pick<CompanyMemory, "facts" | "files">, opts: { canSave: boolean; now: Date }): string[] {
  const described = memory.facts.some((f) => f.field !== "company_summary.name" && !isUnfilled(f.value))
  if (!described) return opts.canSave ? ["Help me describe my business", "What can you help me with?"] : ["What can you help me with?"]
  const recent = memory.files.some((f) => f.date && opts.now.getTime() - dayOf(f.date) <= WEEK_MS)
  return [
    "What do you know about us?",
    ...(opts.canSave ? ["Tell me something new about your business"] : []),
    ...(recent ? ["Summarize my week"] : []),
  ]
}

/** The app answers this one itself, with no AI (lib/assistant/local-answer.ts). */
export const WAITING_QUESTION = "What's waiting for my OK?"

/**
 * An empty chat's suggestions: the waiting question first when something waits,
 * then the tips, at most three. Data the page already has; fewer real
 * suggestions means fewer shown.
 */
export function chatStarters(waiting: number, tips: string[]): string[] {
  return [...(waiting > 0 ? [WAITING_QUESTION] : []), ...tips].slice(0, 3)
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Pricing decision · 12 Oct" — built by hand, not Intl, so the server and the browser render the same text. */
export function chipLabel(chip: SourceChip, now: Date): string {
  const m = chip.date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(chip.date) : null
  if (!m) return chip.name
  const year = Number(m[1]) === now.getUTCFullYear() ? "" : ` ${m[1]}`
  return `${chip.name} · ${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${year}`
}
