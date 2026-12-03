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
  it("is h1#home-title holding a menu trigger with the name as its text", () => {
    const html = render()
    expect(html).toMatch(/<h1 id="home-title"><button[^>]*aria-haspopup="menu"[^>]*>Ama<svg/)
  })

  it("puts its children in the right slot", () => {
    expect(render()).toMatch(/<div class="ai-chip"><span class="chip">Claude Code<\/span><\/div><\/header>$/)
  })
})
