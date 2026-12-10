import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/link", () => ({
  default: ({ href, children, scroll }: { href: string; children: React.ReactNode; scroll?: boolean }) =>
    React.createElement("a", { href, "data-scroll": scroll === false ? "false" : undefined }, children),
}))

import { ToolsLine } from "./tools-line"
import { TERMINAL_ONLY_NOTE, TOOLS_IN_CHAT_RULE } from "@/lib/assistant/basics"
import type { ConnectedTool } from "@/lib/tools/connected"

const figma: ConnectedTool = { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", readTools: ["x"], inChat: "reads" }
const render = (p: Partial<React.ComponentProps<typeof ToolsLine>> = {}) =>
  renderToStaticMarkup(React.createElement(ToolsLine, { tools: [figma], granted: ["mcp:figma"], canUseInChat: true, toolsHref: "/c/acme/agents#tools", ...p }))

// AC14: chips for what the assistant may use, and one sentence on how.
describe("ToolsLine", () => {
  it("shows a chip for a granted, connected tool and the rule", () => {
    const html = render()
    expect(html).toMatch(/<li>.*Figma<\/li>/)
    expect(html).toContain(TOOLS_IN_CHAT_RULE)
  })

  it("shows no chip for a grant whose tool isn't connected", () => {
    const html = render({ tools: [], granted: ["mcp:figma"] })
    expect(html).not.toContain("Figma")
    expect(html).toContain("No tools switched on for your assistant.")
  })

  it("says so with no grants, keeps the one sentence, and links to where tools are switched on", () => {
    const html = render({ granted: [] })
    expect(html).toContain("No tools switched on for your assistant.")
    expect(html).toContain(TOOLS_IN_CHAT_RULE)
    expect(html).toContain('href="/c/acme/agents#tools"')
  })

  it("offers no link where nothing may be edited", () => {
    expect(render({ granted: [], toolsHref: null })).not.toContain("<a")
  })

  it("says tools work from Terminal only where the AI doesn't enforce a scope", () => {
    const html = render({ canUseInChat: false })
    expect(html).toContain(TERMINAL_ONLY_NOTE)
    expect(html).not.toContain(TOOLS_IN_CHAT_RULE)
  })

  // AC20: the skills list is one click from the chat, whatever the tools line says.
  it("links to Skills in every branch when given, kept in place", () => {
    const href = "/c/acme/chat/abc?skills=1"
    for (const html of [render({ skillsHref: href }), render({ skillsHref: href, granted: [] }), render({ skillsHref: href, canUseInChat: false })]) {
      expect(html).toContain(`href="${href}" data-scroll="false">Skills</a>`)
    }
    expect(render({ canUseInChat: false })).not.toContain("<a")
  })
})
