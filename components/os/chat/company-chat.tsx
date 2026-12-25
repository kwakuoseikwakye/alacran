"use client"

import { useContext, useEffect, useReducer, useRef, useState } from "react"
import type { ReactNode, Ref } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { BookOpen, Check, Copy, FolderTree, X } from "lucide-react"
import { copyText } from "@/lib/copy-text"
import { Composer } from "@/components/os/composer"
import { ProposalCard } from "@/components/assistant/proposal-card"
import { InstallButton, SignInButton } from "@/components/connect-panel"
import type { InstallableId } from "@/lib/install-tool-impl"
import type { ProposalView } from "@/lib/memory-core/proposals"
import type { QueuedSend } from "@/lib/chat/send-later"
import { cancelChatLater, sendChatLater } from "@/lib/chat/send-later-actions"
import {
  buildThread,
  chatReducer,
  COMPACT_MESSAGE,
  CONTINUE_MESSAGE,
  describeTransportFailure,
  draftKey,
  failureActions,
  cardsOf,
  initialChatState,
  MAKE_SKILL_MESSAGE,
  parseSseFrames,
  splitLive,
  SUMMARIZED_NOTE,
  summaryOf,
  type ChatCard,
  type ChatEvent,
  type ChatFailure,
  type ChatTurn,
  type LiveAnswer,
  type QueuedMessage,
  type Reaction,
  type ThreadEntry,
  type UserTurn,
} from "@/lib/chat/thread"
import { cancelDictation } from "@/lib/desktop-dictation"
import { isReading, readAloud, replyToRead, stopReading, subscribeReading, takeReadNote, type ReadOptions } from "@/lib/voice/reader"
import { sentAt } from "@/lib/chat/sent-at"
import type { Speaker } from "@/lib/voice/settings-impl"
import { DictationButton } from "./dictation-button"
import { AttachButton } from "./attach-button"
import { ToolActionCard, type ToolActionView } from "@/components/os/tool-action-card"
import { ASSISTANT_COLOR } from "@/lib/assistant/basics"
import { SaveCard } from "./save-card"
import { SourceChip } from "./source-chip"
import { DEFAULT_ASSISTANT_LANGUAGE } from "@/lib/assistant/languages"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import type { Level } from "@/lib/chat-engine/types"
import { saveChatSelection } from "@/lib/chat-engine/selection-actions"
import { AiMenuBusy, AiMenuContext, modelLabel, SwitchAiAction } from "./agent-picker"
import { ChatIcon } from "./chat-icon"
import { ChatControls, InTopBar, SummaryNote } from "./chat-controls"
import { StepList } from "./step-list"
import { agentSwitches, AgentSwitch, NewMarker, useNewMarker } from "./turn-dividers"
import { onMention, withMention } from "./files-panel"
import { chatSuggestions } from "@/lib/chat/mention-actions"
import type { ChatSuggestions } from "@/lib/chat/mentions"
import { AdvancedOnly } from "@/components/advanced-only"
import { WorkingLine } from "./working-line"
import { PermissionCard, PROTECTED_PATHS } from "./permission-card"
import { TeamToggle } from "./team-toggle"
import { FAILED, refusalText, TeamRunCard } from "./team-run-card"
import { GateCard } from "./gate-card"
import { QueueStrip } from "./queue-strip"
import { LevelPill } from "./level-pill"
import { ChatAnswerText, ChatCard as MessageCard, forkOutcome, replyingLabel, replyPartLabel } from "./chat-card"
import { goToCard, PinnedStrip, pinnedCards } from "./pinned-strip"
import { getChatMeta, pinCard, reactToCard } from "@/lib/chat/meta-actions"
import { forkChat } from "@/lib/chat/chat-actions"
import type { ChatMeta } from "@/lib/chat/meta"
import { useSmoothText } from "./smooth-text"
import { ChatCompanyContext, UserText } from "./chat-media"
import { attachesPicture } from "@/lib/chat/media"
import { Tip } from "@/components/os/tip"

export { ChatAnswerText }

export { PROTECTED_PATHS }
type PermissionCardData = Extract<ChatCard, { kind: "permission" }>
type GateCardData = Extract<ChatCard, { kind: "gate" }>

export type CompanyChatProps = {
  companyId: string
  /** Who answers, as the person knows it (assistantDisplayName). */
  assistantName: string
  /** "new": no chat yet; its id is made on the first send. */
  chatId: string | "new"
  companyName: string
  greeting: string
  /** The company holds saved facts (command-set): only then do Save cards exist. */
  canSave: boolean
  /** The company profile's AI section; null where nothing may be edited (an external company). */
  aiHref: string | null
  executorId: string
  nowIso: string
  initialTurns: ChatTurn[]
  /** The chat's reactions and pins, read by the page so they show on the first paint. */
  initialMeta?: ChatMeta
  /** Every proposal the core has for this company, so each card shows its real state. */
  proposals: ProposalView[]
  queued: QueuedSend[]
  /** Suggestions for an empty chat (chatStarters): a click fills the box, never sends. */
  tips: string[]
  /** The tool actions the app stored for this company, as cards by id. A turn's action card shows only from here. */
  actions?: Record<string, ToolActionView>
  /** The line under the message bar (ToolsLine), rendered on the server. */
  toolsLine?: ReactNode
  /** From ?draft=: fills the box when nothing is stored for this chat. Never sent on its own. */
  initialDraft?: string
  /** The assistant's opening question while the company file is empty (static, no AI call). */
  openingLine?: string
  /** BCP-47 tag the mic listens in (persona.spokenLanguage). */
  dictationLocale?: string
  /** Replies are read aloud (the Preferences setting). Off when absent. */
  readAloud?: boolean
  speaker?: Speaker
  /** The system voice chosen in Preferences, and the language replies are in. */
  voiceURI?: string
  replyLanguage?: string
  /** More of this chat is saved than the page read: the address that shows all of it. */
  earlierHref?: string
  /** The Skills button in the message box: opens (or, when open, closes) the skills list beside the chat. */
  skillsHref?: string
  skillsOpen?: boolean
  /** The agent and model picker, drawn in the message box (the page renders it inside the menu's provider). */
  agentMenu?: ReactNode
  /** The Files button in the message box: opens (or, when open, closes) the company's folder beside the chat. */
  filesHref?: string
  filesOpen?: boolean
  /** The line under the message box with what is left on every AI agent (UsageStrip), from the page. */
  limitsLine?: ReactNode
}

