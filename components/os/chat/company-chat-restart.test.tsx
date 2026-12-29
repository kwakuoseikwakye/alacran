import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the components as functions with scripted hooks (the dictation-session harness).
const h = vi.hoisted(() => ({
  states: [] as unknown[],
  setters: [] as Array<ReturnType<typeof vi.fn>>,
  refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<() => void | (() => void)>,
  stateI: 0,
  refI: 0,
  chatOver: {} as Record<string, unknown>,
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
    useReducer: (_r: unknown, arg: unknown, init: (a: unknown) => object) => [{ ...init(arg), ...h.chatOver }, vi.fn()],
    useContext: () => null,
  }
})
// The chat reads its marks on open; never the real data directory here.
vi.mock("@/lib/chat/meta-actions", () => ({ getChatMeta: vi.fn(async () => ({ ok: false })), reactToCard: vi.fn(), pinCard: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))
vi.mock("@/lib/chat/chat-actions", () => ({ clearChat: vi.fn(), rememberOpenChat: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/voice/reader", async (orig) => {
  const real = await orig<typeof import("@/lib/voice/reader")>()
  return { ...real, readAloud: vi.fn(async () => null) }
})

import { CompanyChat, ChatView, type ChatViewProps, type CompanyChatProps } from "./company-chat"
import { ChatControls, SummaryNote } from "./chat-controls"
import * as reader from "@/lib/voice/reader"
import { buildThread, COMPACT_MESSAGE, draftKey, SUMMARIZED_NOTE, type AssistantTurn, type ChatTurn } from "@/lib/chat/thread"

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
const text = (n: unknown): string => (typeof n === "string" ? n : Array.isArray(n) ? n.map(text).join("") : n && typeof n === "object" && "props" in n ? text((n as El).props.children) : "")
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
const view = (over: Partial<ChatViewProps> = {}): ChatViewProps => ({
  companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: true, executorId: "claude-code",
  now: new Date("2026-12-10T12:00:00Z"), thread: [], live: null, liveAnswers: [], dropped: {}, proposals: {}, queued: {}, tips: [],
  draft: "", notice: null, announcement: "",
  on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() },
  ...over,
})
const user = (id: string, text: string, extra: Record<string, unknown> = {}): ChatTurn => ({ v: 1, id, role: "user", text, at: "2026-12-10T10:00:00Z", ...extra }) as ChatTurn
const answer = (id: string, to: string, status: AssistantTurn["status"], text: string): AssistantTurn => ({
  v: 1, id, role: "assistant", replyTo: to, status, text, sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:00:05Z",
})
/** Reply is drawn by ChatView as an element; its body is a plain function of its props. */
const replyOf = (tree: unknown, userId: string) => {
  const el = find(tree, (e) => "entry" in e.props && "v" in e.props && (e.props.entry as { user: { id: string } }).user.id === userId)[0]
  return (el.type as (p: unknown) => unknown)(el.props)
}

beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
  h.effects = []
  h.chatOver = {}
  vi.unstubAllGlobals()
})

describe("AC3: the unsent draft comes back after a restart", () => {
  it.each([["an existing chat", CHAT], ["a brand-new chat with no messages yet", "new"]])("%s", (_name, chatId) => {
    const stored = new Map([[draftKey({ companyId: "acme", chatId }), "Half a thought"]])
    vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: () => {}, removeItem: () => {} })
    mount({ chatId })
    for (const effect of h.effects) effect()
    // The draft is the chat's first state slot.
    expect(h.setters[0]).toHaveBeenCalledWith("Half a thought")
  })
})

describe("AC4: a stopped answer can be asked again", () => {
  it("Try again sits beside Stopped. and asks the same message", () => {
    const on = view().on
    const tree = ChatView(view({ on, thread: buildThread([user("u1", "hello"), answer("a1", "u1", "stopped", "Half an ans")]) }))
    const reply = replyOf(tree, "u1")
    const stopped = find(reply, (el) => el.props.className === "chat-stopped")[0]
    expect(text(stopped)).toContain("Stopped.")
    const again = find(stopped, (el) => el.type === "button")[0]
    expect(text(again)).toBe("Try again")
    expect(again.props.title).toBe("Sends the same message again for a full answer.")
    ;(again.props.onClick as () => void)()
    expect(on.retry).toHaveBeenCalledWith("u1", "hello")
    // Not while another answer is being written.
    const busy = replyOf(ChatView(view({ live: { turnId: "u9", text: "" }, thread: buildThread([user("u1", "hello"), answer("a1", "u1", "stopped", "x")]) })), "u1")
    expect(find(busy, (el) => el.type === "button")[0].props.disabled).toBe(true)
  })
})

