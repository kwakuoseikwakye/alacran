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

// AC14, then item 9 (2026-12-10): one small chip for what the assistant may use; the sentence on how opens on tap.
describe("ToolsLine", () => {
  it("names a granted, connected tool in the chip and keeps the rule inside it", () => {
    const html = render()
    expect(html).toMatch(/<button type="button" class="chat-tools-chip" aria-expanded="false"[^>]*>Tools: <span class="chat-tools-names"><span>.*Figma<\/span><\/span><\/button>/)
    expect(html).toMatch(new RegExp(`<p id="[^"]+" class="chat-tools-sentence" hidden="">${TOOLS_IN_CHAT_RULE}</p>`))
    expect(html).not.toContain("Switch on")
  })

  it("says none for a grant whose tool isn't connected", () => {
    const html = render({ tools: [], granted: ["mcp:figma"] })
    expect(html).not.toContain("Figma")
    expect(html).toMatch(/>Tools: none<\/button>/)
  })

  it("with no grants: Tools: none · Switch on, and the full sentence only inside the chip", () => {
    const html = render({ granted: [] })
    expect(html).toMatch(/>Tools: none<\/button><span aria-hidden="true">·<\/span><a href="\/c\/acme\/agents#tools">Switch on<\/a>/)
    // Closed by default: the sentence shows only when someone taps the chip, which says what it opens.
    expect(html).toMatch(/<p id="([^"]+)" class="chat-tools-sentence" hidden="">No tools switched on for your assistant\. /)
    const controls = html.match(/aria-controls="([^"]+)"/)![1]
    expect(html).toContain(`<p id="${controls}"`)
  })

  it("offers no link where nothing may be edited", () => {
    expect(render({ granted: [], toolsHref: null })).not.toContain("<a")
  })

  it("says tools work from Terminal only where the AI doesn't enforce a scope", () => {
    const html = render({ canUseInChat: false })
    expect(html).toMatch(/>Tools: Terminal only<\/button>/)
    expect(html).toContain(TERMINAL_ONLY_NOTE)
    expect(html).not.toContain(TOOLS_IN_CHAT_RULE)
    expect(html).not.toContain("<a")
  })
})
