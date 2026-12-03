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

// Hooks run outside a renderer: useState holds its initial value and the setter records nothing.
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return { ...real, default: real, useState: <T,>(init: T) => [init, () => {}] }
})

import { ToolActionCard, type ToolActionView } from "./tool-action-card"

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
