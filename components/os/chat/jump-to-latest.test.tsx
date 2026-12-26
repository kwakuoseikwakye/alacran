import { afterEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock("@/components/os/motion", () => ({ prefersReducedMotion: () => motion.reduced }))

import { atBottom, jump, JumpToLatest, resizing, settled } from "./jump-to-latest"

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

  it("isn't there until the person has scrolled up", () => {
    expect(renderToStaticMarkup(<JumpToLatest log={{ current: null }} writing={false} />)).toBe("")
  })
})
