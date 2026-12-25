import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the components as functions with scripted hooks (chat-controls.test.tsx's style).
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, refs: [] as Array<{ current: unknown }>, effects: [] as Array<() => void | (() => void)>, stateI: 0, refI: 0 }))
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
vi.mock("next/link", () => ({ default: "a" }))
const actions = vi.hoisted(() => ({ archiveChat: vi.fn(), unarchiveChat: vi.fn(), deleteChat: vi.fn(), searchChats: vi.fn(), pinChat: vi.fn(), clearChat: vi.fn(), rememberOpenChat: vi.fn() }))
vi.mock("@/lib/chat/chat-actions", () => actions)
const meta = vi.hoisted(() => ({ renameChat: vi.fn() }))
vi.mock("@/lib/chat/meta-actions", () => meta)

import { DropdownMenu } from "radix-ui"
import { Tip } from "@/components/os/tip"
import { AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { CLEARED_NOTE_KEY } from "@/components/os/chat/chat-controls"
import { ChatRowMenu, ChatSearchField, ChatSearchResults, DELETE_COPY, DELETED_NOTE, SEARCH_DELAY_MS, SWIPE_COMMIT_PX, swipeOffset, swipeOutcome, type ChatRowMenuProps } from "./sidebar-chats"
import { ChatSetupDialog } from "@/components/os/chat/chat-setup"
import { draftKey } from "@/lib/chat/thread"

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
const DRAFT = draftKey({ companyId: "acme", chatId: CHAT })

const props = (over: Partial<ChatRowMenuProps> = {}): ChatRowMenuProps => ({
  companyId: "acme", chat: { chatId: CHAT, title: "Plan the dinner" }, onScreen: false, onChanged: vi.fn(), focusElsewhere: vi.fn(), children: "row link", ...over,
})
const run = <T,>(fn: () => T): T => {
  h.stateI = 0
  h.refI = 0
  return fn()
}
const menu = (p: ChatRowMenuProps) => run(() => ChatRowMenu(p) as unknown as El)
const items = (tree: unknown) => find(tree, (el) => el.type === DropdownMenu.Item)
// By label, so a new item doesn't shift what each test presses: Rename… leads the menu.
const named = (tree: unknown, label: RegExp) => items(tree).find((el) => label.test(text(el)))!
const archiveItem = (tree: unknown) => named(tree, /^(Archive|Unarchive)$/)
const deleteItem = (tree: unknown) => named(tree, /^Delete…$/)

let session: Map<string, string>
let local: Map<string, string>
let replaced: string[]
beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
  h.effects = []
  for (const fn of Object.values(actions)) fn.mockReset()
  session = new Map()
  local = new Map([[DRAFT, "half typed"]])
  replaced = []
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) })
  vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) })
  vi.stubGlobal("window", { location: { replace: (to: string) => void replaced.push(to) } })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("AC1: each chat row's menu", () => {
  it("one ⋯ button, named for the chat, then Archive and Delete… (last, destructive)", () => {
    const tree = menu(props())
    const buttons = find(tree, (el) => el.type === "button")
    expect(buttons).toHaveLength(1)
    expect(buttons[0].props).toMatchObject({ type: "button", "aria-label": "More for Plan the dinner" })
    expect(items(tree).map(text)).toEqual(["Pin to top", "Set up…", "Rename…", "Archive", "Delete…"])
    // Where the sidebar offers it (advanced mode), one more.
    const beside = named(menu(props({ besideHref: "/c/acme/side-by-side?add=x" })), /^Open side by side$/)
    expect(find(beside, (el) => "href" in el.props)[0].props.href).toBe("/c/acme/side-by-side?add=x")
    expect(deleteItem(tree).props["data-destructive"]).toBe("")
    expect(archiveItem(tree).props["data-destructive"]).toBeUndefined()
    // The row's link is a sibling of the menu, never wrapped by the button (both ride the swipe's sliding layer).
    const slide = find(tree, (el) => el.props.className === "app-sidebar-chat-slide")[0]
    expect(slide.props.children).toEqual(expect.arrayContaining(["row link"]))
  })

  it("a right-click on the row opens the menu instead of the browser's; one bubbling from the portalled menu is ignored", () => {
    const tree = menu(props())
    const onContextMenu = tree.props.onContextMenu as (e: unknown) => void
    const preventDefault = vi.fn()
    onContextMenu({ currentTarget: { contains: () => true }, target: {}, preventDefault })
    expect(preventDefault).toHaveBeenCalled()
    expect(h.setters[0]).toHaveBeenCalledWith(true)

    h.setters[0].mockClear()
    const portal = vi.fn()
    onContextMenu({ currentTarget: { contains: () => false }, target: {}, preventDefault: portal })
    expect(portal).not.toHaveBeenCalled()
    expect(h.setters[0]).not.toHaveBeenCalled()
  })

  it("the menu is controlled by that state", () => {
    h.states[0] = true
    expect(find(menu(props()), (el) => el.type === DropdownMenu.Root)[0].props.open).toBe(true)
  })
})

