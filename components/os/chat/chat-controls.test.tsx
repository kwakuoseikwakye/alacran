import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the components as functions with scripted hooks.
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, refs: [] as Array<{ current: unknown }>, effects: [] as Array<() => void>, stateI: 0, refI: 0 }))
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
    useEffect: (fn: () => void) => void h.effects.push(fn),
  }
})
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))
const actions = vi.hoisted(() => ({ clearChat: vi.fn(), rememberOpenChat: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/chat/chat-actions", () => actions)

import { DropdownMenu } from "radix-ui"
import { ChatControls, CLEAR_TITLE, CLEARED_KEPT_NOTE, CLEARED_NOTE, CLEARED_NOTE_KEY, InTopBar, MAKE_SKILL_TITLE, clearCopy, type ChatControlsProps } from "./chat-controls"
import { ChatView, type ChatViewProps } from "./company-chat"
import { onMention } from "./files-panel"
import { MENTION_MESSAGE } from "@/lib/os/side-by-side"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { buildThread, draftKey, type ChatTurn } from "@/lib/chat/thread"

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
const buttons = (tree: unknown) => find(tree, (el) => el.type === "button")
const items = (tree: unknown) => find(tree, (el) => el.type === DropdownMenu.Item)
const CHAT = "cccccccc-2222-4333-8444-555555555555"

const props = (over: Partial<ChatControlsProps> = {}): ChatControlsProps => ({
  companyId: "acme", chatId: CHAT, count: 4, earlier: false, busy: false, onSummarize: vi.fn(), onAnnounce: vi.fn(), onNotice: vi.fn(), ...over,
})
const render = (p: ChatControlsProps) => {
  h.stateI = 0
  h.refI = 0
  return ChatControls(p) as unknown as El | null
}

let session: Map<string, string>
let local: Map<string, string>
let replaced: string[]
beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
  h.effects = []
  actions.clearChat.mockReset()
  actions.rememberOpenChat.mockClear()
  session = new Map()
  local = new Map([[draftKey({ companyId: "acme", chatId: CHAT }), "half typed"]])
  replaced = []
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) })
  vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) })
  vi.stubGlobal("window", { location: { replace: (to: string) => void replaced.push(to) } })
})

describe("AC7: Clear chat asks first, says what goes and what stays, and goes to a new chat", () => {
  it("the confirmation's exact copy, singular and plural, and when earlier messages aren't loaded", () => {
    expect(clearCopy(4, false)).toBe("Removes your 4 messages and every reply in this chat. Your company's files and anything you already kept or approved are not changed.")
    expect(clearCopy(1, false)).toBe("Removes your 1 message and every reply in this chat. Your company's files and anything you already kept or approved are not changed.")
    expect(clearCopy(400, true)).toBe(
      "Removes your 400 messages shown here and every earlier one in this chat, with every reply. Your company's files and anything you already kept or approved are not changed."
    )
    const tree = render(props({ count: 3, earlier: true }))
    expect(text(find(tree, (el) => el.type === AlertDialogTitle)[0])).toBe("Clear this chat?")
    expect(text(find(tree, (el) => el.type === AlertDialogDescription)[0])).toBe(clearCopy(3, true))
  })

  it("Cancel does nothing at all", () => {
    const tree = render(props())
    const cancel = find(tree, (el) => el.type === AlertDialogCancel)[0]
    expect(text(cancel)).toBe("Cancel")
    expect(cancel.props.onClick).toBeUndefined()
    expect(actions.clearChat).not.toHaveBeenCalled()
    expect(local.get(draftKey({ companyId: "acme", chatId: CHAT }))).toBe("half typed")
  })

  it("confirming clears, drops the draft, leaves a note and loads a new chat", async () => {
    actions.clearChat.mockResolvedValue({ ok: true, message: "Chat cleared." })
    const confirm = find(render(props()), (el) => el.type === AlertDialogAction)[0]
    expect(text(confirm)).toBe("Clear chat")
    ;(confirm.props.onClick as () => void)()
    await vi.waitFor(() => expect(replaced).toEqual(["/c/acme/chat/new"]))
    expect(actions.clearChat).toHaveBeenCalledWith("acme", CHAT)
    expect(local.has(draftKey({ companyId: "acme", chatId: CHAT }))).toBe(false)
    expect(session.get(CLEARED_NOTE_KEY)).toBe(CLEARED_NOTE)
  })
})

describe("Clear on a chat that was set up or pinned", () => {
  it("stays on that chat, and says its setup is kept", async () => {
    actions.clearChat.mockResolvedValue({ ok: true, message: "Chat cleared.", kept: true })
    ;(find(render(props()), (el) => el.type === AlertDialogAction)[0].props.onClick as () => void)()
    await vi.waitFor(() => expect(replaced).toEqual([`/c/acme/chat/${CHAT}`]))
    expect(session.get(CLEARED_NOTE_KEY)).toBe(CLEARED_KEPT_NOTE)
  })
})