type Handlers = {
  draft: (value: string) => void
  send: (text: string) => void
  /** While an answer is being written: the message waits its turn. */
  queue?: (text: string) => void
  queuedNow?: (id: string) => void
  queuedEdit?: (item: QueuedMessage) => void
  queuedRemove?: (id: string) => void
  /** Picks a cut-off answer up where it stopped. */
  carryOn?: () => void
  stop: () => void
  retry: (turnId: string, text: string) => void
  sendLater: (turnId: string) => void
  cancelLater: (turnId: string) => void
  refresh: () => void
  scrolled: () => void
  /** A one-line message under the log (the paperclip's refusals). */
  notice: (message: string) => void
  /** "Make a skill from this chat": asks for a draft; the button shows only where this exists. */
  makeSkill?: () => void
  /** "Summarize earlier messages": asks for a summary; the button shows only where this exists. */
  compact?: () => void
  /** Says something once through the chat's live announcement. */
  announce?: (message: string) => void
  /** A permission card's Allow or Deny. */
  permission?: (requestId: string, allow: boolean) => void
  /** A gate card's Approve or Not now. */
  gate?: (card: GateCardData, approve: boolean) => void
  /** The team toggle in the message box: on, Send starts a team run instead of a message. */
  team?: (on: boolean) => void
  /** A team card's read: whether its run still holds the company. */
  teamState?: (runId: string, working: boolean) => void
  /** The message box's Stop while the team works. */
  stopTeam?: (runId: string) => void
  /** A card's menu and smiley, and the pinned strip. */
  reply?: (cardId: string, text: string) => void
  clearReply?: () => void
  react?: (cardId: string, emoji: Reaction) => void
  pin?: (cardId: string) => void
  fork?: (cardId: string) => void
  goToCard?: (cardId: string) => void
}

export type ChatViewProps = {
  companyId: string
  companyName: string
  assistantName: string
  aiHref: string | null
  greeting: string
  canSave: boolean
  executorId: string
  now: Date
  thread: ThreadEntry[]
  /** The answer being written, with its steps and cards so far. */
  live: (Pick<LiveAnswer, "turnId" | "text"> & Partial<LiveAnswer>) | null
  liveAnswers: string[]
  dropped: Record<string, ChatFailure>
  proposals: Record<string, ProposalView>
  queued: Record<string, QueuedSend>
  /** Messages typed while an answer was being written, in the order they will go. */
  upNext?: QueuedMessage[]
  tips: string[]
  actions?: Record<string, ToolActionView>
  toolsLine?: ReactNode
  openingLine?: string
  dictationLocale?: string
  /** A reply is being read aloud: the composer shows "Stop reading". */
  reading?: boolean
  onStopReading?: () => void
  /** Starting dictation stops reading. */
  onDictationStart?: () => void
  draft: string
  notice: string | null
  announcement: string
  logRef?: Ref<HTMLDivElement>
  on: Handlers
  /** The chat's id, or "new": the chat's controls (Summarize, Clear) show only where this is given. */
  chatId?: string
  /** "Show earlier messages" at the top of the log. */
  earlierHref?: string
  skillsHref?: string
  skillsOpen?: boolean
  filesHref?: string
  filesOpen?: boolean
  limitsLine?: ReactNode
  /** What `@` and `/` offer in the message box. Keep it the same function between renders: each new list reads it. */
  suggest?: () => Promise<ChatSuggestions>
  /** The approval level pill, in the message box. */
  level?: ReactNode
  /** The agent and model picker, in the message box. */
  agentMenu?: ReactNode
  /** What the person set the chat up as: an empty chat shows its name and icon. */
  setup?: Pick<ChatMeta, "title" | "icon">
  /** The chat's reactions and pins, once loaded. */
  meta?: ChatMeta | null
  /** The card the next message replies to, with its "Replying to:" line. */
  replyTo?: { cardId: string; label: string } | null
  /** The speaker Preferences chose: automatic read-aloud and a card's Read this aloud both use it. */
  readOptions?: ReadOptions
  /** Team mode is on: the box asks for the work, and Send hands it to a team. */
  teamOn?: boolean
  /** A team run shown in this chat still holds the company (its id): the box says so, with Stop. */
  teamWorking?: string | null
  /** The user turn the "New" line sits above: the first reply the person hadn't seen when they opened the chat. */
  newFrom?: string | null
}

/**
 * The company's chat on Home. Owns the conversation's state; everything it
 * draws comes from ChatView below.
 *
 * Refresh-proof (AC18): the server's turns merge in add-only while nothing is
 * streaming, the draft and every open editor are local state, and the log is
 * never re-keyed, so the 15-second refresh changes none of them.
 */