// Owner, 2026-12-18: swipe actions on the sidebar's chat list.
describe("swipe a chat", () => {
  it("acts only past the stop, and never pins from Archived", () => {
    expect(swipeOutcome(-SWIPE_COMMIT_PX, true)).toBe("end")
    expect(swipeOutcome(SWIPE_COMMIT_PX, true)).toBe("start")
    expect(swipeOutcome(SWIPE_COMMIT_PX - 1, true)).toBeNull()
    expect(swipeOutcome(-(SWIPE_COMMIT_PX - 1), true)).toBeNull()
    expect(swipeOutcome(200, false)).toBeNull()
  })

  it("follows the finger, rubber-bands far out, and barely gives on a side with no action", () => {
    expect(swipeOffset(-60, true)).toBe(-60)
    expect(swipeOffset(-350, true)).toBe(-200)
    expect(swipeOffset(300, false)).toBeLessThanOrEqual(12)
  })

  const touch = (x: number, y = 0) => ({ pointerType: "touch", pointerId: 1, clientX: x, clientY: y, currentTarget: { setPointerCapture: vi.fn() } })
  const swipeBy = (tree: El, dx: number, pointerType = "touch") => {
    const p = tree.props as Record<string, (e: unknown) => void>
    p.onPointerDown({ ...touch(100), pointerType })
    p.onPointerMove({ ...touch(100 + dx / 2), pointerType })
    p.onPointerMove({ ...touch(100 + dx), pointerType })
    p.onPointerUp({ ...touch(100 + dx), pointerType })
  }

  it("a swipe right pins, and a swipe left archives once the row has slid out", async () => {
    actions.pinChat.mockResolvedValue({ ok: true, message: "Pinned." })
    swipeBy(menu(props()), 100)
    expect(actions.pinChat).toHaveBeenCalledWith("acme", CHAT, true)

    vi.useFakeTimers()
    try {
      actions.archiveChat.mockResolvedValue({ ok: true, message: "Archived." })
      swipeBy(menu(props()), -100)
      expect(actions.archiveChat).not.toHaveBeenCalled()
      await vi.runAllTimersAsync()
      expect(actions.archiveChat).toHaveBeenCalledWith("acme", CHAT)
    } finally {
      vi.useRealTimers()
    }
  })

  it("a short swipe, a vertical drag or a mouse drag does nothing", async () => {
    swipeBy(menu(props()), SWIPE_COMMIT_PX - 10)
    swipeBy(menu(props()), 120, "mouse")
    const p = menu(props()).props as Record<string, (e: unknown) => void>
    p.onPointerDown(touch(100, 0))
    p.onPointerMove(touch(102, 40))
    p.onPointerUp(touch(220, 40))
    await new Promise((r) => setTimeout(r, 10))
    expect(actions.pinChat).not.toHaveBeenCalled()
    expect(actions.archiveChat).not.toHaveBeenCalled()
  })

  it("Archived rows swipe left to unarchive and have no pin side", async () => {
    vi.useFakeTimers()
    try {
      actions.unarchiveChat.mockResolvedValue({ ok: true, message: "Unarchived." })
      const tree = menu(props({ archived: true }))
      expect(find(tree, (el) => el.props["data-side"] === "start")).toHaveLength(0)
      swipeBy(tree, -100)
      await vi.runAllTimersAsync()
      expect(actions.unarchiveChat).toHaveBeenCalledWith("acme", CHAT)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("Pin and Set up…", () => {
  it("Pin to top pins; a pinned chat offers Unpin", async () => {
    actions.pinChat.mockResolvedValue({ ok: true, message: "Chat pinned to the top." })
    const p = props()
    ;(named(menu(p), /^Pin to top$/).props.onSelect as () => void)()
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith("Chat pinned to the top.", true))
    const pinned = props({ chat: { ...p.chat, pinned: true } })
    ;(named(menu(pinned), /^Unpin$/).props.onSelect as () => void)()
    expect(actions.pinChat.mock.calls).toEqual([["acme", CHAT, true], ["acme", CHAT, false]])
  })
  it("a refusal is reported, not as a change", async () => {
    actions.pinChat.mockRejectedValue(new Error("boom"))
    const p = props()
    ;(named(menu(p), /^Pin to top$/).props.onSelect as () => void)()
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith(expect.stringMatching(/Try again/), false))
  })
  it("Set up… opens this chat's setup, and a save is reported as a change", () => {
    const p = props()
    ;(named(menu(p), /^Set up…$/).props.onSelect as () => void)()
    expect(h.setters[6]).toHaveBeenCalledWith(true)
    h.states[6] = true
    const dialog = find(menu(p), (el) => el.type === ChatSetupDialog)[0]
    expect(dialog.props).toMatchObject({ companyId: "acme", chatId: CHAT, open: true })
    ;(dialog.props.onSaved as (r: unknown) => void)({ chatId: CHAT, message: "Chat set up." })
    expect(p.onChanged).toHaveBeenCalledWith("Chat set up.", true)
  })
})

describe("Rename… (owner, 2026-12-13)", () => {
  it("opens the rename dialog with the chat's title, saves the typed name and reports a change", async () => {
    meta.renameChat.mockReset().mockResolvedValue({ ok: true, message: "Chat renamed." })
    const p = props()
    ;(named(menu(p), /^Rename…$/).props.onSelect as () => void)()
    // useState order: open, confirming, pending, error, renaming, name.
    expect(h.setters[5]).toHaveBeenCalledWith("Plan the dinner")
    expect(h.setters[4]).toHaveBeenCalledWith(true)
    h.states[4] = true
    h.states[5] = "Dinner, Friday"
    const form = find(menu(p), (el) => el.type === "form")[0]
    ;(form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} })
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith("Chat renamed.", true))
    expect(meta.renameChat).toHaveBeenCalledWith("acme", CHAT, "Dinner, Friday")
    expect(h.setters[4]).toHaveBeenCalledWith(false)
  })

  it("a refusal stays in the dialog with the server's sentence, not as a change", async () => {
    meta.renameChat.mockReset().mockResolvedValue({ ok: false, message: "That name has hidden characters in it. Type it again." })
    const p = props()
    h.states[4] = true
    const form = find(menu(p), (el) => el.type === "form")[0]
    ;(form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => {} })
    await vi.waitFor(() => expect(h.setters[3]).toHaveBeenCalledWith("That name has hidden characters in it. Type it again."))
    expect(p.onChanged).not.toHaveBeenCalled()
    expect(h.setters[4]).not.toHaveBeenCalledWith(false)
  })
})