describe("AC12: both modes", () => {
  it("nothing gates the controls on Advanced mode", () => {
    const src = readFileSync(path.join(process.cwd(), "components/os/chat/chat-controls.tsx"), "utf-8")
    expect(src).not.toMatch(/AdvancedOnly|useAdvancedMode|advanced/i)
  })

  it("ChatView with a conversation, its chat id and the handlers renders both controls", () => {
    const turns: ChatTurn[] = [
      { v: 1, id: "u1", role: "user", text: "hello", at: "2026-12-10T10:00:00Z" },
      { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Hi.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:00:05Z" },
    ]
    const compact = vi.fn()
    const announce = vi.fn()
    const v: ChatViewProps = {
      companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: false, executorId: "claude-code",
      now: new Date("2026-12-10T12:00:00Z"), thread: buildThread(turns), live: null, liveAnswers: [], dropped: {}, proposals: {}, queued: {}, tips: [],
      draft: "", notice: null, announcement: "", chatId: CHAT,
      on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn(), compact, announce },
    }
    const controls = find(ChatView(v), (el) => el.type === ChatControls)[0]
    expect(controls.props).toMatchObject({ chatId: CHAT, count: 1, onSummarize: compact, onAnnounce: announce, busy: false })
    expect(items(render(controls.props as ChatControlsProps)).map(text)).toEqual(["Summarize earlier messages", "Clear chat…"])
  })
})

