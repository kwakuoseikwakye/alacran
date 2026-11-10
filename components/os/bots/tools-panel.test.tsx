import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/lib/bots/actions", () => ({ retryBotCommit: vi.fn(), setBotReadAloud: vi.fn(), setBotSkill: vi.fn(), setBotTool: vi.fn(), updateBot: vi.fn() }))
import { ToolsPanel, toolRowState, TERMINAL_ONLY_NOTE } from "./bot-settings"

const figma = { id: "mcp:figma", kind: "mcp" as const, name: "figma", label: "Figma", readTools: ["a", "b"], inChat: "reads" as const }
const render = (canUseInChat: boolean, granted: string[]) => renderToStaticMarkup(<ToolsPanel companyId="acme" slug="x" tools={[figma]} granted={granted} canUseInChat={canUseInChat} editable />)

describe("ToolsPanel", () => {
  it("terminal-only note for an agent without tool allowlist support", () => {
    expect(render(false, [])).toContain(TERMINAL_ONLY_NOTE)
    expect(render(true, [])).toContain("Reads in chat: 2 tools")
  })
  it("a stale grant says no longer connected, with Remove", () => {
    const html = render(true, ["mcp:gone"])
    expect(html).toContain("No longer connected")
    expect(html).toContain("Remove")
  })
  it("custom tool wording", () => {
    expect(toolRowState({ ...figma, readTools: [], inChat: "custom" }, true).note).toContain("Custom tool")
    expect(toolRowState({ ...figma, readTools: [], inChat: "custom" }, false).note).toBe(TERMINAL_ONLY_NOTE)
  })
})