describe("AC8, AC9: Archive and Unarchive", () => {
  it("Archive calls the action and reports the result as a change", async () => {
    actions.archiveChat.mockResolvedValue({ ok: true, message: "Chat archived. Find it under Archived." })
    const p = props()
    ;(archiveItem(menu(p)).props.onSelect as () => void)()
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith("Chat archived. Find it under Archived.", true))
    expect(actions.archiveChat).toHaveBeenCalledWith("acme", CHAT)
  })

  it("an archived row offers Unarchive and Delete…", async () => {
    actions.unarchiveChat.mockResolvedValue({ ok: true, message: "Chat moved back to your chats." })
    const p = props({ archived: true })
    const tree = menu(p)
    expect(items(tree).map(text)).toEqual(["Set up…", "Rename…", "Unarchive", "Delete…"])
    ;(archiveItem(tree).props.onSelect as () => void)()
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith("Chat moved back to your chats.", true))
    expect(actions.archiveChat).not.toHaveBeenCalled()
  })

  it("a refusal or a rejected call is reported, not as a change", async () => {
    actions.archiveChat.mockRejectedValue(new Error("boom"))
    const p = props()
    ;(archiveItem(menu(p)).props.onSelect as () => void)()
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith(expect.stringMatching(/^[A-Z].*\.$/), false))
  })
})

