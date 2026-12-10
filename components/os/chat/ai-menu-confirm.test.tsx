import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run AiMenu as a function with scripted hooks (dictation-session.test.tsx's pattern).
// Slots, in call order: 0 ownOpen, 1 pending, 2 message, 3 loaded, 4 now, 5 seen, 6 confirmed.
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, i: 0 }))
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return {
    ...real,
    useContext: () => null,
    useEffect: () => {},
    useState: (init: unknown) => {
      const idx = h.i++
      h.setters[idx] ??= vi.fn()
      return [idx in h.states ? h.states[idx] : init, h.setters[idx]]
    },
  }
})
const act = vi.hoisted(() => ({ setAiExecutor: vi.fn(), setChatModel: vi.fn() }))
vi.mock("@/lib/set-ai-executor", () => act)
vi.mock("@/lib/ai-readiness", () => ({ getAiReadiness: vi.fn(async () => ({})) }))
vi.mock("next/link", () => ({ default: "a" }))

import { AiMenu, AiMenuContent } from "./ai-menu"

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
const find = (node: unknown, match: (el: El) => boolean, out: El[] = []): El[] => {
  if (Array.isArray(node)) node.forEach((n) => find(n, match, out))
  else if (node && typeof node === "object" && "props" in node) {
    if (match(node as El)) out.push(node as El)
    find((node as El).props.children, match, out)
  }
  return out
}
const text = (node: unknown): string =>
  typeof node === "string" ? node : Array.isArray(node) ? node.map(text).join("") : node && typeof node === "object" && "props" in node ? text((node as El).props.children) : ""

// createElement, not JSX: the page's chip is a plain `<a>` (the no-script way to the profile), which lint flags in JSX.
const chipChild = React.createElement("a", { className: "ai-chip-btn", href: "/c/acme/agents#ai" }, "Claude Code", <span key="left" className="ai-chip-left">76% left</span>)
const render = (currentId = "claude-code", model: string | null = null) => {
  h.i = 0
  return AiMenu({ companyId: "acme", currentId, model, limits: [], ready: "ready", children: chipChild }) as unknown
}
const content = (tree: unknown) => find(tree, (el) => el.type === AiMenuContent)[0].props as unknown as React.ComponentProps<typeof AiMenuContent>
const chip = (tree: unknown) => find(tree, (el) => el.type === "a")[0]

beforeEach(() => {
  h.states = []
  h.setters = []
  act.setAiExecutor.mockReset()
  act.setChatModel.mockReset()
})

describe("AiMenu after a switch the server accepted (AC3)", () => {
  it("shows the new AI on the chip and in the menu without waiting for the page to refresh", async () => {
    act.setAiExecutor.mockResolvedValue({ ok: true })
    content(render()).onPickAgent("kiro")
    await vi.waitFor(() => expect(h.setters[6]).toHaveBeenCalled())
    expect(act.setAiExecutor).toHaveBeenCalledWith("acme", "kiro")
    const update = h.setters[6].mock.calls[0][0] as (c: object) => object
    h.states[6] = update({})

    const tree = render()
    const a = chip(tree)
    expect(a.props.href).toBe("/c/acme/agents#ai")
    expect(text(a)).toContain("Kiro")
    expect(text(a)).not.toContain("Claude Code")
    // The usage figure belongs to the old AI, so it goes with it.
    expect(text(a)).not.toContain("% left")
    expect(content(tree).currentId).toBe("kiro")
  })

  it("keeps the old name and shows the refusal when the server says no", async () => {
    act.setAiExecutor.mockResolvedValue({ ok: false, message: "Kiro can't be used here." })
    content(render()).onPickAgent("kiro")
    await vi.waitFor(() => expect(h.setters[2]).toHaveBeenCalledWith("Kiro can't be used here."))
    expect(h.setters[6]).not.toHaveBeenCalled()
    expect(text(chip(render()))).toContain("Claude Code")
  })

  it("shows a model the server accepted (AC7)", async () => {
    act.setChatModel.mockResolvedValue({ ok: true })
    content(render()).onPickModel("opus")
    await vi.waitFor(() => expect(h.setters[6]).toHaveBeenCalled())
    h.states[6] = (h.setters[6].mock.calls[0][0] as (c: object) => object)({})
    expect(content(render()).model).toBe("opus")
  })

  it("hands back to the page once the page has caught up", () => {
    h.states[5] = { currentId: "claude-code", model: null }
    h.states[6] = { ai: "kiro" }
    render("kiro")
    expect(h.setters[5]).toHaveBeenCalledWith({ currentId: "kiro", model: null })
    expect(h.setters[6]).toHaveBeenCalledWith({})
  })
})
