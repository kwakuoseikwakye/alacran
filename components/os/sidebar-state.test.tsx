import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the Sidebar as a function with scripted hooks (sidebar-chats.test.tsx's style), to
// check the state its handlers and effects change. State slots are found by what a handler writes, not by index.
const h = vi.hoisted(() => ({
  states: [] as unknown[],
  setters: [] as Array<ReturnType<typeof vi.fn>>,
  refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<{ fn: () => void | (() => void); deps?: unknown[] }>,
  stateI: 0,
  refI: 0,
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
    useEffect: (fn: () => void, deps?: unknown[]) => void h.effects.push({ fn, deps }),
    useLayoutEffect: () => {},
    useCallback: (fn: unknown) => fn,
  }
})
vi.mock("next/navigation", () => ({
  usePathname: () => "/c/acme/chat/new",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, prefetch: () => {}, refresh: () => {} }),
}))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => false }))
vi.mock("@/components/alacran-mark", () => ({ AlacranMark: () => null }))
vi.mock("@/lib/assistant/actions", () => ({ listAssistantChats: () => new Promise(() => {}) }))
vi.mock("@/lib/chat/chat-actions", () => ({ archiveChat: vi.fn(), unarchiveChat: vi.fn(), deleteChat: vi.fn(), searchChats: vi.fn() }))

import { CHAT_NOTE_MS, Sidebar } from "./sidebar"
import { ChatRowMenu, ChatSearchField } from "./sidebar-chats"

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

const chats = [{ chatId: "aaaaaaaa-2222-4333-8444-555555555555", title: "Plan the dinner", updatedAt: "2026-12-01T00:00:00Z" }]
const render = (hasArchived: boolean) => {
  h.stateI = 0
  h.refI = 0
  h.effects = []
  return Sidebar({ companyId: "acme", companies: [{ id: "acme", name: "Acme" }], assistant: { name: "Assistant", chats, more: false, hasArchived } }) as unknown as El
}
/** The state slot `act` writes `value` to. */
const slotWritten = (act: () => void, value: unknown) => {
  act()
  const idx = h.setters.findIndex((s) => s?.mock.calls.some(([v]) => JSON.stringify(v) === JSON.stringify(value)))
  expect(idx).toBeGreaterThanOrEqual(0)
  h.setters.forEach((s) => s?.mockClear())
  return idx
}
const noteSlot = () =>
  slotWritten(() => (find(render(false), (el) => el.type === ChatRowMenu)[0].props.onChanged as (m: string, c: boolean) => void)("Chat archived.", false), {
    key: "acme",
    text: "Chat archived.",
  })

beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
})
afterEach(() => vi.useRealTimers())

describe("the Archived list", () => {
  it("is forgotten once nothing is archived, so the next archive shows it closed rather than a stale one open", () => {
    const toggle = () => find(render(true), (el) => el.type === "button" && text(el) === "Archived")[0]
    const idx = slotWritten(() => (toggle().props.onClick as () => void)(), { key: "acme", chats: "loading" })

    h.states[idx] = { key: "acme", chats: [] }
    render(true)
    expect(h.setters[idx]).not.toHaveBeenCalledWith(null)

    render(false)
    expect(h.setters[idx]).toHaveBeenCalledWith(null)
  })
})

describe("the sidebar's status note", () => {
  it("clears when a search starts, not while the field is merely blank", () => {
    const idx = noteSlot()
    const field = () => find(render(false), (el) => el.type === ChatSearchField)[0].props.onChange as (q: string) => void
    field()("  ")
    expect(h.setters[idx]).not.toHaveBeenCalled()
    field()("plan")
    expect(h.setters[idx]).toHaveBeenCalledWith(null)
  })

  it("clears itself after a few seconds, and only once it has been said", () => {
    vi.useFakeTimers()
    const idx = noteSlot()
    const note = { key: "acme", text: "Chat archived." }
    h.states[idx] = note
    render(false)
    const effect = h.effects.find((e) => e.deps?.includes(note))
    expect(effect).toBeDefined()
    const cleanup = effect!.fn()
    vi.advanceTimersByTime(CHAT_NOTE_MS - 1)
    expect(h.setters[idx]).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(h.setters[idx]).toHaveBeenCalledWith(null)

    // A newer note restarts the clock: the old timer is cancelled by the cleanup.
    h.setters[idx].mockClear()
    const again = effect!.fn()
    ;(again as () => void)()
    vi.advanceTimersByTime(CHAT_NOTE_MS)
    expect(h.setters[idx]).not.toHaveBeenCalled()
    expect(typeof cleanup).toBe("function")
    expect(CHAT_NOTE_MS).toBeGreaterThanOrEqual(3000)
  })
})
