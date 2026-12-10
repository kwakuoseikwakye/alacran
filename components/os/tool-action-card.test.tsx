import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const approveToolAction = vi.fn(async () => ({ ok: true, message: "Done." }))
const discardToolAction = vi.fn(async () => ({ ok: true, message: "Not done." }))
vi.mock("@/lib/tools/approve", () => ({
  approveToolAction: (...a: unknown[]) => approveToolAction(...(a as [])),
  discardToolAction: (...a: unknown[]) => discardToolAction(...(a as [])),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock("@/lib/adopt-folder", () => ({ addCompanyMemory: vi.fn() }))

// Hooks run outside a renderer: useState holds its initial value and the setter records nothing.
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return { ...real, default: real, useState: <T,>(init: T) => [init, () => {}] }
})

import { ToolActionCard, type ToolActionView } from "./tool-action-card"
import { AddMemoryCard } from "./dashboard/add-memory-card"

const view = (over: Partial<ToolActionView> = {}): ToolActionView => ({
  id: "act-1",
  summary: "Post the menu to Instagram",
  assistantName: "Ama",
  toolLabel: "Instagram",
  toolName: "create_post",
  arguments: { caption: "New menu" },
  status: "pending",
  ...over,
})
const html = (v: ToolActionView) => renderToStaticMarkup(React.createElement(ToolActionCard, { companyId: "acme", action: v }))

type El = React.ReactElement<{ children?: unknown; onClick?: () => unknown; type?: string }>
function buttons(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((c) => buttons(c, out))
  else if (React.isValidElement(node)) {
    const el = node as El
    if (el.type === "button") out.push(el)
    buttons(el.props.children, out)
  }
  return out
}

beforeEach(() => vi.clearAllMocks())

describe("ToolActionCard (AC16)", () => {
  it("pending: Approve, Discard and the outside sentence", () => {
    const out = html(view({ outside: true }))
    expect(out).toMatch(/<button[^>]*>Approve<\/button>/)
    expect(out).toMatch(/<button[^>]*>Discard<\/button>/)
    expect(out).toContain("Drafted after reading text from outside the company.")
    expect(out).toContain("Ama drafted this for Instagram (create_post).")
  })

  it("Approve calls the same server action with this company and this action", async () => {
    const tree = ToolActionCard({ companyId: "acme", action: view() })
    const approve = buttons(tree).find((b) => b.props.children === "Approve")!
    await approve.props.onClick!()
    expect(approveToolAction).toHaveBeenCalledWith("acme", "act-1")
    expect(discardToolAction).not.toHaveBeenCalled()
  })

  it("done: one line, no buttons, the result inside a closed <details>", () => {
    const out = html(view({ status: "done", result: "Posted." }))
    expect(out).toContain("save-card-settled")
    expect(out).toContain("Done: Post the menu to Instagram")
    expect(out).not.toContain("<button")
    expect(out).toMatch(/<details><summary>What happened<\/summary><p>Posted\.<\/p><\/details>/)
    expect(out).not.toContain("<dl")
  })
})

// AC27: a drafted skill's card shows every file in full, as added lines, before anything is in the company.
describe("ToolActionCard: a drafted skill", () => {
  const files = [
    { path: "invoices/SKILL.md", text: "---\nname: invoices\ndescription: \"When a bill is due.\"\n---\n\n# Invoices\n\nDraft it; never send it.\n" },
    { path: "invoices/refs/terms.md", text: "Net 30.\n" },
  ]
  const skill = (over: Partial<ToolActionView> = {}) => view({ summary: "New skill: invoices", toolLabel: "your skills", toolName: "invoices", arguments: {}, files, ...over })

  it("renders every path and every file's full text, with Approve and Not now and no exact-data fold", () => {
    const out = html(skill())
    for (const f of files) {
      expect(out).toContain(f.path)
      expect(out).toContain(f.text.replace(/"/g, "&quot;"))
    }
    expect(out).toContain("Ama drafted this skill from your chat. Every AI your company uses would follow it. Nothing is in your company until you approve it.")
    expect(out).toMatch(/<button[^>]*>Approve<\/button>/)
    expect(out).toMatch(/<button[^>]*>Not now<\/button>/)
    expect(out).not.toContain("Show exact data")
    expect(out).not.toContain("Discard")
    expect(out).not.toContain("Drafted after reading text from outside the company")
  })

  it("says so when the chat held outside text, and Not now is the same discard", async () => {
    expect(html(skill({ outside: true }))).toContain("Drafted after reading text from outside the company. Check it carefully before approving.")
    const notNow = buttons(ToolActionCard({ companyId: "acme", action: skill() })).find((b) => b.props.children === "Not now")!
    await notNow.props.onClick!()
    expect(discardToolAction).toHaveBeenCalledWith("acme", "act-1")
    expect(approveToolAction).not.toHaveBeenCalled()
  })
})

// Design review, round 1: every button says what it does, and the memory card neither claims the company
// "started empty" (a registered existing folder qualifies too) nor loses its reassurance on a phone.
describe("tooltips and the memory card's copy", () => {
  it("Approve and Not now on a drafted skill each carry a tooltip", () => {
    const out = html(view({ toolLabel: "your skills", arguments: {}, files: [{ path: "x/SKILL.md", text: "# X\n" }] }))
    expect(out).toMatch(/<button[^>]*title="Writes these files into your company and saves them"[^>]*>Approve<\/button>/)
    expect(out).toMatch(/<button[^>]*title="Throws this draft away. Nothing is written"[^>]*>Not now<\/button>/)
  })

  it("Add company memory says the company has no memory yet, keeps the reassurance as its own line, and has a tooltip", () => {
    const out = renderToStaticMarkup(React.createElement(AddMemoryCard, { companyId: "acme", companyName: "Acme" }))
    expect(out).toContain("Acme has no company memory yet.")
    expect(out).not.toContain("started empty")
    expect(out).toContain('<span class="add-memory-keep">Nothing you already have is changed.</span>')
    expect(out).toMatch(/<button[^>]*title="Adds the memory folders without changing anything you already have"[^>]*>Add company memory<\/button>/)
  })
})