describe("focus after Archive or Unarchive", () => {
  const closeMenu = (tree: El) => {
    const content = find(tree, (el) => el.type === DropdownMenu.Content)[0]
    const preventDefault = vi.fn()
    ;(content.props.onCloseAutoFocus as (e: unknown) => void)({ preventDefault })
    return preventDefault
  }

  it.each([false, true])("the menu's close hands focus to New chat, not back to the row's ⋯ (archived %s)", (archived) => {
    actions.archiveChat.mockResolvedValue({ ok: true, message: "Chat archived." })
    actions.unarchiveChat.mockResolvedValue({ ok: true, message: "Chat moved back." })
    const p = props({ archived })
    const tree = menu(p)
    ;(archiveItem(tree).props.onSelect as () => void)()
    expect(closeMenu(tree)).toHaveBeenCalled()
    expect(p.focusElsewhere).toHaveBeenCalledTimes(1)
    // Once only: a later plain close (Esc) returns focus to the ⋯ as usual.
    expect(closeMenu(tree)).not.toHaveBeenCalled()
    expect(p.focusElsewhere).toHaveBeenCalledTimes(1)
  })

  it("closing the menu without an action, or for Delete…, leaves focus to Radix", () => {
    const p = props()
    const tree = menu(p)
    expect(closeMenu(tree)).not.toHaveBeenCalled()
    ;(deleteItem(tree).props.onSelect as () => void)()
    expect(closeMenu(tree)).not.toHaveBeenCalled()
    expect(p.focusElsewhere).not.toHaveBeenCalled()
  })

  it("the ⋯ says what it holds", () => {
    expect(find(menu(props()), (el) => el.type === Tip)[0].props.text).toBe("More for this chat: pin, set up, rename, archive, or delete it")
  })
})

describe("AC3: Delete asks first", () => {
  it("Delete… opens the confirmation, which names the chat and says it goes to the trash and what stays", () => {
    const tree = menu(props())
    ;(deleteItem(tree).props.onSelect as () => void)()
    expect(h.setters[1]).toHaveBeenCalledWith(true)
    expect(text(find(tree, (el) => el.type === AlertDialogTitle)[0])).toBe("Delete “Plan the dinner”?")
    expect(text(find(tree, (el) => el.type === AlertDialogDescription)[0])).toBe(DELETE_COPY)
    expect(DELETE_COPY).toContain("Alacrán's trash")
    expect(DELETE_COPY).toContain("company's files")
    expect(DELETE_COPY).toContain("approved")
  })

  it("Cancel does nothing at all", () => {
    const cancel = find(menu(props()), (el) => el.type === AlertDialogCancel)[0]
    expect(text(cancel)).toBe("Cancel")
    expect(cancel.props.onClick).toBeUndefined()
    expect(actions.deleteChat).not.toHaveBeenCalled()
    expect(local.get(DRAFT)).toBe("half typed")
  })

  it("the confirm button is the destructive one", () => {
    const action = find(menu(props()), (el) => el.type === AlertDialogAction)[0]
    expect(action.props.variant).toBe("destructive")
    expect(text(action)).toBe("Delete chat")
  })
})

