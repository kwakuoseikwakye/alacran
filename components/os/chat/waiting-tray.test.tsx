import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children),
}))
vi.mock("@/components/os/tool-action-card", () => ({ ToolActionCard: () => null }))
vi.mock("@/components/os/chat/save-card", () => ({ SaveCard: () => null }))
vi.mock("@/components/os/tasks-board", () => ({ TasksBoard: () => null }))

import { WaitingTray } from "./waiting-tray"
import type { Tray } from "@/lib/os/waiting"

const OTHER = "bbbbbbbb-1111-4222-8333-444444444444"
const empty: Tray = { reviews: [], facts: [], actions: [], elsewhere: [], count: 0 }
const render = (tray: Tray, open = false) => renderToStaticMarkup(React.createElement(WaitingTray, { companyId: "acme", tray, actions: {}, open }))

// AC16: the tray shows only while something waits, and folds to one line with a count.
describe("WaitingTray", () => {
  it("renders nothing when nothing waits", () => {
    expect(render(empty)).toBe("")
  })

  it("is a <details> whose one line is the count", () => {
    const html = render({ ...empty, count: 1, elsewhere: [{ chatId: OTHER, summary: "Post the menu" }] })
    expect(html).toMatch(/^<details class="waiting-tray">/)
    expect(html).toContain("<summary>Waiting for your OK · 1</summary>")
  })

  // Design review: the header said 3 while the open tray listed 2 (the third was inline).
  it("counts what it lists, and names the cards already in this chat", () => {
    const html = render({ ...empty, count: 3, elsewhere: [{ chatId: OTHER, summary: "a" }, { chatId: OTHER, summary: "b" }] })
    expect(html).toContain("<summary>Waiting for your OK · 2 here, 1 in this chat</summary>")
  })

  it("is one plain line, with nothing to open, when every waiting card is already in this chat", () => {
    expect(render({ ...empty, count: 2 })).toBe('<p class="waiting-tray waiting-tray-line">Waiting for your OK · 2 in this chat</p>')
  })

  it("is open only when asked (?waiting=1)", () => {
    const tray = { ...empty, count: 1, elsewhere: [{ chatId: OTHER, summary: "x" }] }
    expect(render(tray)).not.toContain(" open")
    expect(render(tray, true)).toMatch(/<details class="waiting-tray" open="">/)
  })

  it("links an item waiting in another chat to that chat", () => {
    const html = render({ ...empty, count: 1, elsewhere: [{ chatId: OTHER, summary: "Post the menu" }] })
    expect(html).toContain(`href="/c/acme/chat/${OTHER}"`)
    expect(html).toContain("Post the menu")
  })
})