export function CompanyChat(props: CompanyChatProps) {
  const { companyId, executorId } = props
  const draftChat = props.chatId
  const isNew = props.chatId === "new"
  // A new chat gets its id on the first send (Ruling 7) and keeps it for every send after.
  const chatIdRef = useRef<string | null>(isNew ? null : props.chatId)
  const router = useRouter()
  const [state, dispatch] = useReducer(chatReducer, props.initialTurns, initialChatState)
  const [draft, setDraft] = useState(props.initialDraft ?? "")
  const [notice, setNotice] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState("")
  const [meta, setMeta] = useState<ChatMeta | null>(props.initialMeta ?? null)
  const [replyTo, setReplyTo] = useState<Required<Reply> | null>(null)
  // Counts this page's sends: the "New" line goes once the person writes back.
  const [sends, setSends] = useState(0)
  // Once a mark has come back, the open-time read is older than what is shown and is dropped.
  const markedRef = useRef(false)
  const abortRef = useRef<AbortController | null>(null)
  const stoppedRef = useRef(false)
  // While this page's own send is streaming, that stream carries the answer and the chat's events wait.
  const sendingRef = useRef(false)
  const sendingTurnRef = useRef("")
  // Closes the chat's events while this page's own send streams the same things, and opens them again after. A window
  // shares six connections between everything in it, so side by side each chat may hold only one.
  const pauseRef = useRef<() => void>(() => {})
  const reattachRef = useRef<() => void>(() => {})
  const logRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const readOptions: ReadOptions = { speaker: props.speaker ?? "system", voiceURI: props.voiceURI, language: props.replyLanguage ?? DEFAULT_ASSISTANT_LANGUAGE }

  useEffect(() => {
    dispatch({ type: "server", turns: props.initialTurns })
  }, [props.initialTurns])

  // Text typed and not sent comes back after a reload or another page.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(draftKey({ companyId, chatId: draftChat }))
      if (saved) setDraft(saved)
    } catch {
      // Storage can be off; the box simply starts empty.
    }
  }, [companyId, draftChat])

  // Leaving the page ends only this page's streams: the answer goes on, and coming back reattaches.
  const unmountedRef = useRef(false)
  // The address a new chat is moving itself to. The page is keyed by chat id,
  // so arriving there remounts the same chat and a reply being read keeps
  // going; anywhere else (navigated away mid-replace) is leaving, and stops it.
  // (A ?draft= chat that already had an id keeps its key and never remounts.)
  const replacingRef = useRef<string | null>(null)
  useEffect(() => {
    unmountedRef.current = false
    return () => {
      unmountedRef.current = true
      abortRef.current?.abort()
      // Opening another chat (this one is keyed per chat) or leaving ends the reading.
      if (!movedToOwnAddress(replacingRef.current)) stopReading()
    }
  }, [])

  // Reattach: the chat's live answer (one started before this page opened, or by a gate's Approve) as it happens.
  // A new chat has no events until its first send moves it to its own address.
  useEffect(() => {
    if (isNew) return
    let left = false
    let controller = new AbortController()
    let wake = () => {}
    let paused = false
    const onEvent = (reattached: boolean) => (event: ChatEvent) => {
      if (sendingRef.current) {
        // Anything but the next queued message starting is this page's own answer, which its own stream carries.
        if (event.type !== "start" || event.turn.id === sendingTurnRef.current) return
        sendingRef.current = false
      }
      // It ended while the page was out of touch: the saved answer comes with a fresh read.
      if (reattached && event.type === "snapshot" && !event.live) router.refresh()
      if (event.type === "start") dispatch({ type: "send", turn: event.turn })
      else if (event.type === "end") {
        dispatch({ type: "end", answer: event.answer })
        setAnnouncement(event.answer.failure?.message ?? event.answer.text)
      } else applyLive(event)
    }
    // The answer lives on the server, so a dropped connection (sleep, a restart) is only a page that stopped
    // listening: it listens again, and the snapshot shows where the answer has got to.
    const follow = async () => {
      for (let tries = 0; !left; tries++) {
        controller = new AbortController()
        const opened = Date.now()
        await readEvents(`${chatPath(companyId, props.chatId)}/events`, { signal: controller.signal }, onEvent(tries > 0)).catch(() => {})
        if (left) return
        if (paused) await new Promise<void>((r) => (wake = r))
        if (controller.signal.aborted) continue
        if (Date.now() - opened > 30_000) tries = 0
        await new Promise<void>((r) => {
          wake = r
          setTimeout(r, Math.min(1_000 * 2 ** tries, 15_000))
        })
      }
    }
    pauseRef.current = () => {
      paused = true
      controller.abort()
    }
    reattachRef.current = () => {
      paused = false
      controller.abort()
      wake()
    }
    void follow()
    return () => {
      left = true
      controller.abort()
      wake()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the router is stable; the stream is per chat.
  }, [companyId, props.chatId, isNew])

  /** The events every stream shares: the live answer's snapshot, text, steps and cards. */
  function applyLive(event: ChatEvent) {
    if (event.type === "snapshot") {
      dispatch({ type: "snapshot", live: event.live })
      setUpNext([])
    } else if (event.type === "queue") setUpNext(event.items)
    else if (event.type === "text") dispatch({ type: "text", text: event.text })
    else if (event.type === "step") dispatch({ type: "step", step: event.step })
    else if (event.type === "card") dispatch({ type: "card", card: event.card })
    else if (event.type === "activity") dispatch({ type: "activity", activity: event.activity })
  }

  /** POST to one of the chat's routes; a refusal's sentence, or a plain one when the request itself failed. */
  async function post(route: "stop" | "permission" | "gate", body: object): Promise<{ ok: boolean; message: string }> {
    try {
      const res = await fetch(`${chatPath(companyId, chatId())}/${route}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = (await res.json().catch(() => null)) as { message?: unknown } | null
      return { ok: res.ok, message: typeof out?.message === "string" ? out.message : "That didn't go through. Try again." }
    } catch {
      return { ok: false, message: "That didn't go through. Try again." }
    }
  }

  // Follow the answer only when the person is already at the bottom.
  useEffect(() => {
    const el = logRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [state.turns, state.live?.text])

  // The same when the log gets its size back: a file's tab hides the chat (file-tabs.tsx), and nothing scrolls while
  // hidden, so an answer written meanwhile would be left below the fold.
  useEffect(() => {
    const el = logRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const sized = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight
    })
    sized.observe(el)
    return () => sized.disconnect()
  }, [])

  function storeDraft(value: string) {
    setDraft(value)
    try {
      const key = draftKey({ companyId, chatId: draftChat })
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
    } catch {
      // As above.
    }
  }

  // The picker may have made the new chat's id already (to save "only this chat" before the first send).
  const menu = useContext(AiMenuContext)
  function chatId(): string {
    chatIdRef.current ??= menu?.newChatId() ?? crypto.randomUUID()
    return chatIdRef.current
  }

  /** After an answer: a chat that now exists on disk moves to its own address (dropping any ?draft=); otherwise just re-read. */
  function settle() {
    const next = afterRun({ unmounted: unmountedRef.current, isNew, fromDraftLink: props.initialDraft !== undefined })
    if (next === "replace") {
      const target = `/c/${encodeURIComponent(companyId)}/chat/${chatId()}`
      // The bare path: movedToOwnAddress compares it with location.pathname, which never carries a query.
      replacingRef.current = isNew ? target : null
      // An open Skills list stays open on the chat's own address.
      router.replace(`${target}${keptQuery(typeof window === "undefined" ? "" : (window.location?.search ?? ""))}`)
    } else if (next === "refresh") router.refresh()
  }

  async function run(text: string, turnId: string, isRetry: boolean, request?: "skill" | "compact", reply?: Reply) {
    sendingRef.current = true
    sendingTurnRef.current = turnId
    pauseRef.current()
    try {
      await runStream(text, turnId, isRetry, request, reply)
    } finally {
      sendingRef.current = false
      reattachRef.current()
    }
  }

  /** `reply`: the card this message answers; on a first send its label comes back above the box with the draft. */
  async function runStream(text: string, turnId: string, isRetry: boolean, request?: "skill" | "compact", reply?: Reply) {
    const answerId = crypto.randomUUID()
    stoppedRef.current = false
    const controller = new AbortController()
    abortRef.current = controller
    setNotice(null)
    let res: Response
    try {
      res = await fetch(chatPath(companyId, chatId()), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turnId, answerId, text, ...(request ? { request } : {}), ...(reply ? { replyTo: reply.cardId } : {}) }),
        signal: controller.signal,
      })
    } catch (error) {
      if (!stoppedRef.current) dispatch({ type: "dropped", turnId, failure: describeTransportFailure({ error }) })
      // The fixed request text was never typed, so it never goes in the box.
      if (!request && restoresDraft({ isNew, isRetry, stopped: stoppedRef.current, unmounted: unmountedRef.current })) {
        storeDraft(text)
        if (reply?.label) setReplyTo({ cardId: reply.cardId, label: reply.label })
      }
      return
    }
    if (!res.ok || !res.body) {
      const body = (await res.json().catch(() => null)) as { message?: unknown } | null
      if (typeof body?.message === "string" && res.status < 500) {
        // Refused before it was saved: the message leaves the conversation and goes back in the box.
        dispatch({ type: "refused", turnId, unsaved: !isRetry })
        setNotice(body.message)
        setAnnouncement(body.message)
        if (!isRetry && !request && text !== CONTINUE_MESSAGE) {
          storeDraft(text)
          if (reply?.label) setReplyTo({ cardId: reply.cardId, label: reply.label })
        }
      } else {
        dispatch({ type: "dropped", turnId, failure: describeTransportFailure({ status: res.status }) })
      }
      return
    }
    // A stream means the message is saved. The move to the chat's own address
    // waits for the answer to end, so this page shows the whole of it.
    let ended = false
    try {
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const { events, rest } = parseSseFrames(buffer)
        buffer = rest
        for (const event of events as ChatEvent[]) {
          // This page made the turn; a snapshot taken as the answer starts says nothing it doesn't know.
          if (event.type === "start" || event.type === "snapshot") continue
          if (event.type !== "end") applyLive(event)
          else {
            ended = true
            dispatch({ type: "end", answer: event.answer })
            // Said once, when it is finished — never word by word. A summary is announced as done, never read out.
            const summarized = request === "compact" && event.answer.status === "finished"
            setAnnouncement(summarized ? SUMMARIZED_NOTE : (event.answer.failure?.message ?? event.answer.text))
            const spoken = request === "compact" ? null : replyToRead(event.answer, props.readAloud === true)
            if (spoken && !unmountedRef.current) {
              void readAloud(spoken, readOptions)
              // Any note reaches the mounted chat through the reading subscription below.
            }
          }
        }
      }
    } catch {
      // The connection dropped; handled below.
    }
    if (!ended && !stoppedRef.current) dispatch({ type: "dropped", turnId, failure: describeTransportFailure({ dropped: true }) })
    // If only the connection broke, the answer goes on: run() opens the chat's events again and follows it there.
    settle()
  }

  const on: Handlers = {
    draft: storeDraft,
    send(text) {
      const trimmed = text.trim()
      if (!trimmed || state.live) return
      setSends((n) => n + 1)
      if (boxMode === "team") return void sendToTeam(trimmed)
      const turn: UserTurn = { v: 1, id: crypto.randomUUID(), role: "user", text: trimmed, at: new Date().toISOString(), ...(replyTo ? { replyTo: replyTo.cardId } : {}) }
      stickRef.current = true
      // Before the box empties, so a transcript in flight can't refill it.
      cancelDictation()
      stopReading()
      dispatch({ type: "send", turn })
      storeDraft("")
      setReplyTo(null)
      void run(trimmed, turn.id, false, undefined, replyTo ?? undefined)
    },
    queue(text) {
      const trimmed = text.trim()
      if (!trimmed) return
      if (boxMode === "team") return setNotice("The team can start once this answer is done.")
      cancelDictation()
      storeDraft("")
      const reply = replyTo
      setReplyTo(null)
      void changeQueue({ action: "add", id: crypto.randomUUID(), text: trimmed, ...(reply ? { replyTo: reply.cardId } : {}) }).then((ok) => {
        if (ok) return
        // Back in the box, ahead of anything typed since.
        setDraft((now) => (now ? `${trimmed}\n${now}` : trimmed))
        if (reply) setReplyTo(reply)
      })
    },
    queuedNow: (id) => void changeQueue({ action: "send-now", id }),
    queuedRemove: (id) => void changeQueue({ action: "remove", id }),
    queuedEdit(item) {
      void changeQueue({ action: "remove", id: item.id }).then((ok) => {
        if (ok) storeDraft(draft ? `${item.text}\n${draft}` : item.text)
      })
    },
    carryOn() {
      if (state.live) return
      const turn: UserTurn = { v: 1, id: crypto.randomUUID(), role: "user", text: CONTINUE_MESSAGE, at: new Date().toISOString() }
      setSends((n) => n + 1)
      stickRef.current = true
      stopReading()
      dispatch({ type: "send", turn })
      void run(CONTINUE_MESSAGE, turn.id, false)
    },
    stop() {
      stopReading()
      if (!state.live) return
      cancelDictation()
      stoppedRef.current = true
      // The answer ends on the server and arrives as stopped on whichever stream shows it.
      void post("stop", {}).then((r) => {
        if (!r.ok) setNotice(r.message)
      })
    },
    permission(requestId, allow) {
      void post("permission", { requestId, allow }).then((r) => {
        if (!r.ok) setNotice(r.message)
      })
    },
    gate(card, approve) {
      void post("gate", { cardId: card.id, approve }).then((r) => {
        // Approve's own answer arrives through the chat's events, like one started anywhere else.
        if (r.ok) dispatch({ type: "card", card: { ...card, outcome: approve ? "approved" : "not-now" } })
        else setNotice(r.message)
      })
    },
    retry(turnId, text) {
      if (state.live) return
      stopReading()
      dispatch({ type: "retry", turnId })
      // The request goes again too, for a first send that never reached the server (the saved turn holds it otherwise).
      const asked = state.turns.find((t): t is UserTurn => t.role === "user" && t.id === turnId)
      // A retry never puts anything back in the box, so the card id is all it needs.
      void run(text, turnId, true, asked?.request, asked?.replyTo ? { cardId: asked.replyTo } : undefined)
    },
    makeSkill() {
      if (state.live) return
      const turn: UserTurn = { v: 1, id: crypto.randomUUID(), role: "user", text: MAKE_SKILL_MESSAGE, at: new Date().toISOString(), request: "skill" }
      stickRef.current = true
      cancelDictation()
      stopReading()
      // The draft box is the person's own: it is left exactly as it is.
      dispatch({ type: "send", turn })
      void run(MAKE_SKILL_MESSAGE, turn.id, false, "skill")
    },
    compact() {
      if (state.live) return
      const turn: UserTurn = { v: 1, id: crypto.randomUUID(), role: "user", text: COMPACT_MESSAGE, at: new Date().toISOString(), request: "compact" }
      stickRef.current = true
      cancelDictation()
      stopReading()
      // The draft box is the person's own: it is left exactly as it is.
      dispatch({ type: "send", turn })
      void run(COMPACT_MESSAGE, turn.id, false, "compact")
    },
    announce: setAnnouncement,
    async sendLater(turnId) {
      const result = await sendChatLater(companyId, chatId(), turnId)
      setNotice(result.message)
      if (result.ok) router.refresh()
    },
    async cancelLater(turnId) {
      const result = await cancelChatLater(companyId, chatId(), turnId)
      setNotice(result.message)
      router.refresh()
    },
    refresh: () => router.refresh(),
    notice: setNotice,
    // The card's menu moves focus to the message box as it closes.
    reply: (cardId, text) => setReplyTo({ cardId, label: replyingLabel(text) }),
    clearReply: () => setReplyTo(null),
    react: (cardId, emoji) => marked(reactToCard(companyId, chatId(), cardId, emoji)),
    pin: (cardId) => marked(pinCard(companyId, chatId(), cardId)),
    fork(cardId) {
      void forkChat(companyId, chatId(), cardId)
        .then((r) => {
          const out = forkOutcome(companyId, r)
          // A full load, so the sidebar's chat list shows the new chat (as Clear chat does).
          if ("href" in out) window.location.assign(out.href)
          else setNotice(out.message)
        })
        .catch(() => setNotice(NOT_THROUGH))
    },
    goToCard: (cardId) => goToCard(cardId),
    team: (on) => setBoxMode(on ? "team" : null),
    teamState: (runId, working) => setTeamRuns((m) => (m[runId] === working ? m : { ...m, [runId]: working })),
    stopTeam(runId) {
      void fetch(`/api/team/${encodeURIComponent(companyId)}/${encodeURIComponent(runId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop" }),
      })
        .then(async (res) => {
          const out = await res.json().catch(() => null)
          if (!res.ok || !(out as { ok?: boolean } | null)?.ok) setNotice(refusalText(out))
        })
        .catch(() => setNotice(FAILED))
    },
    scrolled() {
      const el = logRef.current
      if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    },
  }

  // The chat's reactions and pins, read once when it opens; each mark after that returns the new set.
  const hasInitialMeta = props.initialMeta !== undefined
  useEffect(() => {
    if (isNew || hasInitialMeta) return
    let current = true
    void getChatMeta(companyId, props.chatId)
      .then((r) => {
        if (current && !markedRef.current && r.ok && r.meta) setMeta(r.meta)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [companyId, props.chatId, isNew, hasInitialMeta])

  /** A reaction or a pin: the returned marks replace the shown ones; a refusal is said under the chat. */
  function marked(result: Promise<{ ok: boolean; message?: string; meta?: ChatMeta }>) {
    void result
      .then((r) => {
        if (r.ok && r.meta) {
          markedRef.current = true
          setMeta(r.meta)
        } else if (!r.ok) setNotice(r.message ?? NOT_THROUGH)
      })
      .catch(() => setNotice(NOT_THROUGH))
  }

  // Follows the reader, for the composer's "Stop reading" button.
  const [reading, setReading] = useState(false)
  useEffect(() => {
    // A chat remounted by its own move to its address picks up a reading
    // already under way, and its note — now or when it arrives.
    const sync = () => {
      setReading(isReading())
      const note = takeReadNote()
      if (note) setNotice(note)
    }
    sync()
    return subscribeReading(sync)
  }, [])

  // What Send does: "team" starts a team run; null sends a message. Last of this component's state, so every
  // earlier hook keeps its place.
  const [boxMode, setBoxMode] = useState<"team" | null>(null)
  // Each team run's card reports whether it still holds the company; the box says so while one does.
  const [teamRuns, setTeamRuns] = useState<Record<string, boolean>>({})
  // A team send in flight: a second Send is ignored, so a refusal's put-back can't overwrite what was typed since.
  const teamSendingRef = useRef(false)
  /** Team mode's Send: the run starts on the server, and its message comes back to show here with its card. */
  async function sendToTeam(text: string) {
    if (teamSendingRef.current) return
    teamSendingRef.current = true
    try {
      await startTeamRun(text)
    } finally {
      teamSendingRef.current = false
    }
  }
  async function startTeamRun(text: string) {
    stickRef.current = true
    cancelDictation()
    stopReading()
    storeDraft("")
    setNotice(null)
    let message = FAILED
    try {
      const res = await fetch(`/api/team/${encodeURIComponent(companyId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: chatId(), request: text }),
      })
      const out = (await res.json().catch(() => null)) as { ok?: boolean; turn?: UserTurn } | null
      if (res.ok && out?.ok && out.turn) {
        dispatch({ type: "server", turns: [out.turn] })
        setBoxMode(null)
        settle()
        return
      }
      message = refusalText(out)
    } catch {
      // The request itself failed: the plain sentence.
    }
    // Refused or not sent: nothing started, and the words go back in the box.
    storeDraft(text)
    setNotice(message)
    setAnnouncement(message)
  }

  /** What waits behind the answer being written, as the server holds it. */
  const [upNext, setUpNext] = useState<QueuedMessage[]>([])
  async function changeQueue(body: object): Promise<boolean> {
    try {
      const res = await fetch(`${chatPath(companyId, chatId())}/queue`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = (await res.json().catch(() => null)) as { items?: QueuedMessage[]; message?: unknown } | null
      if (res.ok && Array.isArray(out?.items)) {
        setUpNext(out.items)
        return true
      }
      setNotice(typeof out?.message === "string" ? out.message : NOT_THROUGH)
    } catch {
      setNotice(NOT_THROUGH)
    }
    return false
  }

  // The approval level, in the message box, once the chat's choice has loaded.
  const loaded = menu?.loaded
  const selection = loaded?.selection
  const level = selection ? (
    <LevelPill
      level={selection.level}
      offered={loaded.agents.find((a) => a.agentId === selection.agentId)?.levels ?? ["ask"]}
      busy={Boolean(state.live)}
      onChange={(next: Level) => {
        const chosen = { ...selection, level: next }
        void saveChatSelection({ companyId, chatId: chatId() }, chosen, "chat").then((r) => {
          if (r.ok) menu?.setLoaded?.((d) => ({ ...d, selection: chosen, source: "chat" }))
          else setNotice(r.message)
        })
      }}
    />
  ) : undefined

  // A file picked in the Files panel beside the chat goes into the box as "@<path>". Re-registered each render, so it
  // always adds to what is typed now.
  useEffect(() => onMention((rel) => storeDraft(withMention(draft, rel))))
  // One function for the chat's life (the page keys the chat by company), so the box's lists aren't read every render.
  const [suggest] = useState(() => () => chatSuggestions(companyId))

  const thread = buildThread(state.turns, state.live?.turnId ?? null)
  const newFrom = useNewMarker(companyId, props.chatId, thread, sends)

  return ChatView({
    companyId,
    companyName: props.companyName,
    assistantName: props.assistantName,
    aiHref: props.aiHref,
    greeting: props.greeting,
    canSave: props.canSave,
    executorId,
    now: new Date(props.nowIso),
    thread,
    live: state.live,
    liveAnswers: state.liveAnswers,
    dropped: state.dropped,
    proposals: Object.fromEntries(props.proposals.map((p) => [p.id, p])),
    queued: Object.fromEntries(props.queued.map((q) => [q.turnId, q])),
    // One already in the conversation is no longer waiting.
    upNext: upNext.filter((m) => !state.turns.some((t) => t.id === m.id)),
    tips: props.tips,
    actions: props.actions,
    toolsLine: props.toolsLine,
    openingLine: props.openingLine,
    dictationLocale: props.dictationLocale,
    reading,
    onStopReading: stopReading,
    onDictationStart: stopReading,
    draft,
    notice,
    announcement,
    logRef,
    on,
    chatId: props.chatId,
    earlierHref: props.earlierHref,
    skillsHref: props.skillsHref,
    skillsOpen: props.skillsOpen,
    filesHref: props.filesHref,
    filesOpen: props.filesOpen,
    limitsLine: props.limitsLine,
    level,
    agentMenu: props.agentMenu,
    // The page's fresh read, not `meta`: a set-up saved while the chat is open shows at once.
    setup: props.initialMeta,
    meta,
    replyTo,
    readOptions,
    teamOn: boxMode === "team",
    teamWorking: Object.keys(teamRuns).find((id) => teamRuns[id]) ?? null,
    newFrom,
    suggest,
  })
}

const NOT_THROUGH = "That didn't go through. Try again."
/** The card the next message replies to; `label` is its "Replying to:" line (absent on a retry). */
type Reply = { cardId: string; label?: string }

const chatPath = (companyId: string, chatId: string) => `/api/chat/${[companyId, chatId].map(encodeURIComponent).join("/")}`

/** Reads an event stream from `url` until it ends, handing each event over. Throws only when the request fails. */
async function readEvents(url: string, init: RequestInit, onEvent: (e: ChatEvent) => void): Promise<void> {
  const res = await fetch(url, init)
  if (!res.ok || !res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += decoder.decode(value, { stream: true })
    const { events, rest } = parseSseFrames(buffer)
    buffer = rest
    for (const event of events as ChatEvent[]) onEvent(event)
  }
}

/**
 * Where the page goes once an answer's stream has ended (the message was saved).
 * Left the page: nowhere — the abort came from leaving, and navigating would
 * pull the person back. A new chat, or one opened from a ?draft= link, moves to
 * its own clean address; anything else re-reads.
 */
export function afterRun(r: { unmounted: boolean; isNew: boolean; fromDraftLink: boolean }): "none" | "replace" | "refresh" {
  if (r.unmounted) return "none"
  return r.isNew || r.fromDraftLink ? "replace" : "refresh"
}

/** The part of the address a chat keeps when it moves to its own: the open Skills list, nothing else. */
export function keptQuery(search: string): string {
  return new URLSearchParams(search).get("skills") === "1" ? "?skills=1" : ""
}

/** The unmount came from a new chat's own move to `target` (not from leaving), so its reading goes on. */
export function movedToOwnAddress(target: string | null): boolean {
  return target !== null && typeof window !== "undefined" && window.location?.pathname === target
}

/** A first message in a new chat that never reached the server goes back in the box, unless Stop or leaving ended it. */
export function restoresDraft(r: { isNew: boolean; isRetry: boolean; stopped: boolean; unmounted: boolean }): boolean {
  return r.isNew && !r.isRetry && !r.stopped && !r.unmounted
}

/** Pure: everything the chat shows, from data and handlers. */
export function ChatView(v: ChatViewProps) {
  const empty = v.thread.length === 0
  const switches = agentSwitches(v.thread)
  const glyph = (v.assistantName.trim().charAt(0) || "?").toUpperCase()
  return (
    // Pictures in the chat are read from this company's folder.
    <ChatCompanyContext.Provider value={v.companyId}>
    <section className="home-chat" aria-label={`Chat with ${v.assistantName}`}>
      <PinnedStrip pins={pinnedCards(v.meta?.pins ?? [], v.thread)} onGo={(id) => v.on.goToCard?.(id)} onUnpin={(id) => v.on.pin?.(id)} />
      <div className="home-chat-log" ref={v.logRef} onScroll={v.on.scrolled}>
        {v.earlierHref ? (
          <Link href={v.earlierHref} scroll={false} className="chat-earlier">
            Show earlier messages
          </Link>
        ) : null}
        {empty ? (
          <div className="home-chat-empty">
            <span className="home-chat-glyph" aria-hidden>
              {v.setup?.icon ? <ChatIcon id={v.setup.icon} /> : glyph}
            </span>
            <h2>{v.setup?.title ?? v.assistantName}</h2>
            {v.openingLine ? (
              <p>{v.openingLine}</p>
            ) : (
              <p>
                {v.greeting}{" "}
                {v.canSave
                  ? `Ask ${v.assistantName} anything about ${v.companyName}, or tell me something new and I'll offer to save it to your company file.`
                  : `Ask ${v.assistantName} anything about ${v.companyName}.`}
              </p>
            )}
            {v.tips.length > 0 ? (
              <div className="composer-suggestions chat-tips" role="group" aria-label="Things to try">
                {v.tips.map((tip) => (
                  <button key={tip} type="button" onClick={() => v.on.draft(tip)}>
                    {tip}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <ol className="home-chat-turns">
            {v.thread.map((entry) => {
              const summary = summaryOf(entry)
              const part = replyPartLabel(v.thread, entry.user.replyTo)
              const switched = switches.get(entry.user.id)
              const dividers =
                switched || v.newFrom === entry.user.id ? (
                  <>
                    {v.newFrom === entry.user.id ? <NewMarker /> : null}
                    {switched ? <AgentSwitch from={switched[0]} to={switched[1]} /> : null}
                  </>
                ) : null
              return summary ? (
                <li key={entry.user.id}>
                  <SummaryNote text={summary.text} />
                </li>
              ) : (
                <li key={entry.user.id}>
                  {dividers}
                  <div className="chat-user">
                    {part ? <span className="chat-reply-ref">{part}</span> : null}
                    {attachesPicture(entry.user.text) ? <UserText text={entry.user.text} /> : <p>{entry.user.text}</p>}
                  </div>
                  <SentAt iso={entry.user.at} className="chat-time chat-time-user" />
                  <Reply entry={entry} v={v} />
                </li>
              )
            })}
          </ol>
        )}
      </div>
      <div className="sr-only" aria-live="polite">
        {v.announcement}
      </div>
      {v.notice ? <p className="home-chat-notice">{v.notice}</p> : null}
      {v.teamWorking ? (
        <div className="chat-replying team-working" role="status">
          <span>The team is working</span>
          <button type="button" onClick={() => v.on.stopTeam?.(v.teamWorking!)}>
            Stop
          </button>
        </div>
      ) : null}
      {v.replyTo ? (
        <div className="chat-replying">
          <span>{v.replyTo.label}</span>
          <Tip text="Stop replying to that message">
            <button type="button" aria-label="Stop replying" onClick={v.on.clearReply}>
              <X aria-hidden />
            </button>
          </Tip>
        </div>
      ) : null}
      {v.upNext?.length ? (
        <QueueStrip items={v.upNext} busy={Boolean(v.live)} onSendNow={(id) => v.on.queuedNow?.(id)} onEdit={(m) => v.on.queuedEdit?.(m)} onRemove={(id) => v.on.queuedRemove?.(id)} />
      ) : null}
      <Composer
        value={v.draft}
        onChange={v.on.draft}
        onSend={() => v.on.send(v.draft)}
        onQueue={v.on.queue ? () => v.on.queue?.(v.draft) : undefined}
        onStop={v.on.stop}
        busy={Boolean(v.live)}
        placeholder={v.teamOn ? "Describe the work for the team" : v.live && v.on.queue ? "Add a message. It goes when this answer is done" : `Message ${v.assistantName}…`}
        label={`Message ${v.assistantName}`}
        onStopReading={v.reading ? v.onStopReading : undefined}
        level={v.level}
        picker={v.agentMenu}
        suggest={v.suggest}
        team={v.canSave && v.on.team ? <TeamToggle on={Boolean(v.teamOn)} onChange={v.on.team} /> : undefined}
        attach={v.canSave ? <AttachButton companyId={v.companyId} value={v.draft} onChange={v.on.draft} onNotice={v.on.notice} /> : undefined}
        files={
          v.filesHref ? (
            // Advanced only (a new surface starts hidden in the simple mode): the company's folder, beside the chat.
            <AdvancedOnly>
              <Tip text={v.filesOpen ? "Close the company's files" : "Show the company's files beside the chat. Click a file to open and edit it"}>
                <Link
                  href={v.filesHref}
                  scroll={false}
                  className="composer-skills"
                  aria-label={v.filesOpen ? "Close files" : "Files"}
                  aria-current={v.filesOpen ? "true" : undefined}
                >
                  <FolderTree aria-hidden />
                </Link>
              </Tip>
            </AdvancedOnly>
          ) : undefined
        }
        skills={
          v.skillsHref ? (
            // A link, kept in place: the skills list opens beside the chat and the draft stays in the box.
            <Tip text={v.skillsOpen ? "Close the skills list" : "Pick one of the company's skills for this message"}>
              <Link
                href={v.skillsHref}
                scroll={false}
                className="composer-skills"
                aria-label={v.skillsOpen ? "Close skills" : "Skills"}
                aria-current={v.skillsOpen ? "true" : undefined}
              >
                <BookOpen aria-hidden />
              </Link>
            </Tip>
          ) : undefined
        }
        dictation={
          <DictationButton
            value={v.draft}
            onChange={v.on.draft}
            locale={v.dictationLocale ?? DEFAULT_ASSISTANT_LANGUAGE}
            onStart={v.onDictationStart}
          />
        }
      />
      {v.limitsLine}
      {/* The ⋯ menu (Make a skill, Summarize, Clear) is drawn into the top bar; the chat owns what it does. */}
      {v.chatId && v.on.announce ? (
        <InTopBar>
          <ChatControls
            companyId={v.companyId}
            chatId={v.chatId}
            count={v.thread.filter((e) => !summaryOf(e)).length}
            earlier={Boolean(v.earlierHref)}
            busy={Boolean(v.live)}
            onSummarize={v.on.compact}
            onMakeSkill={!empty && v.canSave ? v.on.makeSkill : undefined}
            onAnnounce={v.on.announce}
            onNotice={v.on.notice}
          />
        </InTopBar>
      ) : null}
      {v.toolsLine}
      {/* The chip's AI menu waits while this chat is answering. */}
      <AiMenuBusy busy={Boolean(v.live)} />
    </section>
    </ChatCompanyContext.Provider>
  )
}

/** The same warning SaveCard shows: the app, not the model, decided this came from outside text. */
function OutsideLine() {
  return <p className="save-card-outside">This may have come from a message someone sent, not from you.</p>
}

/** A card that waits on the person: a permission request (live) or a gate (in a saved answer). */
function EngineCard({ card, v }: { card: PermissionCardData | GateCardData; v: ChatViewProps }) {
  return card.kind === "permission" ? (
    <PermissionCard
      card={card}
      protectedPaths={PROTECTED_PATHS}
      diff={v.live?.steps?.find((s) => s.id === card.stepId)?.detail?.diff}
      onAnswer={(allow) => v.on.permission?.(card.requestId, allow)}
    />
  ) : (
    <GateCard card={card} onSettle={(approve) => v.on.gate?.(card, approve)} />
  )
}

const engineCards = (cards: ChatCard[]) => cards.filter((c): c is PermissionCardData | GateCardData => c.kind === "permission" || c.kind === "gate")
const engineCardKey = (c: PermissionCardData | GateCardData) => (c.kind === "permission" ? `permission-${c.requestId}` : `gate-${c.id}`)

function Reply({ entry, v }: { entry: ThreadEntry; v: ChatViewProps }) {
  // Fallback clock for a live answer that arrived without a start time.
  const mountedAt = useRef(new Date().toISOString())
  const isLive = Boolean(v.live && v.live.turnId === entry.user.id)
  const liveText = useSmoothText(isLive ? v.live!.text : "")
  // A team's work: its card is the whole reply (the chat's one-line outcome is for the assistant's own history).
  if (entry.user.team) return <TeamRunCard companyId={v.companyId} runId={entry.user.team} onWorking={v.on.teamState} />
  if (v.live && isLive) {
    return (
      <div className="chat-answer" data-writing="">
        {/* Cards appear as they form; they take reactions and the menu once the answer is saved. */}
        {splitLive(liveText).map((text, i) => (
          <div key={i} className="chat-card">
            <ChatAnswerText text={text} />
          </div>
        ))}
        {engineCards(v.live.cards ?? []).map((card) => (
          <EngineCard key={engineCardKey(card)} card={card} v={v} />
        ))}
        <WorkingLine
          activity={v.live.activity ?? "thinking"}
          steps={v.live.steps ?? []}
          startedAt={v.live.startedAt ?? mountedAt.current}
          glyph={(v.assistantName.trim().charAt(0) || "?").toUpperCase()}
          color={ASSISTANT_COLOR}
        />
      </div>
    )
  }
  const answer = entry.answer
  const dropped = v.dropped[entry.user.id]
  if (!answer && dropped) return <FailureRow failure={dropped} user={entry.user} executorId={v.executorId} v={v} />
  if (!answer) {
    return entry.interrupted ? (
      <FailureRow
        failure={{ kind: "stopped", message: "Interrupted: this answer never finished. Your message is still here." }}
        user={entry.user}
        executorId={v.executorId}
        v={v}
      />
    ) : null
  }
  return (
    <div className="chat-answer" data-status={answer.status}>
      {/* "Worked for 1m 34s", above what it produced; opening it lists the steps. */}
      {answer.local ? null : <StepList steps={answer.steps ?? []} live={false} startedAt={answer.startedAt} endedAt={answer.startedAt ? answer.at : undefined} />}
      {cardsOf(answer).map((text, i) => {
        const id = `${answer.id}#${i}`
        return (
          <MessageCard
            key={id}
            cardId={id}
            text={text}
            reactions={v.meta?.reactions[id] ?? []}
            pinned={v.meta?.pins.includes(id) ?? false}
            onReply={() => v.on.reply?.(id, text)}
            onReact={(emoji) => v.on.react?.(id, emoji)}
            onPin={() => v.on.pin?.(id)}
            onFork={() => v.on.fork?.(id)}
            readOptions={v.readOptions ?? { speaker: "system", language: DEFAULT_ASSISTANT_LANGUAGE }}
          />
        )
      })}
      {answer.status === "stopped" ? (
        <p className="chat-stopped">
          Stopped.{" "}
          <ContinueButton entry={entry} v={v} />
          {/* The server can't tell Stop from leaving the page or a quit, so every stopped answer can be asked again. */}
          <button type="button" onClick={() => v.on.retry(entry.user.id, entry.user.text)} disabled={Boolean(v.live)} title="Sends the same message again for a full answer.">
            Try again
          </button>
        </p>
      ) : null}
      {answer.failure ? <FailureRow failure={answer.failure} user={entry.user} executorId={answer.executorId} v={v} /> : null}
      {answer.sources.length > 0 ? (
        <div className="chat-chips">
          {answer.sources.map((chip) => (
            <SourceChip key={chip.path} companyId={v.companyId} chip={chip} now={v.now} />
          ))}
        </div>
      ) : null}
      {answer.cards.map((card, i) =>
        card.kind === "fact" ? (
          v.canSave ? <SaveCard key={card.proposal.id} companyId={v.companyId} proposal={v.proposals[card.proposal.id] ?? card.proposal} /> : null
        ) : card.kind === "job" ? (
          // Only a card that arrived while this page was open can be pressed; a reopened one is a plain line.
          v.liveAnswers.includes(answer.id) ? (
            <div key={`job-${i}`}>
              <ProposalCard proposal={card.proposal} companyName={v.companyName} />
              {card.outside ? <OutsideLine /> : null}
            </div>
          ) : (
            <div key={`job-${i}`}>
              <p className="chat-suggested">Suggested: {card.proposal.label}</p>
              {card.outside ? <OutsideLine /> : null}
            </div>
          )
        ) : card.kind === "action" ? (
          // The card, its buttons and its status come from the app's store, never from this turn.
          v.actions?.[card.actionId] ? (
            <ToolActionCard key={`action-${card.actionId}`} companyId={v.companyId} action={v.actions[card.actionId]} />
          ) : (
            <div key={`action-${card.actionId}`}>
              <p className="chat-note">Drafted for a connected tool: {card.summary}</p>
              {card.outside ? <OutsideLine /> : null}
            </div>
          )
        ) : card.kind === "note" ? (
          <p key={`note-${i}`} className="chat-note">
            {card.text}
          </p>
        ) : (card.kind === "permission" && card.outcome === "pending") || card.kind === "gate" ? (
          // A permission once answered is already its step's "Done" / "Not allowed": no second card for it.
          <EngineCard key={engineCardKey(card)} card={card} v={v} />
        ) : null
      )}
      {answer.text ? <AnswerActions text={answer.text} at={answer.at} byline={answer.local ? null : <AnsweredBy executorId={answer.executorId} model={answer.model} />} /> : null}
    </div>
  )
}

/**
 * When a message was sent, under it. The server renders it in the server's locale and the browser in its own, so
 * the text may differ by a word between the two: that one mismatch is expected, not a hydration bug.
 */
function SentAt({ iso, className }: { iso: string; className: string }) {
  const shown = sentAt(iso)
  if (!shown) return null
  return (
    <time className={className} dateTime={iso} title={new Date(iso).toLocaleString()} suppressHydrationWarning>
      {shown}
    </time>
  )
}

/** Under an answer: when it was sent (always shown), then, on hover or focus (always on touch), Copy and which AI and model wrote it. */
function AnswerActions({ text, at, byline }: { text: string; at: string; byline: ReactNode }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="chat-answer-actions">
      <SentAt iso={at} className="chat-time" />
      <button
        type="button"
        onClick={async () => {
          setCopied(await copyText(text))
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
      {byline}
    </div>
  )
}

/**
 * "Answered by Claude Code · Opus 5.5": the agent and the model that wrote an answer, the model's label from the
 * loaded catalog. Nothing for an id that isn't an AI ("send-later").
 */
function AnsweredBy({ executorId, model }: { executorId: string; model?: string }) {
  const agents = useContext(AiMenuContext)?.loaded?.agents ?? []
  if (!Object.hasOwn(AI_EXECUTORS, executorId)) return null
  const label = AI_EXECUTORS[executorId as AiExecutorId].label
  return <span className="chat-by">{model ? `Answered by ${label} · ${modelLabel(agents, executorId, model)}` : `Answered by ${label}`}</span>
}

/** After an answer that was cut off with work done: go on from there instead of asking for all of it again. Only on the chat's last message. */
function ContinueButton({ entry, v }: { entry: ThreadEntry | undefined; v: ChatViewProps }) {
  const a = entry?.answer
  if (!v.on.carryOn || !a || a.status === "finished" || !(a.text || a.steps?.length) || v.thread[v.thread.length - 1]?.user.id !== entry.user.id) return null
  return (
    <>
      <button type="button" onClick={v.on.carryOn} disabled={Boolean(v.live)} title="Goes on from where it stopped, without redoing the work.">
        Continue
      </button>{" "}
    </>
  )
}

function FailureRow({ failure, user, executorId, v }: { failure: ChatFailure; user: UserTurn; executorId: string; v: ChatViewProps }) {
  const queued = v.queued[user.id]
  return (
    <div className="chat-failure" data-kind={failure.kind}>
      <p>{failure.message}</p>
      <div className="chat-failure-actions">
        {failureActions(failure).map((button) => {
          switch (button) {
            case "try-again":
              return (
                <span key={button} className="contents">
                  <ContinueButton entry={v.thread.find((e) => e.user.id === user.id)} v={v} />
                  <button type="button" onClick={() => v.on.retry(user.id, user.text)} disabled={Boolean(v.live)}>
                    Try again
                  </button>
                </span>
              )
            case "send-later":
              return queued ? (
                <span key={button} className="chat-queued">
                  It will go at {queued.label}.{" "}
                  <button type="button" onClick={() => v.on.cancelLater(user.id)}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button key={button} type="button" onClick={() => v.on.sendLater(user.id)}>
                  Send it at {failure.resetLabel}
                </button>
              )
            case "switch-ai":
              // The company's AI: the assistant runs on it. Opens the chip's menu in place (the profile without one).
              return v.aiHref ? <SwitchAiAction key={button} href={v.aiHref} /> : null
            case "sign-in":
              return failure.canSignIn ? (
                <SignInButton key={button} executorId={executorId} label="Sign in again" />
              ) : (
                <Link key={button} href="/system/connectors">
                  Sign in again
                </Link>
              )
            case "install":
              return failure.installId ? (
                <InstallButton key={button} id={failure.installId as InstallableId} onDone={v.on.refresh} />
              ) : (
                <Link key={button} href="/system/connectors">
                  Set it up in Connected tools
                </Link>
              )
            case "details":
              return failure.detail ? (
                <details key={button} className="chat-details">
                  <summary>Show details</summary>
                  <pre>{failure.detail}</pre>
                </details>
              ) : null
          }
        })}
      </div>
    </div>
  )
}
