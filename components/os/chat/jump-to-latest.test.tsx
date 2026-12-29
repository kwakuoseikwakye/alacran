import { afterEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock("@/components/os/motion", () => ({ prefersReducedMotion: () => motion.reduced }))

import { atBottom, follows, jump, JumpToLatest, markFirst, onGrowth, resizing, settled, showEarlier, toEnd } from "./jump-to-latest"

const log = (scrollTop: number) => ({ scrollHeight: 20_000, clientHeight: 600, scrollTop, scrollTo: vi.fn() })
const go = (from: number, writing = false) => {
  const el = log(from)
  jump(el as unknown as HTMLElement, writing)
  return { from: el.scrollTop, ...(el.scrollTo.mock.calls[0][0] as ScrollToOptions) }
}

afterEach(() => void (motion.reduced = false))

// Owner, 2026-12-25: "a scrollable button where users click and it scrolls them fast to the bottom".
describe("jump to the latest message", () => {
  it("from far up it goes straight near the end and glides the rest, so a long chat is as quick as a short one", () => {
    expect(go(0)).toEqual({ from: 18_500, top: 20_000, behavior: "smooth" })
  })

  it("from near the end it glides from where it is, never back up first", () => {
    expect(go(19_000).from).toBe(19_000)
  })

  it("no glide while an answer is being written, or under reduced motion", () => {
    expect(go(0, true)).toEqual({ from: 0, top: 20_000, behavior: "instant" })
    motion.reduced = true
    expect(go(0)).toEqual({ from: 0, top: 20_000, behavior: "instant" })
  })

  it("the last few pixels count as the end", () => {
    expect(atBottom(log(19_360))).toBe(true)
    expect(atBottom(log(19_000))).toBe(false)
  })

  it("a scroll the browser makes while the chat changes size is not the person's", () => {
    const el = { clientWidth: 909, clientHeight: 414 } as { clientWidth: number; clientHeight: number }
    const chat = el as unknown as HTMLElement
    expect(resizing(chat)).toBe(false)
    settled(chat)
    expect(resizing(chat)).toBe(false)
    el.clientWidth = 549
    expect(resizing(chat)).toBe(true)
    settled(chat)
    expect(resizing(chat)).toBe(false)
  })

  // Owner, 2026-12-29: "when it's in progress it doesn't scroll down automatically when new messages come in".
  describe("following the end while an answer is written", () => {
    const chat = (scrollHeight: number, scrollTop: number) => {
      const el = { scrollHeight, clientHeight: 600, clientWidth: 900, scrollTop }
      return { el, chat: el as unknown as HTMLElement }
    }
    const atEnd = () => {
      const c = chat(2_000, 0)
      toEnd(c.chat)
      c.el.scrollTop = 1_400 // the browser stops at the last screen
      settled(c.chat)
      return c
    }

    it("goes on when more was written below before the chat heard about its own scroll", () => {
      const c = atEnd()
      c.el.scrollHeight = 2_300
      expect(follows(c.chat, true)).toBe(true)
    })

    it("stops as soon as the person moves up, even a little, and stays stopped as more arrives", () => {
      const c = atEnd()
      c.el.scrollTop = 1_380
      expect(follows(c.chat, true)).toBe(false)
      c.el.scrollHeight = 2_300
      expect(follows(c.chat, false)).toBe(false)
    })

    it("starts again once they are back at the end", () => {
      const c = atEnd()
      c.el.scrollTop = 900
      expect(follows(c.chat, true)).toBe(false)
      c.el.scrollTop = 1_390
      expect(follows(c.chat, false)).toBe(true)
    })

    it("a conversation that got shorter is not the person moving up", () => {
      const c = atEnd()
      c.el.scrollHeight = 1_800
      c.el.scrollTop = 1_200
      expect(follows(c.chat, true)).toBe(true)
    })

    it("hears about everything in the chat that changes size, what is added later included", () => {
      const seen: unknown[] = []
      let added = () => {}
      vi.stubGlobal("ResizeObserver", class { constructor(public cb: () => void) {} observe = (part: unknown) => void seen.push(part); disconnect() {} })
      vi.stubGlobal("MutationObserver", class { constructor(cb: () => void) { added = cb } observe() {} disconnect() {} })
      const el = { children: ["earlier", "greeting"] as unknown[] }
      onGrowth(el as unknown as HTMLElement, () => {})
      expect(seen).toEqual([el, "earlier", "greeting"])
      el.children = ["earlier", "messages"]
      added()
      expect(seen).toContain("messages")
      vi.unstubAllGlobals()
    })
  })

  describe("earlier messages", () => {
    const row = (top: number, before: unknown) => ({ previousElementSibling: before, getBoundingClientRect: () => ({ top }) })
    const holding = (first: unknown) => ({ scrollTop: 9_000, clientHeight: 600, querySelector: () => first, getBoundingClientRect: () => ({ top: 100 }) })

    it("once they are in, the last of them show above the message that used to be first", () => {
      const first = row(-4_000, null)
      const el = holding(first)
      const chat = el as unknown as HTMLElement
      markFirst(chat)
      // Not in yet: nothing moves.
      expect(showEarlier(chat)).toBe(false)
      expect(el.scrollTop).toBe(9_000)
      first.previousElementSibling = {}
      expect(showEarlier(chat)).toBe(true)
      expect(el.scrollTop).toBe(9_000 - 4_000 - 100 - 300)
      // Once: later growth leaves the reader alone.
      expect(showEarlier(chat)).toBe(false)
    })
  })

  it("isn't there until the person has scrolled up", () => {
    expect(renderToStaticMarkup(<JumpToLatest log={{ current: null }} writing={false} />)).toBe("")
  })
})
