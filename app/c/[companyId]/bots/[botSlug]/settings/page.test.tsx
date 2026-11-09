import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => React.createElement("a", { href, ...rest }, children),
}))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound")
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn() }))
vi.mock("@/lib/bots/bots", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/bots/bots")>()), listBots: vi.fn() }))
vi.mock("@/lib/assistant/resolve-persona", () => ({ readPersonaForCompany: vi.fn(async () => null) }))
vi.mock("@/lib/ai-executor-registry", () => ({ getAiExecutorIdForAgent: vi.fn(async () => "claude-code") }))
vi.mock("@/lib/connect/connect-status-impl", () => ({ aiExecutorStatusesImpl: vi.fn(async () => []) }))
vi.mock("@/components/os/bots/bot-settings", () => ({
  InstructionsForm: (p: { initial: { name: string }; shownAs?: string }) => React.createElement("div", { "data-stub": "instructions", "data-name": p.initial.name, "data-shown-as": p.shownAs ?? "" }),
  AgentPicker: (p: { choices: { note: string | null } }) => React.createElement("div", { "data-stub": "agent-picker", "data-note": p.choices.note ?? "" }),
  SkillsPanel: (p: { enabled: string[]; editable: boolean; company: { name: string }[] }) =>
    React.createElement("div", { "data-stub": "skills", "data-enabled": p.enabled.join(","), "data-editable": String(p.editable), "data-company": p.company.map((c) => c.name).join(",") }),
  ToolsPanel: (p: { granted: string[]; canUseInChat: boolean }) => React.createElement("div", { "data-stub": "tools", "data-granted": p.granted.join(","), "data-can": String(p.canUseInChat) }),
  SOUL_HINT: "hint",
}))
vi.mock("@/lib/tools/connected", () => ({ listConnectedTools: vi.fn(async () => []) }))
vi.mock("@/lib/bots/skills", () => ({ botSkillChoices: vi.fn(async () => ({ company: [{ name: "write-proposal", description: "" }], library: [] })) }))
vi.mock("@/components/os/bots/delete-bot-dialog", () => ({
  DeleteBotDialog: (p: { disabledReason?: string }) => React.createElement("div", { "data-stub": "delete", "data-disabled": p.disabledReason ?? "" }),
}))

import BotSettingsPage from "./page"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listBots, implicitAssistant, type BotDef } from "@/lib/bots/bots"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { aiExecutorStatusesImpl } from "@/lib/connect/connect-status-impl"

const SALES: BotDef = { ...implicitAssistant(), slug: "sales", name: "Sales", color: "#0369a1", implicit: false, skills: ["write-proposal"] }
const ASSISTANT: BotDef = { ...implicitAssistant(), implicit: false }

async function render(o: { kind?: string; bots?: BotDef[]; slug?: string; tab?: string } = {}) {
  vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: o.kind ?? "command-set" }] as never)
  vi.mocked(listBots).mockResolvedValue(o.bots ?? [ASSISTANT, SALES])
  const el = await BotSettingsPage({
    params: Promise.resolve({ companyId: "acme", botSlug: o.slug ?? "sales" }),
    searchParams: Promise.resolve(o.tab ? { tab: o.tab } : {}),
  })
  return renderToStaticMarkup(el)
}

describe("bot settings page", () => {
  it("names the template a bot came from, and says nothing for an id that isn't one (Review Focus 5)", async () => {
    expect(await render({ bots: [ASSISTANT, { ...SALES, from: "sales/sales-follow-up" }] })).toContain("<p>Acme · from template Sales follow-up</p>")
    const html = await render({ bots: [ASSISTANT, { ...SALES, from: "sales/ghost" }] })
    expect(html).toContain("<p>Acme</p>")
    expect(html).not.toContain("from template")
  })
  it("shows the six tabs, Instructions first by default", async () => {
    const html = await render()
    for (const t of ["Instructions", "AI", "Skills", "Tools", "Routines", "Voice"]) expect(html).toContain(`>${t}</a>`)
    expect(html).toMatch(/aria-current="page"[^>]*>Instructions</)
    expect(html).toContain('data-stub="instructions"')
    expect(html).toContain("Acme")
    // One scrolling row of tabs at any width, and no entrance fade to replay on every tab switch.
    expect(html).toMatch(/<nav aria-label="Bot settings" class="[^"]*overflow-x-auto/)
    expect(html).not.toContain("flex-wrap gap-1")
    expect(html).not.toContain("a-rise")
  })

  it("?tab= selects the tab; AI probes the agents only on that tab", async () => {
    vi.mocked(aiExecutorStatusesImpl).mockClear()
    await render()
    expect(aiExecutorStatusesImpl).not.toHaveBeenCalled()
    const html = await render({ tab: "ai" })
    expect(html).toMatch(/aria-current="page"[^>]*>AI</)
    expect(html).toContain('data-stub="agent-picker"')
    expect(html).not.toContain('data-stub="instructions"')
  })

  it("a bot whose agent was retired shows the fallback note (Review Focus 4)", async () => {
    const html = await render({ tab: "ai", bots: [ASSISTANT, { ...SALES, retiredAgent: "aider" }] })
    expect(html).toContain("The AI this bot used (aider) is no longer offered, so this bot uses the company default (Claude Code).")
  })

  it("Skills is editable for a managed company and read-only for an external one (D3)", async () => {
    const html = await render({ tab: "skills" })
    expect(html).toContain('data-stub="skills"')
    expect(html).toContain('data-enabled="write-proposal"')
    expect(html).toContain('data-editable="true"')
    expect(html).not.toContain("You’ll be able to change this in a later update.")
    expect(await render({ tab: "skills", kind: "external" })).toContain('data-editable="false"')
  })

  it("the tools tab hands the bot's grants to the panel", async () => {
    const html = await render({ tab: "tools", bots: [ASSISTANT, { ...SALES, tools: ["mcp:figma"] }] })
    expect(html).toContain('data-granted="mcp:figma"')
    expect(html).toContain('data-can="true"')
  })

  it("the last bot can't be removed; another can", async () => {
    expect(await render()).toContain('data-disabled=""')
    expect(await render({ bots: [SALES] })).toMatch(/data-disabled="[^"]+"/)
    expect(await render({ bots: [implicitAssistant()], slug: "assistant" })).toMatch(/data-disabled="[^"]+"/)
  })

  it("the implicit Assistant is shown as the person named it, while the form keeps the stored name", async () => {
    vi.mocked(readPersonaForCompany).mockResolvedValueOnce({ assistantName: "Ama" } as never)
    const html = await render({ bots: [implicitAssistant()], slug: "assistant" })
    expect(html).toContain("<h1>Ama</h1>")
    expect(html).toContain('data-name="Assistant"')
    expect(html).toContain('data-shown-as="Ama"')
  })

  it("an external company is read-only and says why", async () => {
    const html = await render({ kind: "external" })
    expect(html).not.toContain('data-stub="instructions"')
    expect(html).not.toContain('data-stub="delete"')
    expect(html).toContain("Alacrán only opens this folder")
    const ai = await render({ kind: "external", tab: "ai" })
    expect(ai).not.toContain('data-stub="agent-picker"')
  })

  it("an unknown bot is not found", async () => {
    await expect(render({ slug: "nope" })).rejects.toThrow("notFound")
  })
})
