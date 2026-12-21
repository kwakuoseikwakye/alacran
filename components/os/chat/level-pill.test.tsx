import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DropdownMenu } from "radix-ui"
globalThis.React = React

// No DOM: LevelPill runs as a function with scripted hooks. useState slots: 0 open, 1 confirming.
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, i: 0, advanced: false }))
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
vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => h.advanced }))
vi.mock("./agent-picker", () => ({ BUSY_TIP: "Wait for the answer to finish" }))

import { FULL_ACCESS_WARNED_KEY, FULL_ACCESS_WARNING, LevelMenu, LevelPill, shownLevels } from "./level-pill"
import { AlertDialog, AlertDialogAction, AlertDialogDescription } from "@/components/ui/alert-dialog"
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
const store = new Map<string, string>()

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
  h.advanced = false
  onChange = vi.fn()
  store.clear()
  ;(globalThis as { window?: unknown }).window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } }
})
afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

describe("LevelPill", () => {
  it("a menu of the offered levels by their labels", () => {
    h.advanced = true
    expect(menuOf(render()).levels).toEqual(ALL)
    const out = menuHtml(ALL)
    expect([...out.matchAll(/ai-menu-name">([^<]+)/g)].map((m) => m[1])).toEqual(["Ask", "Auto", "Approve for me", "Full access"])
    expect(menuOf(render({ offered: ["ask"] })).levels).toEqual(["ask"])
  })

  // Design r0: the two levels people choose between say what they mean on hover.
  it("Auto and Ask carry a short title saying what each does", () => {
    const out = menuHtml(["ask", "auto-edits"])
    expect(out).toContain('title="Auto: works like your terminal; finished jobs save themselves"')
    expect(out).toContain('title="Ask: you approve each step"')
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

  it("full access is hidden in simple mode", () => {
    h.advanced = false
    expect(menuOf(render()).levels).toEqual(["ask", "auto-edits", "approve-for-me"])
    expect(shownLevels(ALL, false)).not.toContain("full-access")
  })

  it("full access is hidden when not offered even in advanced mode", () => {
    h.advanced = true
    expect(menuOf(render({ offered: ["ask", "auto-edits"] })).levels).toEqual(["ask", "auto-edits"])
  })

  it("the warning shows once: the first choice asks, Turn on remembers it, the next choice goes straight through", () => {
    h.advanced = true
    menuOf(render()).onChoose("full-access")
    expect(h.setters[1]).toHaveBeenCalledWith(true)
    expect(onChange).not.toHaveBeenCalled()

    // The dialog's words and its two buttons.
    h.states[1] = true
    const tree = render()
    const dialog = find(tree, (el) => el.type === AlertDialog)[0]
    expect(dialog.props.open).toBe(true)
    expect(find(dialog, (el) => el.type === AlertDialogDescription)[0].props.children).toBe(FULL_ACCESS_WARNING)
    expect(FULL_ACCESS_WARNING).toBe(
      "Full access lets your assistant change files in this company's folder without asking. Commands, the company memory, and anything after it reads someone else's words still ask. Turn it on?"
    )
    const turnOn = find(dialog, (el) => el.type === AlertDialogAction)[0]
    expect(turnOn.props.children).toBe("Turn on")
    expect(JSON.stringify(find(dialog, (el) => (el.type as { name?: string })?.name === "AlertDialogCancel")[0]?.props.children)).toBe('"Cancel"')
    ;(turnOn.props.onClick as () => void)()
    expect(onChange).toHaveBeenCalledWith("full-access")
    expect(store.get(FULL_ACCESS_WARNED_KEY)).toBe("1")

    // Warned already: no dialog.
    h.states[1] = false
    h.setters[1].mockClear()
    onChange.mockClear()
    menuOf(render()).onChoose("full-access")
    expect(h.setters[1]).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenCalledWith("full-access")
  })

  it("storage that throws means the warning shows (the safe direction)", () => {
    h.advanced = true
    ;(globalThis as { window?: unknown }).window = { localStorage: { getItem: () => { throw new Error("off") }, setItem: () => { throw new Error("off") } } }
    menuOf(render()).onChoose("full-access")
    expect(h.setters[1]).toHaveBeenCalledWith(true)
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
