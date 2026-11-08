import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => React.createElement("a", { href, ...rest }, children),
}))
vi.mock("@/lib/bots/actions", () => ({ createBot: vi.fn(), updateBot: vi.fn(), deleteBot: vi.fn(), retryBotCommit: vi.fn(), setBotSkill: vi.fn() }))
vi.mock("@/components/os/import/import-dialog", () => ({ ImportDialog: () => React.createElement("div", { "data-import-dialog": "" }) }))

import { AgentPicker, InstructionsForm, MANAGED_MARK, SkillsPanel, SOUL_HINT, saveInstructions } from "./bot-settings"
import { DeleteBotDialog } from "./delete-bot-dialog"
import { createAndOpen, freshColor } from "./new-bot-dialog"
import { NO_CHAT_REASON, type AgentChoices } from "@/lib/bots/agent-choice"
import { SOUL_MAX_CHARS } from "@/lib/bots/types"

const DRAFT = { name: "Sales", color: "#0369a1", soul: "Be brief." }

describe("Instructions", () => {
  it("saves name, colour and instructions through updateBot", async () => {
    const update = vi.fn(async () => ({ ok: true as const }))
    expect(await saveInstructions(update, "acme", "sales", DRAFT)).toEqual({ kind: "saved" })
    expect(update).toHaveBeenCalledWith("acme", "sales", DRAFT)
  })

  it("passes on a refusal, and a 'saved locally' result offers a retry", async () => {
    expect(await saveInstructions(async () => ({ ok: false, message: "Give the bot a name." }), "acme", "sales", DRAFT)).toEqual({ kind: "error", message: "Give the bot a name." })
    expect(await saveInstructions(async () => ({ ok: true, retry: true, message: "Saved locally; history update failed: x" }), "acme", "sales", DRAFT)).toEqual({ kind: "local", message: "Saved locally; history update failed: x" })
  })

  it("refuses instructions over the cap without calling the server", async () => {
    const update = vi.fn()
    const res = await saveInstructions(update, "acme", "sales", { ...DRAFT, soul: "x".repeat(SOUL_MAX_CHARS + 1) })
    expect(res.kind).toBe("error")
    expect(update).not.toHaveBeenCalled()
  })

  it("shows the name, the colours, the instructions with a live count, and the approvals line", () => {
    const html = renderToStaticMarkup(React.createElement(InstructionsForm, { companyId: "acme", slug: "sales", initial: DRAFT }))
    expect(html).toContain('value="Sales"')
    expect(html).toContain("Be brief.</textarea>")
    expect(html).toContain(`9 / ${SOUL_MAX_CHARS.toLocaleString("en-US")}`)
    expect(html).toContain(SOUL_HINT)
    expect(SOUL_HINT).toBe("You can edit this freely. If the bot ever suggests changing its own instructions, that goes to Approvals first.")
    expect(html).toContain('aria-label="Ocean"')
  })
})

describe("AgentPicker", () => {
  const choices: AgentChoices = {
    eligible: [{ id: "claude-code" as const, label: "Claude Code" }],
    others: [
      { id: "kimi" as const, label: "Kimi Code", reason: NO_CHAT_REASON },
      { id: "kiro" as const, label: "Kiro", reason: "Not installed", link: "https://kiro.dev" },
    ],
    selected: null,
    defaultLabel: "Claude Code",
    defaultNote: null,
    note: "The AI this bot used (aider) is no longer offered, so this bot uses the company default (Claude Code).",
  }
  const render = (over: Partial<AgentChoices> = {}) =>
    renderToStaticMarkup(React.createElement(AgentPicker, { companyId: "acme", slug: "sales", choices: { ...choices, ...over } }))

  it("offers the company default and ready chat agents only, as native radios; the rest can't be picked", () => {
    const html = render()
    const group = html.match(/<fieldset[\s\S]*?<\/fieldset>/)![0]
    expect(group).toContain("Use the company default (Claude Code)")
    expect((group.match(/<input type="radio"[^>]*name="bot-agent"/g) ?? []).length).toBe(2)
    expect(group).not.toContain("Kimi Code")
    expect(html).toContain("Add another agent")
    expect(html).toContain(choices.note!)
  })

  it("an install link only for an agent that isn't installed (review fix 3)", () => {
    const html = render()
    const kimi = html.match(/<li>[^]*?Kimi Code[^]*?<\/li>/)![0]
    expect(kimi).toContain("This AI can&#x27;t answer in chat in Alacrán yet.")
    expect(kimi).not.toContain("<a ")
    expect(html).toContain('href="https://kiro.dev"')
  })

  it("a company default that can't chat says so on its option (review fix 1)", () => {
    const html = render({ defaultLabel: "Kimi Code", defaultNote: "Kimi Code can't answer in chat, so pick an agent below." })
    const group = html.match(/<fieldset[\s\S]*?<\/fieldset>/)![0]
    expect(group).toContain("Use the company default (Kimi Code)")
    expect(group).toContain("Kimi Code can&#x27;t answer in chat, so pick an agent below.")
  })
})

