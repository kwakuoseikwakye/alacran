import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { PinnedStrip, goToCard, pinnedCards } from "./pinned-strip"
import { cardDomId } from "./chat-card"
import { buildThread, type ChatTurn } from "@/lib/chat/thread"

const U = "bbbbbbbb-1111-4222-8333-444444444444"
const A = "aaaaaaaa-1111-4222-8333-444444444444"
const turns: ChatTurn[] = [
  { v: 1, id: U, role: "user", text: "plan it", at: "2026-12-11T10:00:00Z" },
  { v: 1, id: A, role: "assistant", replyTo: U, status: "finished", text: "One.\n\n**Two**.", breaks: [6], sources: [], cards: [], executorId: "claude-code", at: "2026-12-11T10:00:05Z" },
]
const thread = buildThread(turns)

describe("pinned strip", () => {
  it("lists pins in the order they were pinned, labelled without markdown, dropping any not in this chat", () => {
    expect(pinnedCards([`${A}#1`, `${A}#7`, `${A}#0`], thread)).toEqual([
      { cardId: `${A}#1`, label: "Two." },
      { cardId: `${A}#0`, label: "One." },
    ])
  })

  it("shows how many are pinned, each pin, and Unpin; nothing at all with no pins", () => {
    const html = renderToStaticMarkup(<PinnedStrip pins={pinnedCards([`${A}#1`, `${A}#0`], thread)} onGo={vi.fn()} onUnpin={vi.fn()} />)
    expect(html).toContain('class="pinned-strip"')
    expect(html).toContain("📌 2 pinned")
    expect(html).toContain(">Two.</button>")
    expect(html).toContain(">One.</button>")
    expect(html.match(/aria-label="Unpin"/g)).toHaveLength(2)
    expect(renderToStaticMarkup(<PinnedStrip pins={[]} onGo={vi.fn()} onUnpin={vi.fn()} />)).toBe("")
  })

  it("choosing a pin scrolls smoothly to that card and flashes it once", () => {
    const el = { scrollIntoView: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn(), addEventListener: vi.fn() }
    const getElementById = vi.fn(() => el)
    goToCard(`${A}#1`, { doc: { getElementById } as unknown as Document, reduced: false })
    expect(getElementById).toHaveBeenCalledWith(cardDomId(`${A}#1`))
    expect(el.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" })
    expect(el.setAttribute).toHaveBeenCalledWith("data-flash", "")
  })

  it("under reduced motion it jumps, and nothing flashes", () => {
    const el = { scrollIntoView: vi.fn(), setAttribute: vi.fn(), removeAttribute: vi.fn(), addEventListener: vi.fn() }
    goToCard(`${A}#1`, { doc: { getElementById: () => el } as unknown as Document, reduced: true })
    expect(el.scrollIntoView).toHaveBeenCalledWith({ behavior: "auto", block: "center" })
    expect(el.setAttribute).not.toHaveBeenCalled()
  })

  it("a card that isn't on the page is a no-op", () => {
    expect(() => goToCard(`${A}#1`, { doc: { getElementById: () => null } as unknown as Document, reduced: false })).not.toThrow()
  })
})