describe("AC6: Show earlier messages", () => {
  it("a link at the top of the log, only when there is more", () => {
    const thread = buildThread([user("u1", "hello")])
    const link = find(ChatView(view({ thread, earlierHref: `/c/acme/chat/${CHAT}?earlier=1` })), (el) => el.props.className === "chat-earlier")[0]
    expect(link.props).toMatchObject({ href: `/c/acme/chat/${CHAT}?earlier=1`, scroll: false })
    expect(text(link)).toBe("Show earlier messages")
    // Pressing it notes where the conversation begins, so the chat can go to what is put in above.
    const on = { ...view().on, earlier: vi.fn() }
    expect(find(ChatView(view({ thread, on, earlierHref: "/x" })), (el) => el.props.className === "chat-earlier")[0].props.onClick).toBe(on.earlier)
    expect(find(ChatView(view({ thread })), (el) => el.props.className === "chat-earlier")).toEqual([])
  })
})

describe("AC9: a summary in the chat", () => {
  it("is a note that opens to the summary, at its place, with the messages before it still shown", () => {
    const thread = buildThread([
      user("u1", "EARLY message"), answer("a1", "u1", "finished", "Early answer"),
      user("u2", COMPACT_MESSAGE, { request: "compact" }), answer("a2", "u2", "finished", "The summary text."),
      user("u3", "Later message"),
    ])
    const tree = ChatView(view({ thread }))
    const notes = find(tree, (el) => el.type === SummaryNote)
    expect(notes.map((n) => n.props.text)).toEqual(["The summary text."])
    expect(find(tree, (el) => el.props.className === "chat-user").map(text)).toEqual(["EARLY message", "Later message"])
    const note = SummaryNote({ text: "The summary text." }) as unknown as El
    expect(note.type).toBe("details")
    expect(text(find(note, (el) => el.type === "summary")[0])).toBe(SUMMARIZED_NOTE)
    // A summary still being written, or one that failed, is an ordinary exchange.
    const live = buildThread([user("u1", "x"), user("u2", COMPACT_MESSAGE, { request: "compact" })])
    expect(find(ChatView(view({ thread: live, live: { turnId: "u2", text: "" } })), (el) => el.type === SummaryNote)).toEqual([])
  })

  it("Summarize asks the route for a compact request; the end is announced as done and never read aloud", async () => {
    vi.mocked(reader.readAloud).mockClear()
    const frame = `data: ${JSON.stringify({ type: "end", answer: { ...answer("a9", "u9", "finished", "Summary words."), replyTo: "11111111-1111-4111-8111-111111111111" } })}\n\n`
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(frame, { status: 200 }))
    vi.stubGlobal("fetch", fetched)
    vi.stubGlobal("crypto", { randomUUID: () => "11111111-1111-4111-8111-111111111111" })
    h.chatOver = { turns: [user("u1", "hello"), answer("a1", "u1", "finished", "Hi.")] }
    const tree = mount({ readAloud: true })
    const controls = find(tree, (el) => el.type === ChatControls)[0]
    expect(controls.props.chatId).toBe(CHAT)
    ;(controls.props.onSummarize as () => void)()
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled())
    expect(JSON.parse(fetched.mock.calls[0][1].body as string)).toMatchObject({ text: COMPACT_MESSAGE, request: "compact" })
    // announcement is the chat's third state slot.
    await vi.waitFor(() => expect(h.setters[2]).toHaveBeenCalledWith(SUMMARIZED_NOTE))
    expect(h.setters[2]).toHaveBeenCalledTimes(1)
    expect(reader.readAloud).not.toHaveBeenCalled()
    // The draft box is left as it is.
    expect(h.setters[0]).not.toHaveBeenCalled()
  })
})
