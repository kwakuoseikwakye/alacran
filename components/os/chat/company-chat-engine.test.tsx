import type { ChatMeta } from "@/lib/chat/meta"
import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

// No DOM in this suite: CompanyChat runs as a function with scripted hooks; its dispatch is recorded and replayed
// through the real reducer, so what the page would show is checked with ChatView.
const h = vi.hoisted(() => ({
  states: [] as unknown[],
  setters: [] as Array<ReturnType<typeof vi.fn>>,
  refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<() => void | (() => void)>,
  stateI: 0,
  refI: 0,
  chatOver: {} as Record<string, unknown>,
  dispatch: null as unknown as ReturnType<typeof vi.fn>,
  context: null as unknown,
}))
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return {
    ...real,
    useState: (init: unknown) => {
      const idx = h.stateI++
      h.setters[idx] ??= vi.fn()
      return [idx in h.states ? h.states[idx] : init, h.setters[idx]]
    },
    useRef: (init: unknown) => {
      const idx = h.refI++
      h.refs[idx] ??= { current: init }
      return h.refs[idx]
    },
    useEffect: (fn: () => void | (() => void)) => void h.effects.push(fn),
    useReducer: (_r: unknown, arg: unknown, init: (a: unknown) => object) => [{ ...init(arg), ...h.chatOver }, h.dispatch],
    useContext: () => h.context,
  }
})
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null, TOOL_BRAND: {} }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))
const chatActions = vi.hoisted(() => ({ clearChat: vi.fn(), rememberOpenChat: vi.fn(async () => ({ ok: true })), forkChat: vi.fn() }))
vi.mock("@/lib/chat/chat-actions", () => chatActions)
const metaActions = vi.hoisted(() => ({ getChatMeta: vi.fn(async () => ({ ok: true, meta: undefined as unknown })), reactToCard: vi.fn(), pinCard: vi.fn() }))
vi.mock("@/lib/chat/meta-actions", () => metaActions)
const save = vi.hoisted(() => ({ saveChatSelection: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/chat-engine/selection-actions", () => save)
vi.mock("@/lib/voice/reader", async (orig) => {
  const real = await orig<typeof import("@/lib/voice/reader")>()
  return { ...real, readAloud: vi.fn(async () => null) }
})

import { CompanyChat, ChatView, PROTECTED_PATHS, type ChatViewProps, type CompanyChatProps } from "./company-chat"
import { PermissionCard } from "./permission-card"
import { ChatCard as MessageCard } from "./chat-card"
import { GateCard } from "./gate-card"
import { LevelPill } from "./level-pill"
import { TeamRunCard } from "./team-run-card"
import { Composer } from "@/components/os/composer"
import { Tip } from "@/components/os/tip"
import { buildThread, chatReducer, initialChatState, type AssistantTurn, type ChatAction, type ChatCard, type ChatTurn, type LiveAnswer } from "@/lib/chat/thread"

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
const find = (node: unknown, match: (el: El) => boolean): El[] => {
  const out: El[] = []
  const walk = (n: unknown) => {
    if (Array.isArray(n)) n.forEach(walk)
    else if (n && typeof n === "object" && "props" in n) {
      if (match(n as El)) out.push(n as El)
      walk((n as El).props.children)
    }
  }
  walk(node)
  return out
}
/** Expands every function component in a tree, so cards drawn by Reply and EngineCard can be reached. */
const expand = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(expand)
  if (!node || typeof node !== "object" || !("props" in node)) return node
  const el = node as El
  // A tooltip holds hooks and draws only its child until hovered: step through it to the control.
  if (el.type === Tip) return expand(el.props.children)
  if (typeof el.type === "function" && el.type !== PermissionCard && el.type !== GateCard && el.type !== LevelPill && el.type !== Composer && el.type !== MessageCard && el.type !== TeamRunCard) {
    return expand((el.type as (p: unknown) => unknown)(el.props))
  }
  return { ...el, props: { ...el.props, children: expand(el.props.children) } }
}

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const base: CompanyChatProps = {
  companyId: "acme", assistantName: "Ama", chatId: CHAT, companyName: "Acme", greeting: "Hi.", canSave: true, aiHref: null, executorId: "claude-code",
  nowIso: "2026-12-10T12:00:00Z", initialTurns: [], proposals: [], queued: [], tips: [],
}
const mount = (over: Partial<CompanyChatProps> = {}) => {
  h.stateI = 0
  h.refI = 0
  return CompanyChat({ ...base, ...over }) as unknown as El
}
const user: ChatTurn = { v: 1, id: "u1", role: "user", text: "Tidy the plan", at: "2026-12-10T10:00:00Z" }
const PENDING: ChatCard = { kind: "permission", requestId: "r1", stepId: "t1", verb: "edit", target: "notes/plan.md", outcome: "pending" }
const GATE: Extract<ChatCard, { kind: "gate" }> = { kind: "gate", id: "g1", row: "publication", title: "Email Acme", draft: "Hi.", next: "I'll send it.", outcome: "pending" }
const LIVE: LiveAnswer = {
  turnId: "u1", activity: "waiting", startedAt: "2026-12-10T10:00:01Z", text: "Looking", agentId: "claude-code", model: "opus", cards: [PENDING],
  steps: [{ id: "t1", kind: "edit", title: "Edit notes/plan.md", status: "running", startedAt: "2026-12-10T10:00:01Z" }],
}
const sse = (...events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")
const posted = (fetched: ReturnType<typeof vi.fn>, route: string) =>
  fetched.mock.calls.filter(([url, init]) => String(url).endsWith(`/${route}`) && (init as RequestInit | undefined)?.method === "POST")

beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
  h.effects = []
  h.chatOver = {}
  h.context = null
  h.dispatch = vi.fn()
  vi.unstubAllGlobals()
})

describe("chatReducer: the engine's events (Task 13)", () => {
  const start = () => chatReducer(initialChatState([user]), { type: "send", turn: user as Extract<ChatTurn, { role: "user" }> })

  it("snapshot replaces live", () => {
    expect(chatReducer(start(), { type: "snapshot", live: LIVE }).live).toEqual(LIVE)
    expect(chatReducer(start(), { type: "snapshot", live: null }).live).toBeNull()
  })

  it("send is the same turn once: a start event for a message this page already shows changes nothing", () => {
    const state = start()
    const again = chatReducer({ ...state, live: LIVE }, { type: "send", turn: user as Extract<ChatTurn, { role: "user" }> })
    expect(again.turns).toHaveLength(1)
    expect(again.live).toEqual(LIVE)
  })

  it("step upserts by id", () => {
    let state = chatReducer(start(), { type: "snapshot", live: LIVE })
    state = chatReducer(state, { type: "step", step: { ...LIVE.steps[0], status: "done", endedAt: "2026-12-10T10:00:03Z" } })
    state = chatReducer(state, { type: "step", step: { id: "t2", kind: "read", title: "Read company.yaml", status: "running", startedAt: "2026-12-10T10:00:04Z" } })
    expect(state.live!.steps.map((s) => [s.id, s.status])).toEqual([["t1", "done"], ["t2", "running"]])
    // No live answer: nothing to add a step to.
    expect(chatReducer(initialChatState([]), { type: "step", step: LIVE.steps[0] }).live).toBeNull()
  })

  it("card upserts by kind+id: a permission in the live answer, a gate in the saved answer that holds it", () => {
    let state = chatReducer(start(), { type: "snapshot", live: LIVE })
    state = chatReducer(state, { type: "card", card: { ...PENDING, outcome: "allowed" } as ChatCard })
    expect(state.live!.cards).toEqual([{ ...PENDING, outcome: "allowed" }])
    state = chatReducer(state, { type: "card", card: { ...PENDING, requestId: "r2" } as ChatCard })
    expect(state.live!.cards).toHaveLength(2)

    const saved: AssistantTurn = { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Drafted.", sources: [], cards: [GATE], executorId: "claude-code", at: "2026-12-10T10:01:00Z" }
    const settled = chatReducer(initialChatState([user, saved]), { type: "card", card: { ...GATE, outcome: "approved" } })
    expect((settled.turns[1] as AssistantTurn).cards).toEqual([{ ...GATE, outcome: "approved" }])
  })

  it("end clears live and appends the turn", () => {
    const answer: AssistantTurn = { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Done.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:01:00Z" }
    let state = chatReducer(chatReducer(start(), { type: "snapshot", live: LIVE }), { type: "end", answer })
    expect(state.live).toBeNull()
    expect(state.turns.at(-1)).toEqual(answer)
    // The same end from a second stream changes nothing.
    state = chatReducer(state, { type: "end", answer })
    expect(state.turns).toHaveLength(2)
    expect(state.liveAnswers).toEqual(["a1"])
  })
})

describe("the chat page on the engine (Task 13)", () => {
  it("mount reattaches and shows a pending card from the snapshot", async () => {
    const fetched = vi.fn(async (_url: string, _init?: RequestInit) => new Response(sse({ type: "snapshot", live: LIVE }), { status: 200 }))
    vi.stubGlobal("fetch", fetched)
    mount({ initialTurns: [user] })
    for (const effect of h.effects) effect()
    await vi.waitFor(() => expect(h.dispatch).toHaveBeenCalledWith({ type: "snapshot", live: LIVE }))
    expect(fetched.mock.calls[0][0]).toBe(`/api/chat/acme/${CHAT}/events`)
    expect(fetched.mock.calls[0][1]).not.toHaveProperty("method")

    // What the page then shows: the step, and the card waiting with Deny and Allow.
    const state = (h.dispatch.mock.calls as [ChatAction][]).reduce((s, [a]) => chatReducer(s, a), initialChatState([user]))
    const v: ChatViewProps = {
      companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: true, executorId: "claude-code",
      now: new Date("2026-12-10T12:00:00Z"), thread: buildThread(state.turns, state.live?.turnId ?? null), live: state.live, liveAnswers: [], dropped: {},
      proposals: {}, queued: {}, tips: [], draft: "", notice: null, announcement: "",
      on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() },
    }
    const html = renderToStaticMarkup(ChatView(v))
    expect(html.replace(/<[^>]+>/g, "")).toContain("Your assistant wants to edit notes/plan.md")
    expect(html).toMatch(/<button[^>]*>Allow<\/button>/)
    // The working line says it is waiting on the person while the card is up.
    expect(html).toContain('<span class="working-words" aria-hidden="true">Waiting for you</span>')
    // Busy while it lives: the box shows Stop.
    expect(html).toContain('aria-label="Stop the answer"')
  })

  it("the pending card shows the change from its live step", () => {
    const withDiff: LiveAnswer = { ...LIVE, steps: [{ ...LIVE.steps[0], detail: { diff: { before: "old line", after: "new line" } } }] }
    const v: ChatViewProps = {
      companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: true, executorId: "claude-code",
      now: new Date("2026-12-10T12:00:00Z"), thread: buildThread([user], "u1"), live: withDiff, liveAnswers: [], dropped: {},
      proposals: {}, queued: {}, tips: [], draft: "", notice: null, announcement: "",
      on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() },
    }
    const card = renderToStaticMarkup(ChatView(v)).match(/<section class="save-card permission-card"[\s\S]*?<\/section>/)?.[0] ?? ""
    expect(card).toContain("Your assistant wants to edit")
    expect(card).toContain("new line")
  })

  it("a new chat opens no events until it has an id", () => {
    const fetched = vi.fn(async () => new Response("", { status: 200 }))
    vi.stubGlobal("fetch", fetched)
    mount({ chatId: "new" })
    for (const effect of h.effects) effect()
    expect(fetched).not.toHaveBeenCalled()
  })

  it("an answer started elsewhere (a gate's Approve) arrives through the events: start, then its end", async () => {
    const answer: AssistantTurn = { v: 1, id: "a2", role: "assistant", replyTo: "u2", status: "finished", text: "Sent.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:02:00Z" }
    const turn = { v: 1, id: "u2", role: "user", text: "Approved: Email Acme.", at: "2026-12-10T10:01:30Z" }
    vi.stubGlobal("fetch", vi.fn(async () => new Response(sse({ type: "snapshot", live: null }, { type: "start", turn }, { type: "end", answer }), { status: 200 })))
    mount()
    for (const effect of h.effects) effect()
    await vi.waitFor(() => expect(h.dispatch).toHaveBeenCalledWith({ type: "end", answer }))
    expect(h.dispatch).toHaveBeenCalledWith({ type: "send", turn })
    // The announcement is the chat's third state slot.
    expect(h.setters[2]).toHaveBeenCalledWith("Sent.")
  })

  // A window has six connections to share, and side by side four chats answer in one: two each would freeze it.
  it("while its own send streams, the chat's events are closed; they open again when it ends", async () => {
    const answer: AssistantTurn = { v: 1, id: "a2", role: "assistant", replyTo: "u2", status: "finished", text: "Done.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:02:00Z" }
    const events: AbortSignal[] = []
    let openAtPost = -1
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/events")) {
        const signal = init!.signal!
        events.push(signal)
        return new Response(new ReadableStream({ start: (c) => signal.addEventListener("abort", () => c.error(new Error("aborted"))) }), { status: 200 })
      }
      openAtPost = events.filter((s) => !s.aborted).length
      return new Response(sse({ type: "end", answer }), { status: 200 })
    }))
    h.states = ["Tidy the plan"]
    const composer = find(mount(), (el) => el.type === Composer)[0]
    const cleanups = h.effects.map((fn) => fn())
    await vi.waitFor(() => expect(events).toHaveLength(1))
    ;(composer.props.onSend as () => void)()
    await vi.waitFor(() => expect(h.dispatch).toHaveBeenCalledWith({ type: "end", answer }))
    expect(openAtPost).toBe(0)
    await vi.waitFor(() => expect(events).toHaveLength(2))
    expect(events[1].aborted).toBe(false)
    cleanups.forEach((c) => typeof c === "function" && c())
    expect(events[1].aborted).toBe(true)
  })

  it("Stop posts to stop, and nothing is ended on the page until the server says so", async () => {
    const fetched = vi.fn(async () => Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetched)
    h.chatOver = { turns: [user], live: LIVE }
    const composer = find(mount(), (el) => el.type === Composer)[0]
    ;(composer.props.onStop as () => void)()
    await vi.waitFor(() => expect(posted(fetched, "stop")).toHaveLength(1))
    expect(posted(fetched, "stop")[0][0]).toBe(`/api/chat/acme/${CHAT}/stop`)
    expect(JSON.parse((posted(fetched, "stop")[0][1] as RequestInit).body as string)).toEqual({})
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it("leaving the page no longer stops anything", () => {
    const fetched = vi.fn(async () => new Response("", { status: 200 }))
    vi.stubGlobal("fetch", fetched)
    h.chatOver = { turns: [user], live: LIVE }
    mount()
    const cleanups = h.effects.map((fn) => fn()).filter((c): c is () => void => typeof c === "function")
    cleanups.forEach((c) => c())
    expect(posted(fetched, "stop")).toHaveLength(0)
  })

  it("Allow posts allow:true for that requestId; Deny posts allow:false", async () => {
    const fetched = vi.fn(async () => Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetched)
    h.chatOver = { turns: [user], live: LIVE }
    const [card] = find(expand(mount()), (el) => el.type === PermissionCard)
    expect(card.props.protectedPaths).toEqual(PROTECTED_PATHS)
    expect(PROTECTED_PATHS).toEqual(["secrets/", "definitions/", "notes/company/messages/", "notes/company/email-checks/"])
    ;(card.props.onAnswer as (allow: boolean) => void)(true)
    ;(card.props.onAnswer as (allow: boolean) => void)(false)
    await vi.waitFor(() => expect(posted(fetched, "permission")).toHaveLength(2))
    expect(posted(fetched, "permission")[0][0]).toBe(`/api/chat/acme/${CHAT}/permission`)
    expect(posted(fetched, "permission").map(([, init]) => JSON.parse((init as RequestInit).body as string))).toEqual([
      { requestId: "r1", allow: true },
      { requestId: "r1", allow: false },
    ])
  })

  it("a refused answer to a card is said under the chat", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: false, message: "That was already answered, so nothing changed." }, { status: 409 })))
    h.chatOver = { turns: [user], live: LIVE }
    const [card] = find(expand(mount()), (el) => el.type === PermissionCard)
    ;(card.props.onAnswer as (allow: boolean) => void)(true)
    // The notice is the chat's second state slot.
    await vi.waitFor(() => expect(h.setters[1]).toHaveBeenCalledWith("That was already answered, so nothing changed."))
  })

  // 2026-12-11: an answered permission is already its step's "Done" / "Not allowed"; a second card for it was clutter.
  it("a saved answer shows no card for a permission already answered, and still shows its gate", () => {
    const allowed: ChatCard = { ...PENDING, outcome: "allowed" }
    const saved: AssistantTurn = { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Done.", sources: [], cards: [allowed, GATE], executorId: "claude-code", at: "2026-12-10T10:01:00Z" }
    h.chatOver = { turns: [user, saved] }
    const tree = expand(mount())
    expect(find(tree, (el) => el.type === PermissionCard)).toHaveLength(0)
    expect(find(tree, (el) => el.type === GateCard)).toHaveLength(1)
  })

  it("Approve on a gate card posts it and settles the card on the page", async () => {
    const fetched = vi.fn(async () => Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetched)
    const saved: AssistantTurn = { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Drafted.", sources: [], cards: [GATE], executorId: "claude-code", at: "2026-12-10T10:01:00Z" }
    h.chatOver = { turns: [user, saved] }
    const [card] = find(expand(mount()), (el) => el.type === GateCard)
    ;(card.props.onSettle as (approve: boolean) => void)(true)
    await vi.waitFor(() => expect(h.dispatch).toHaveBeenCalledWith({ type: "card", card: { ...GATE, outcome: "approved" } }))
    expect(JSON.parse((posted(fetched, "gate")[0][1] as RequestInit).body as string)).toEqual({ cardId: "g1", approve: true })
  })

  it("the level pill saves the chat's level, scope chat", async () => {
    const setLoaded = vi.fn()
    const selection = { agentId: "claude-code", model: "opus", effort: "high", level: "ask" as const }
    h.context = { busy: false, setBusy: () => {}, open: false, setOpen: () => {}, newChatId: () => "x", setLoaded, loaded: { agents: [{ agentId: "claude-code", label: "Claude Code", version: "1", models: [], levels: ["ask", "auto-edits"] }], companyDefault: null, selection, source: "fallback" } }
    // In the message box.
    const pill = find(mount(), (el) => el.type === Composer)[0].props.level as El
    expect(pill.type).toBe(LevelPill)
    expect(pill.props).toMatchObject({ level: "ask", offered: ["ask", "auto-edits"], busy: false })
    ;(pill.props.onChange as (l: string) => void)("auto-edits")
    await vi.waitFor(() => expect(setLoaded).toHaveBeenCalled())
    expect(save.saveChatSelection).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT }, { ...selection, level: "auto-edits" }, "chat")
  })

  it("no level pill until the chat's choice has loaded", () => {
    expect(find(mount(), (el) => el.type === Composer)[0].props.level).toBeUndefined()
  })
})

