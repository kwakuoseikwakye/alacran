import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children),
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
})