const confirm = (p: ChatRowMenuProps) => {
  const action = find(menu(p), (el) => el.type === AlertDialogAction)[0]
  const preventDefault = vi.fn()
  ;(action.props.onClick as (e: unknown) => void)({ preventDefault })
  expect(preventDefault).toHaveBeenCalled()
}

describe("AC5: after a delete", () => {
  it("of the chat on screen: drops the draft, leaves a note and loads a new chat, as Clear does", async () => {
    actions.deleteChat.mockResolvedValue({ ok: true, message: "Chat deleted. It's in Alacrán's trash." })
    const p = props({ onScreen: true })
    confirm(p)
    await vi.waitFor(() => expect(replaced).toEqual(["/c/acme/chat/new"]))
    expect(actions.deleteChat).toHaveBeenCalledWith("acme", CHAT)
    expect(local.has(DRAFT)).toBe(false)
    expect(session.get(CLEARED_NOTE_KEY)).toBe(DELETED_NOTE)
    expect(p.onChanged).not.toHaveBeenCalled()
  })

  it("of another chat: the open chat stays put, the dialog closes and the sidebar is told", async () => {
    actions.deleteChat.mockResolvedValue({ ok: true, message: "Chat deleted. It's in Alacrán's trash." })
    const p = props()
    confirm(p)
    await vi.waitFor(() => expect(p.onChanged).toHaveBeenCalledWith("Chat deleted. It's in Alacrán's trash.", true))
    expect(replaced).toEqual([])
    expect(h.setters[1]).toHaveBeenCalledWith(false)
    expect(local.has(DRAFT)).toBe(false)
    // Focus is not handed back to a row that is about to vanish: it goes to New chat.
    const content = find(menu(p), (el) => el.type === AlertDialogContent)[0]
    const preventDefault = vi.fn()
    ;(content.props.onCloseAutoFocus as (e: unknown) => void)({ preventDefault })
    expect(preventDefault).toHaveBeenCalled()
    expect(p.focusElsewhere).toHaveBeenCalledTimes(1)
  })
})

describe("AC6: a refused delete stays in the dialog", () => {
  it("shows the server's sentence, moves nowhere, tells no one and keeps the draft", async () => {
    const message = "I'm still answering in this chat, so nothing was deleted. Try again when the answer is done."
    actions.deleteChat.mockResolvedValue({ ok: false, message })
    const p = props({ onScreen: true })
    confirm(p)
    await vi.waitFor(() => expect(h.setters[3]).toHaveBeenCalledWith(message))
    expect(replaced).toEqual([])
    expect(p.onChanged).not.toHaveBeenCalled()
    expect(local.get(DRAFT)).toBe("half typed")
    h.states[3] = message
    const alert = find(menu(p), (el) => el.props.role === "alert")[0]
    expect(text(alert)).toBe(message)
  })

  it("can't be dismissed while the delete is running", () => {
    h.states[2] = true
    const root = find(menu(props()), (el) => typeof el.props.onOpenChange === "function" && "open" in el.props && el.type !== DropdownMenu.Root)[0]
    ;(root.props.onOpenChange as (o: boolean) => void)(false)
    expect(h.setters[1]).not.toHaveBeenCalled()
  })
})