describe("message cards on the page (reply, reactions, pins, fork)", () => {
  const A = "aaaaaaaa-1111-4222-8333-444444444444"
  const saved: AssistantTurn = { v: 1, id: A, role: "assistant", replyTo: "u1", status: "finished", text: "One.\n\n**Two**.", breaks: [6], sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:01:00Z" }
  const META = { v: 1, reactions: { [`${A}#1`]: ["👍"] }, pins: [`${A}#0`], reactedSince: [] }
  const REPLY = { cardId: `${A}#1`, label: "Replying to: Two." }
  const card = (i: number) => find(expand(mount()), (el) => el.type === MessageCard)[i]
  /** Every value any state setter was given: slots are found by what they hold, never by position. */
  const setValues = () => h.setters.flatMap((s) => s.mock.calls.map((c) => c[0]))
  const slotSetTo = (value: unknown) => h.setters.findIndex((s) => s.mock.calls.some((c) => JSON.stringify(c[0]) === JSON.stringify(value)))

  it("the chat's marks load once when it opens", async () => {
    metaActions.getChatMeta.mockResolvedValueOnce({ ok: true, meta: META })
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })))
    mount()
    for (const effect of h.effects) effect()
    await vi.waitFor(() => expect(setValues()).toContainEqual(META))
    expect(metaActions.getChatMeta).toHaveBeenCalledWith("acme", CHAT)
  })

  it("marks the page already read show on the first paint, with no second read", async () => {
    h.chatOver = { turns: [user, saved] }
    metaActions.getChatMeta.mockClear()
    const tree = mount({ initialMeta: META as ChatMeta })
    for (const effect of h.effects) effect()
    await new Promise((r) => setTimeout(r, 0))
    expect(metaActions.getChatMeta).not.toHaveBeenCalled()
    const cards = find(expand(tree), (el) => el.type === MessageCard)
    expect(cards[1].props.reactions).toEqual(["👍"])
    expect(cards[0].props.pinned).toBe(true)
  })

  it("a slow first load never overwrites marks a reaction already returned", async () => {
    let finishLoad: (r: { ok: boolean; meta: unknown }) => void = () => {}
    metaActions.getChatMeta.mockReturnValueOnce(new Promise((r) => (finishLoad = r)))
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })))
    h.chatOver = { turns: [user, saved] }
    mount()
    for (const effect of h.effects) effect()
    metaActions.reactToCard.mockResolvedValueOnce({ ok: true, meta: META })
    ;(card(1).props.onReact as (e: string) => void)("👍")
    await vi.waitFor(() => expect(setValues()).toContainEqual(META))
    const STALE = { v: 1, reactions: {}, pins: [], reactedSince: [] }
    finishLoad({ ok: true, meta: STALE })
    await new Promise((r) => setTimeout(r, 0))
    expect(setValues()).not.toContainEqual(STALE)
  })

  it("Reply puts the card, labelled without markdown, above the box; sending carries replyTo and clears it", async () => {
    h.chatOver = { turns: [user, saved] }
    ;(card(1).props.onReply as () => void)()
    const slot = slotSetTo(REPLY)
    expect(slot).toBeGreaterThanOrEqual(0)

    const fetched = vi.fn(async (_url: string, _init?: RequestInit) => new Response(sse(), { status: 200 }))
    vi.stubGlobal("fetch", fetched)
    h.states = ["why?"]
    h.states[slot] = REPLY
    ;(find(mount(), (el) => el.type === Composer)[0].props.onSend as () => void)()
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled())
    expect(JSON.parse(fetched.mock.calls[0][1]!.body as string)).toMatchObject({ text: "why?", replyTo: `${A}#1` })
    expect(h.dispatch.mock.calls[0][0]).toMatchObject({ type: "send", turn: { text: "why?", replyTo: `${A}#1` } })
    expect(h.setters[slot]).toHaveBeenCalledWith(null)
  })

  it("a refused send puts the reply back above the box, with the draft", async () => {
    h.chatOver = { turns: [user, saved] }
    ;(card(1).props.onReply as () => void)()
    const slot = slotSetTo(REPLY)
    h.setters[slot].mockClear()
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: false, message: "Not now." }, { status: 409 })))
    h.states = ["why?"]
    h.states[slot] = REPLY
    ;(find(mount(), (el) => el.type === Composer)[0].props.onSend as () => void)()
    await vi.waitFor(() => expect(h.setters[slot]).toHaveBeenLastCalledWith(REPLY))
    expect(h.setters[slot].mock.calls.map((c) => c[0])).toEqual([null, REPLY])
  })

  it("a reaction or a pin saves and the chips follow the returned marks; a refusal is said under the chat", async () => {
    h.chatOver = { turns: [user, saved] }
    metaActions.reactToCard.mockResolvedValueOnce({ ok: true, meta: META })
    ;(card(1).props.onReact as (e: string) => void)("👍")
    await vi.waitFor(() => expect(setValues()).toContainEqual(META))
    expect(metaActions.reactToCard).toHaveBeenCalledWith("acme", CHAT, `${A}#1`, "👍")
    metaActions.pinCard.mockResolvedValueOnce({ ok: false, message: "That's busy for a moment. Try again." })
    ;(card(0).props.onPin as () => void)()
    await vi.waitFor(() => expect(h.setters[1]).toHaveBeenCalledWith("That's busy for a moment. Try again."))
    expect(metaActions.pinCard).toHaveBeenCalledWith("acme", CHAT, `${A}#0`)
  })

  it("Fork opens the new chat on ok and says the refusal otherwise", async () => {
    const assigned: string[] = []
    vi.stubGlobal("window", { location: { assign: (to: string) => void assigned.push(to) } })
    h.chatOver = { turns: [user, saved] }
    const NEW = "eeeeeeee-1111-4222-8333-444444444444"
    chatActions.forkChat.mockResolvedValueOnce({ ok: true, chatId: NEW })
    ;(card(0).props.onFork as () => void)()
    await vi.waitFor(() => expect(assigned).toEqual([`/c/acme/chat/${NEW}`]))
    expect(chatActions.forkChat).toHaveBeenCalledWith("acme", CHAT, `${A}#0`)
    chatActions.forkChat.mockResolvedValueOnce({ ok: false, message: "Wait for the answer to finish first." })
    ;(card(0).props.onFork as () => void)()
    await vi.waitFor(() => expect(h.setters[1]).toHaveBeenCalledWith("Wait for the answer to finish first."))
  })
})