describe("AC13: accessible, and each outcome said once", () => {
  it("the menu opens from one named button, its items are menu items, and the confirmation is the AlertDialog primitive", () => {
    const tree = render(props())
    const trigger = buttons(tree)
    expect(trigger).toHaveLength(1)
    expect(trigger[0].props).toMatchObject({ type: "button", "aria-label": "More for this chat" })
    expect(items(tree).map(text)).toEqual(["Summarize earlier messages", "Clear chat…"])
    expect(find(tree, (el) => el.type === AlertDialog)).toHaveLength(1)
    const src = readFileSync(path.join(process.cwd(), "components/os/chat/chat-controls.tsx"), "utf-8")
    expect(src).toContain('from "@/components/ui/alert-dialog"')
  })

  it("busy disables every item; with no chat yet there is nothing to clear", () => {
    expect(items(render(props({ busy: true, onMakeSkill: vi.fn() }))).every((b) => b.props.disabled === true)).toBe(true)
    expect(items(render(props({ chatId: "new" }))).map(text)).toEqual(["Summarize earlier messages"])
    expect(render(props({ chatId: "new", onSummarize: undefined }))).toBeNull()
  })

  it("the new chat announces the Clear once, even when the effect runs twice, and remembers itself once", () => {
    session.set(CLEARED_NOTE_KEY, CLEARED_NOTE)
    const p = props({ chatId: "new", count: 0 })
    render(p)
    h.effects[0]()
    const second = h.effects.length
    render(p)
    h.effects[second]()
    expect(p.onAnnounce).toHaveBeenCalledTimes(1)
    expect(p.onAnnounce).toHaveBeenCalledWith(CLEARED_NOTE)
    expect(session.has(CLEARED_NOTE_KEY)).toBe(false)
    expect(actions.rememberOpenChat).toHaveBeenCalledTimes(1)
    expect(actions.rememberOpenChat).toHaveBeenCalledWith("acme", "new")
  })

  // Side by side (2026-12-25): four panes would fight over which chat the next launch opens.
  it("in a pane it tells the page around it which chat it is, and is not remembered for the next launch", () => {
    const parent = { postMessage: vi.fn() }
    vi.stubGlobal("window", { self: 1, top: 2, parent, location: { origin: "http://127.0.0.1:3000" } })
    render(props())
    h.effects[0]()
    expect(parent.postMessage).toHaveBeenCalledWith({ type: "alacran:pane-chat", chatId: props().chatId }, "http://127.0.0.1:3000")
    expect(actions.rememberOpenChat).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it("in a pane, a file mentioned in the Files panel around it reaches this chat, and only from there", () => {
    const parent = { postMessage: vi.fn() }
    let hear: (event: unknown) => void = () => {}
    vi.stubGlobal("window", { self: 1, top: 2, parent, location: { origin: "http://127.0.0.1:3000" }, addEventListener: (_: string, fn: typeof hear) => void (hear = fn), removeEventListener: () => {} })
    const got: string[] = []
    const stop = onMention((rel) => got.push(rel))
    render(props())
    h.effects[1]()
    const event = { origin: "http://127.0.0.1:3000", source: parent as unknown, data: { type: MENTION_MESSAGE, rel: "notes/plan.md" } }
    hear({ ...event, source: {} })
    hear({ ...event, origin: "https://evil.test" })
    expect(got).toEqual([])
    hear(event)
    expect(got).toEqual(["notes/plan.md"])
    stop()
    vi.unstubAllGlobals()
  })

  it("a refused Clear is said once and nothing else happens", async () => {
    const refusal = "I'm still answering in this chat, so nothing was cleared. Try again when the answer is done."
    actions.clearChat.mockResolvedValue({ ok: false, message: refusal })
    const p = props()
    ;(find(render(p), (el) => el.type === AlertDialogAction)[0].props.onClick as () => void)()
    await vi.waitFor(() => expect(p.onAnnounce).toHaveBeenCalledTimes(1))
    expect(p.onAnnounce).toHaveBeenCalledWith(refusal)
    expect(p.onNotice).toHaveBeenCalledWith(refusal)
    expect(replaced).toEqual([])
    expect(local.get(draftKey({ companyId: "acme", chatId: CHAT }))).toBe("half typed")
  })
})

describe("review round 1", () => {
  const view = (turns: ChatTurn[], over: Partial<ChatViewProps> = {}): ChatViewProps => ({
    companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: true, executorId: "claude-code",
    now: new Date("2026-12-10T12:00:00Z"), thread: buildThread(turns), live: null, liveAnswers: [], dropped: {}, proposals: {}, queued: {}, tips: [],
    draft: "", notice: null, announcement: "", chatId: CHAT,
    on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn(), compact: vi.fn(), announce: vi.fn(), makeSkill: vi.fn() },
    ...over,
  })
  const q = (n: number): ChatTurn[] => [
    { v: 1, id: `u${n}`, role: "user", text: `question ${n}`, at: "2026-12-10T10:00:00Z" },
    { v: 1, id: `a${n}`, role: "assistant", replyTo: `u${n}`, status: "finished", text: `answer ${n}`, sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:00:05Z" },
  ]

  it("Clear chat says what it does before it is pressed, and pressing it asks first", () => {
    const clear = items(render(props())).find((b) => text(b) === "Clear chat…")!
    expect(clear.props.title).toBe(CLEAR_TITLE)
    expect(CLEAR_TITLE).toBe("Removes this chat's messages after you confirm. Your company's files are not changed.")
    ;(clear.props.onSelect as () => void)()
    expect(h.setters[1]).toHaveBeenCalledWith(true)
    expect(actions.clearChat).not.toHaveBeenCalled()
  })

  // Item 9 (2026-12-10): occasional actions, so one ⋯ menu in the chat's top bar instead of a row on screen.
  it("Make a skill, Summarize and Clear share one ⋯ menu, drawn into the top bar", () => {
    const tree = ChatView(view(q(1)))
    const bars = find(tree, (el) => el.type === InTopBar)
    expect(bars).toHaveLength(1)
    const controls = find(bars[0], (el) => el.type === ChatControls)
    expect(controls).toHaveLength(1)
    const menu = items(render(controls[0].props as ChatControlsProps))
    expect(menu.map(text)).toEqual(["Make a skill from this chat", "Summarize earlier messages", "Clear chat…"])
    expect(menu[0].props.title).toBe(MAKE_SKILL_TITLE)
    // No row of text buttons is left under the message box.
    expect(find(tree, (el) => el.props.className === "chat-controls")).toEqual([])
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")
    expect(css).toContain(".chat-menu-slot { display: contents; }")
  })

  it("the dialog's footer leaves room for the primary button's 2px halo, so nothing scrolls", () => {
    expect(find(render(props()), (el) => el.type === AlertDialogFooter)[0].props.className).toBe("pb-0.5")
  })

  it("the Clear count is the person's own messages: four questions and a summary read as 4", () => {
    const turns: ChatTurn[] = [
      ...q(1), ...q(2), ...q(3),
      { v: 1, id: "s1", role: "user", text: "Summarize earlier messages.", at: "2026-12-10T10:01:00Z", request: "compact" },
      { v: 1, id: "s2", role: "assistant", replyTo: "s1", status: "finished", text: "We talked.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:01:05Z" },
      ...q(4),
    ]
    const controls = find(ChatView(view(turns)), (el) => el.type === ChatControls)[0]
    expect(controls.props.count).toBe(4)
    expect(text(find(render(controls.props as ChatControlsProps), (el) => el.type === AlertDialogDescription)[0])).toMatch(/^Removes your 4 messages and every reply in this chat\./)
  })
})