describe("DeleteBotDialog", () => {
  it("is disabled, with the reason, for the last bot", () => {
    const html = renderToStaticMarkup(React.createElement(DeleteBotDialog, { companyId: "acme", slug: "assistant", name: "Assistant", disabledReason: "This is the only bot." }))
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Remove this bot/)
    expect(html).toContain("This is the only bot.")
  })

  it("is offered when another bot remains", () => {
    const html = renderToStaticMarkup(React.createElement(DeleteBotDialog, { companyId: "acme", slug: "sales", name: "Sales" }))
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Remove this bot/)
  })
})

describe("New bot", () => {
  it("starts on a colour no bot uses yet", () => {
    expect(freshColor([])).toBe("#dc2626")
    expect(freshColor(["#DC2626", "#b45309"])).toBe("#0369a1")
    expect(freshColor(["#dc2626", "#b45309", "#0369a1", "#be123c", "#0f766e", "#4d7c0f"])).toBe("#dc2626")
  })

  it("creates the bot and opens a new chat with it", async () => {
    const create = vi.fn(async () => ({ ok: true as const, slug: "sales" }))
    const push = vi.fn()
    expect(await createAndOpen(create, push, "acme", { name: "Sales", color: "#0369a1" })).toEqual({ kind: "saved" })
    expect(create).toHaveBeenCalledWith("acme", { name: "Sales", color: "#0369a1", agent: null })
    expect(push).toHaveBeenCalledWith("/c/acme/bots/sales/new")
  })

  it("stays put on a refusal, and holds on 'saved locally' so the retry can be offered", async () => {
    const push = vi.fn()
    expect(await createAndOpen(async () => ({ ok: false, message: "Give the bot a name." }), push, "acme", { name: "", color: "#0369a1" })).toEqual({ kind: "error", message: "Give the bot a name." })
    expect(await createAndOpen(async () => ({ ok: true, slug: "sales", retry: true, message: "Saved locally" }), push, "acme", { name: "Sales", color: "#0369a1" })).toEqual({ kind: "local", message: "Saved locally", slug: "sales" })
    expect(push).not.toHaveBeenCalled()
  })
})

describe("Skills (Ruling 5)", () => {
  const props = {
    companyId: "acme",
    slug: "sales",
    company: [{ name: "invoices", description: "Writes invoices." }, { name: "copywriting", description: "Copy.", managed: true as const }],
    library: [{ name: "pricing", description: "Prices." }],
    enabled: ["invoices"],
  }
  it("shows both groups with a switch per skill, marks app-managed ones, and offers the import button (dialog not mounted)", () => {
    const html = renderToStaticMarkup(React.createElement(SkillsPanel, { ...props, editable: true }))
    expect(html).toContain("This company&#x27;s skills")
    expect(html).toContain("Imported to Alacrán")
    expect(html).toContain(MANAGED_MARK)
    expect(html.match(/role="switch"/g)).toHaveLength(3)
    expect(html).toMatch(/aria-checked="true"[^>]*id="bot-skill-invoices"|id="bot-skill-invoices"[^>]*aria-checked="true"/)
    expect(html).toContain("Bring in skills from this computer")
    expect(html).not.toContain("data-import-dialog")
  })
  it("an external company gets a read-only list of what is on, with no switches and no import", () => {
    const html = renderToStaticMarkup(React.createElement(SkillsPanel, { ...props, editable: false }))
    expect(html).toContain("invoices")
    expect(html).not.toContain("copywriting")
    expect(html).not.toContain('role="switch"')
    expect(html).not.toContain("Bring in skills")
  })
})