describe("team mode in the message box", () => {
  const RUN = "11111111-2222-4333-8444-555555555555"
  const composer = () => find(mount(), (el) => el.type === Composer)[0]
  /** The slot of the team toggle's state: the one its onChange(true) sets. */
  const teamSlot = () => {
    ;(composer().props.team as React.ReactElement<{ onChange: (on: boolean) => void }>).props.onChange(true)
    return h.setters.findIndex((s) => s.mock.calls.some((c) => c[0] === "team"))
  }

  it("the toggle sits in the box only where the company can save, off at first", () => {
    const team = composer().props.team as React.ReactElement<{ on: boolean }>
    expect(renderToStaticMarkup(team)).toContain('aria-pressed="false"')
    expect(composer().props.placeholder).toBe("Message Ama…")
    h.stateI = 0
    expect(find(mount({ canSave: false }), (el) => el.type === Composer)[0].props.team).toBeUndefined()
  })

  it("on: the box asks for the work, and Send starts a run instead of a message", async () => {
    const slot = teamSlot()
    expect(slot).toBeGreaterThanOrEqual(0)
    const turn = { v: 1, id: "u9", role: "user", text: "Write the guide", at: "2026-12-10T11:00:00Z", team: RUN }
    const fetched = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ok: true, run: {}, turn }))
    vi.stubGlobal("fetch", fetched)
    h.states = ["Write the guide"]
    h.states[slot] = "team"
    h.setters.forEach((s) => s.mockClear())
    const c = composer()
    expect(c.props.placeholder).toBe("Describe the work for the team")
    ;(c.props.onSend as () => void)()
    await vi.waitFor(() => expect(h.dispatch).toHaveBeenCalledWith({ type: "server", turns: [turn] }))
    expect(fetched.mock.calls[0][0]).toBe("/api/team/acme")
    expect(fetched.mock.calls[0][1]?.method).toBe("POST")
    expect(JSON.parse(fetched.mock.calls[0][1]!.body as string)).toEqual({ chatId: CHAT, request: "Write the guide" })
    expect(h.setters[0]).toHaveBeenCalledWith("")
    expect(h.setters[slot]).toHaveBeenCalledWith(null)
    // No message went to the assistant. (An earlier test's page may still be listening, with a GET.)
    expect(fetched.mock.calls.some(([url, init]) => String(url).startsWith("/api/chat/") && init?.method === "POST")).toBe(false)
  })

  it("a refusal puts the words back and says why; the local gate's error is shown too", async () => {
    const slot = teamSlot()
    for (const [body, status, said] of [
      [{ ok: false, message: "The team is already working in this company. Wait for it to finish, or press Stop." }, 409, "The team is already working in this company. Wait for it to finish, or press Stop."],
      [{ error: "Not from here." }, 403, "Not from here."],
      [{}, 500, "That didn't go through, so nothing changed. Try again."],
    ] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(body, { status })))
      h.states = ["Write the guide"]
      h.states[slot] = "team"
      h.setters.forEach((s) => s.mockClear())
      h.dispatch.mockClear()
      ;(composer().props.onSend as () => void)()
      await vi.waitFor(() => expect(h.setters[1]).toHaveBeenLastCalledWith(said))
      expect(h.setters[0]).toHaveBeenLastCalledWith("Write the guide")
      expect(h.setters[slot]).not.toHaveBeenCalledWith(null)
      expect(h.dispatch).not.toHaveBeenCalled()
    }
  })

  it("a second Send while a team send is pending is ignored", async () => {
    const slot = teamSlot()
    const fetched = vi.fn(() => new Promise<Response>(() => {}))
    vi.stubGlobal("fetch", fetched)
    h.states = ["Write the guide"]
    h.states[slot] = "team"
    ;(composer().props.onSend as () => void)()
    h.states[0] = "typed since"
    ;(composer().props.onSend as () => void)()
    await new Promise((r) => setTimeout(r, 0))
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it("a message with a team run shows the run's card, not an interrupted answer", () => {
    const team: ChatTurn = { v: 1, id: "u9", role: "user", text: "Write the guide", at: "2026-12-10T11:00:00Z", team: RUN }
    const v: ChatViewProps = {
      companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: true, executorId: "claude-code",
      now: new Date("2026-12-10T12:00:00Z"), thread: buildThread([team]), live: null, liveAnswers: [], dropped: {},
      proposals: {}, queued: {}, tips: [], draft: "", notice: null, announcement: "",
      on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() },
    }
    const cards = find(expand(ChatView(v)), (el) => el.type === TeamRunCard)
    expect(cards.map((c) => c.props)).toEqual([{ companyId: "acme", runId: RUN }])
    expect(renderToStaticMarkup(ChatView(v))).not.toContain("Interrupted")
  })
})
