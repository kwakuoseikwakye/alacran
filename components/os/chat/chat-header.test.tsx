import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => false }))

import { ChatHeader } from "./chat-header"

const render = () =>
  renderToStaticMarkup(React.createElement(ChatHeader, { name: "Ama", companyId: "acme" }, React.createElement("span", { className: "chip" }, "Claude Code")))

// AC13: a small header — the name (a menu of the company's pages) and the AI chip.
describe("ChatHeader", () => {
  it("is an h1 holding a menu trigger; #home-title (the main landmark's name) is the name alone", () => {
    const html = render()
    expect(html).toMatch(/<h1><button[^>]*aria-haspopup="menu"[^>]*><span id="home-title">Ama<\/span><svg/)
    expect(html.match(/id="home-title"/g)).toHaveLength(1)
  })

  it("a chat that was set up leads with its icon; its name is still the only text in #home-title", () => {
    const html = renderToStaticMarkup(React.createElement(ChatHeader, { name: "Sales helper", icon: "megaphone", companyId: "acme" }))
    expect(html).toContain("lucide-megaphone")
    expect(html).toContain('<span id="home-title">Sales helper</span>')
  })

  it("puts its children in the right slot, then the spot the chat's ⋯ menu is drawn into", () => {
    expect(render()).toMatch(/<div class="ai-chip"><span class="chip">Claude Code<\/span><span id="chat-menu-slot" class="chat-menu-slot"><\/span><\/div><\/header>$/)
  })
})
