import { describe, it, expect, vi, beforeEach } from "vitest"
import fs from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const h = vi.hoisted(() => ({
  markChatRead: vi.fn(),
  refresh: vi.fn(),
  signals: vi.fn(),
  effects: [] as Array<() => void>,
  ref: { current: false },
}))
vi.mock("@/lib/assistant/actions", () => ({ markChatRead: h.markChatRead }))
vi.mock("@/components/os/chat-marks", () => ({ refreshChatSignals: h.signals }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: h.refresh }) }))
// No DOM in this suite: run the component as a function and collect its effect.
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useRef: () => h.ref, useEffect: (fn: () => void) => void h.effects.push(fn) }))

import { ClearUnread } from "./clear-unread"
import { UnreadDot, rowLabel } from "@/components/os/sidebar"

const mount = () => {
  h.effects.length = 0
  h.ref.current = false
  ClearUnread({ companyId: "acme", chatId: "c1" })
  // Strict Mode runs the effect twice.
  h.effects[0]()
  h.effects[0]()
}
beforeEach(() => { h.markChatRead.mockReset(); h.refresh.mockReset(); h.signals.mockReset() })

describe("unread", () => {
  it("only the mounted ClearUnread effect can clear a marker, and only the chat page mounts it", () => {
    const files: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name)
        if (e.isDirectory()) walk(f)
        else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) files.push(f)
      }
    }
    walk(path.join(process.cwd(), "app")); walk(path.join(process.cwd(), "components"))
    const using = (re: RegExp) => files.filter((f) => re.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(process.cwd(), f).split(path.sep).join("/")).sort()
    expect(using(/\bmarkChatRead\b/)).toEqual(["components/os/chat/clear-unread.tsx"])
    expect(using(/\bClearUnread\b/)).toEqual(["app/c/[companyId]/chat/[chatId]/page.tsx", "components/os/chat/clear-unread.tsx"])
  })
  it("mounting calls the action once with the chat's ids, and refreshes only when a marker was removed", async () => {
    h.markChatRead.mockResolvedValue({ ok: true, cleared: true })
    mount()
    await new Promise((r) => setTimeout(r))
    expect(h.markChatRead).toHaveBeenCalledTimes(1)
    expect(h.markChatRead).toHaveBeenCalledWith("acme", "c1")
    expect(h.refresh).toHaveBeenCalledTimes(1)
    expect(h.signals).toHaveBeenCalledTimes(1)
  })
  it("does not refresh when the chat was already read, or on a refusal", async () => {
    h.markChatRead.mockResolvedValue({ ok: true, cleared: false })
    mount()
    await new Promise((r) => setTimeout(r))
    h.markChatRead.mockResolvedValue({ ok: false, message: "no" })
    mount()
    await new Promise((r) => setTimeout(r))
    expect(h.refresh).not.toHaveBeenCalled()
    expect(h.signals).not.toHaveBeenCalled()
  })
  it("the dot has a text label, and the collapsed rail's aria-label says unread", () => {
    expect(renderToStaticMarkup(<UnreadDot />)).toContain("(unread)")
    expect(rowLabel("Pricing", true)).toBe("Pricing (unread)")
    expect(rowLabel("Pricing", false)).toBe("Pricing")
  })
})