describe("AC12, AC13: Search chats", () => {
  const field = (value: string, onChange = vi.fn()) => ({ tree: run(() => ChatSearchField({ value, onChange }) as unknown as El), onChange })

  it("Esc with text clears it and stops there (the drawer stays open); Esc with no text is left alone", () => {
    const { tree, onChange } = field("plan")
    const input = find(tree, (el) => el.type === "input")[0]
    const e = { key: "Escape", preventDefault: vi.fn(), stopPropagation: vi.fn() }
    ;(input.props.onKeyDown as (e: unknown) => void)(e)
    expect(onChange).toHaveBeenCalledWith("")
    expect(e.stopPropagation).toHaveBeenCalled()
    expect(e.preventDefault).toHaveBeenCalled()

    const empty = field("")
    const quiet = { key: "Escape", preventDefault: vi.fn(), stopPropagation: vi.fn() }
    ;(find(empty.tree, (el) => el.type === "input")[0].props.onKeyDown as (e: unknown) => void)(quiet)
    expect(empty.onChange).not.toHaveBeenCalled()
    expect(quiet.stopPropagation).not.toHaveBeenCalled()
    expect(find(empty.tree, (el) => el.props["aria-label"] === "Clear search")).toHaveLength(0)
  })

  it("the × clears the search", () => {
    const { tree, onChange } = field("plan")
    const clear = find(tree, (el) => el.props["aria-label"] === "Clear search")[0]
    ;(clear.props.onClick as () => void)()
    expect(onChange).toHaveBeenCalledWith("")
  })

  it("searches after a short pause, and drops a reply that arrives after the query changed", async () => {
    vi.useFakeTimers()
    actions.searchChats.mockResolvedValue({ ok: true, results: [] })
    run(() => ChatSearchResults({ companyId: "acme", query: "plan" }))
    const cleanup = h.effects[0]() as () => void
    vi.advanceTimersByTime(SEARCH_DELAY_MS - 1)
    expect(actions.searchChats).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(actions.searchChats).toHaveBeenCalledWith("acme", "plan")
    cleanup()
    await vi.runAllTimersAsync()
    expect(h.setters[0]).not.toHaveBeenCalled()
  })

  it("results are links to each chat, with an Archived tag on the snippet line, and snippets as plain text", () => {
    h.states = [{ results: [
      { chatId: CHAT, title: "Plan the dinner", snippet: "<b>x</b> **y**", archived: true },
      { chatId: "dddddddd-2222-4333-8444-555555555555", title: "Plan B", snippet: "", archived: false },
    ] }, false]
    const tree = run(() => ChatSearchResults({ companyId: "acme", query: "plan" }) as unknown as El)
    const links = find(tree, (el) => el.type === "a")
    expect(links.map((l) => l.props.href)).toEqual([`/c/acme/chat/${CHAT}`, "/c/acme/chat/dddddddd-2222-4333-8444-555555555555"])
    expect(find(links[1], (el) => el.props.className === "app-sidebar-tag")).toHaveLength(0)
    // The tag sits on the snippet line, never beside the title, so it takes no width from it.
    const title = find(links[0], (el) => el.props.className === "app-sidebar-result-title")[0]
    expect(find(title, (el) => el.props.className === "app-sidebar-tag")).toHaveLength(0)
    const snippet = find(links[0], (el) => el.props.className === "app-sidebar-snippet")[0]
    expect(find(snippet, (el) => el.props.className === "app-sidebar-tag").map(text)).toEqual(["Archived"])
    expect((snippet.props.children as unknown[])[1]).toBe("<b>x</b> **y**")
    expect(text(find(tree, (el) => el.props.role === "status")[0])).toBe("2 chats match")
  })

  it("no matches says so; searching says so; a failure shows a sentence", async () => {
    h.states = [{ results: [] }, false]
    expect(text(find(run(() => ChatSearchResults({ companyId: "acme", query: "zz" }) as unknown as El), (el) => el.props.role === "status")[0])).toBe("No chats match")
    h.states = [null, true]
    expect(text(find(run(() => ChatSearchResults({ companyId: "acme", query: "zz" }) as unknown as El), (el) => el.props.role === "status")[0])).toBe("Searching…")

    vi.useFakeTimers()
    h.states = []
    actions.searchChats.mockRejectedValue(new Error("digest 123"))
    run(() => ChatSearchResults({ companyId: "acme", query: "zz" }))
    h.effects[0]()
    await vi.runAllTimersAsync()
    expect(h.setters[0]).toHaveBeenCalledWith({ message: "Couldn't search your chats. Try again." })
  })

  it("the source never renders markdown or HTML, and nothing gates it on Advanced mode", () => {
    const src = readFileSync(path.join(process.cwd(), "components/os/sidebar-chats.tsx"), "utf-8")
    expect(src).not.toMatch(/dangerouslySetInnerHTML|PureMarkdown/)
    expect(src).not.toMatch(/AdvancedOnly|useAdvancedMode/)
  })
})
