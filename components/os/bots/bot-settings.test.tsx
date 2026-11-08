import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _p, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) => React.createElement("a", { href, ...rest }, children),
}))
vi.mock("@/lib/bots/actions", () => ({ createBot: vi.fn(), updateBot: vi.fn(), deleteBot: vi.fn(), retryBotCommit: vi.fn() }))

import { AgentPicker, InstructionsForm, SOUL_HINT, saveInstructions } from "./bot-settings"
import { DeleteBotDialog } from "./delete-bot-dialog"
import { createAndOpen } from "./new-bot-dialog"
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
  const choices = {
    eligible: [{ id: "claude-code" as const, label: "Claude Code" }],
    others: [{ id: "kimi" as const, label: "Kimi Code", reason: "Kimi Code can't answer in chat yet." }, { id: "kiro" as const, label: "Kiro", reason: "Not installed", link: "https://kiro.dev" }],
    selected: null,
    note: "aider is no longer offered, so this bot will use Claude Code. Pick one below to change that.",
  }

  it("offers the company default and ready chat agents only; the rest can't be picked", () => {
    const html = renderToStaticMarkup(React.createElement(AgentPicker, { companyId: "acme", slug: "sales", choices, defaultLabel: "Claude Code" }))
    const group = html.match(/<div role="radiogroup"[\s\S]*?<\/div>/)![0]
    expect(group).toContain("Use the company default (Claude Code)")
    expect((group.match(/role="radio"/g) ?? []).length).toBe(2)
    expect(group).not.toContain("Kimi Code")
    expect(html).toContain("Add another agent")
    expect(html).toContain("Kimi Code can&#x27;t answer in chat yet.")
    expect(html).toContain('href="https://kiro.dev"')
    expect(html).toContain(choices.note.replace("'", "&#x27;"))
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
