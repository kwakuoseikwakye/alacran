import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DropdownMenu } from "radix-ui"
globalThis.React = React

// No DOM: LevelPill runs as a function with scripted hooks. useState slot: 0 open.
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, i: 0}))
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return {
    ...real,
    useState: (init: unknown) => {
      const idx = h.i++
      h.setters[idx] ??= vi.fn()
      return [idx in h.states ? h.states[idx] : init, h.setters[idx]]
    },
  }
})
vi.mock("./agent-picker", () => ({ BUSY_TIP: "Wait for the answer to finish" }))

import { LevelMenu, LevelPill } from "./level-pill"
import type { Level } from "@/lib/chat-engine/types"
import { Tip } from "@/components/os/tip"

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
const find = (node: unknown, match: (el: El) => boolean, out: El[] = []): El[] => {
  if (Array.isArray(node)) node.forEach((n) => find(n, match, out))
  else if (node && typeof node === "object" && "props" in node) {
    if (match(node as El)) out.push(node as El)
    find((node as El).props.children, match, out)
  }
  return out
}
const ALL: Level[] = ["ask", "auto-edits", "approve-for-me", "full-access"]

let onChange: ReturnType<typeof vi.fn>
const render = (over: Partial<React.ComponentProps<typeof LevelPill>> = {}) => {
  h.i = 0
  return LevelPill({ level: "ask", offered: ALL, busy: false, onChange, ...over }) as unknown
}
const menuOf = (tree: unknown) => find(tree, (el) => el.type === LevelMenu)[0].props as unknown as React.ComponentProps<typeof LevelMenu>
const menuHtml = (levels: Level[]) =>
  renderToStaticMarkup(
    <DropdownMenu.Root open modal={false}>
      <LevelMenu level="ask" levels={levels} onChoose={() => {}} />
    </DropdownMenu.Root>
  )

beforeEach(() => {
  h.states = []
  h.setters = []
  onChange = vi.fn()
})

describe("LevelPill", () => {
  it("a menu of the offered levels by their labels", () => {
    expect(menuOf(render()).levels).toEqual(ALL)
    const out = menuHtml(ALL)
    expect([...out.matchAll(/ai-menu-name">([^<]+)/g)].map((m) => m[1])).toEqual(["Ask", "Auto", "Approve for me", "Full access"])
    expect(menuOf(render({ offered: ["ask"] })).levels).toEqual(["ask"])
  })

  it("each level says what it means under its name", () => {
    const out = menuHtml(["ask", "auto-edits", "full-access"])
    for (const means of ["You approve each step", "Works on its own, and asks before the riskier steps", "Works like your Terminal: runs commands, opens files and uses your tools and apps without asking"]) expect(out).toContain(means)
  })

  it("the pill names the level", () => {
    h.i = 0
    expect(renderToStaticMarkup(<>{LevelPill({ level: "ask", offered: ["ask"], busy: false, onChange: () => {} })}</>)).toContain("Approvals: Ask")
  })

  it("carries a one-word label for a phone, the full name staying in aria-label", () => {
    h.i = 0
    // The default non-Ask level is "Auto" in both places (2026-12-12): the owner's own word for it.
    const out = renderToStaticMarkup(<>{LevelPill({ level: "auto-edits", offered: ["ask", "auto-edits"], busy: false, onChange: () => {} })}</>)
    expect(out).toContain('aria-label="Approvals: Auto"')
    expect(out).toContain('<span class="level-pill-full">Auto</span>')
    expect(out).toContain('<span class="level-pill-short">Auto</span>')
    const approve = renderToStaticMarkup(<>{LevelPill({ level: "approve-for-me", offered: ["ask", "approve-for-me"], busy: false, onChange: () => {} })}</>)
    expect(approve).toContain('<span class="level-pill-short">Approve</span>')
  })

  it("choosing full access needs no second question", () => {
    menuOf(render()).onChoose("full-access")
    expect(onChange).toHaveBeenCalledWith("full-access")
  })

  it("other levels change at once; the current one changes nothing", () => {
    menuOf(render()).onChoose("auto-edits")
    expect(onChange).toHaveBeenCalledWith("auto-edits")
    onChange.mockClear()
    menuOf(render()).onChoose("ask")
    expect(onChange).not.toHaveBeenCalled()
  })

  it("while busy, the pill never opens and says why", () => {
    h.states[0] = true
    const tree = render({ busy: true })
    const root = find(tree, (el) => el.type === DropdownMenu.Root)[0]
    expect(root.props.open).toBe(false)
    const button = find(tree, (el) => el.type === "button")[0]
    expect(button.props["aria-disabled"]).toBe(true)
    expect(find(tree, (el) => el.type === Tip)[0].props.text).toBe("Wait for the answer to finish")
  })
})
