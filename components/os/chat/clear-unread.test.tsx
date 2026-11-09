import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const h = vi.hoisted(() => ({
  markChatRead: vi.fn(),
  refresh: vi.fn(),
  effects: [] as Array<() => void>,
  ref: { current: false },
}))
vi.mock("@/lib/bots/actions", () => ({ markChatRead: h.markChatRead }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }))
// No DOM in this suite: run the component as a function and collect its effect.
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useRef: () => h.ref, useEffect: (fn: () => void) => void h.effects.push(fn) }))

import { ClearUnread } from "./clear-unread"
import { UnreadDot, rowLabel } from "@/components/os/sidebar"

const mount = () => {
  h.effects.length = 0
  h.ref.current = false
  ClearUnread({ companyId: "acme", botSlug: "sales", chatId: "c1" })
  // Strict Mode runs the effect twice.
  h.effects[0]()
  h.effects[0]()
}
beforeEach(() => { h.markChatRead.mockReset(); h.refresh.mockReset() })

describe("unread", () => {
  it("a server render clears nothing", () => {
    renderToStaticMarkup(<div />)
    expect(h.markChatRead).not.toHaveBeenCalled()
  })
  it("mounting calls the action once with the chat's ids, and refreshes only when a marker was removed", async () => {
    h.markChatRead.mockResolvedValue({ ok: true, cleared: true })
    mount()
    await new Promise((r) => setTimeout(r))
    expect(h.markChatRead).toHaveBeenCalledTimes(1)
    expect(h.markChatRead).toHaveBeenCalledWith("acme", "sales", "c1")
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })
  it("does not refresh when the chat was already read, or on a refusal", async () => {
    h.markChatRead.mockResolvedValue({ ok: true, cleared: false })
    mount()
    await new Promise((r) => setTimeout(r))
    h.markChatRead.mockResolvedValue({ ok: false, message: "no" })
    mount()
    await new Promise((r) => setTimeout(r))
    expect(h.refresh).not.toHaveBeenCalled()
  })
  it("the dot has a text label, and the collapsed rail's aria-label says unread", () => {
    expect(renderToStaticMarkup(<UnreadDot />)).toContain("(unread)")
    expect(rowLabel("Sales", true)).toBe("Sales (unread)")
    expect(rowLabel("Sales", false)).toBe("Sales")
  })
})
