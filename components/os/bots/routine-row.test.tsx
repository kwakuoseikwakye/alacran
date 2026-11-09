import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

const h = vi.hoisted(() => ({
  states: [] as unknown[],
  setters: [] as Array<ReturnType<typeof vi.fn>>,
  push: vi.fn(),
  refresh: vi.fn(),
  actions: { saveRoutine: vi.fn(), deleteRoutine: vi.fn(), setRoutineOn: vi.fn(), runRoutine: vi.fn() },
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: h.push, refresh: h.refresh }) }))
vi.mock("@/lib/bots/actions", () => h.actions)
// No DOM in this suite: call the row as a function with scripted state, then read its element tree.
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  let i = 0
  return {
    ...real,
    useState: (init: unknown) => {
      const idx = i++ % 3
      const set = vi.fn()
      h.setters[idx] = set
      return [idx in h.states ? h.states[idx] : init, set]
    },
    useTransition: () => [false, (fn: () => unknown) => void fn()],
  }
})

import { RoutineRow } from "./routines-panel"

const R = { id: "morning", name: "Morning brief", prompt: "Hi", time: "07:30", days: [1] }
type El = { type: unknown; props: { children?: unknown; [k: string]: unknown } }
const walk = (node: unknown, out: El[] = []): El[] => {
  if (Array.isArray(node)) node.forEach((n) => walk(n, out))
  else if (node && typeof node === "object" && "props" in node) {
    out.push(node as El)
    walk((node as El).props.children, out)
  }
  return out
}
const text = (n: unknown): string => (typeof n === "string" ? n : Array.isArray(n) ? n.map(text).join("") : n && typeof n === "object" && "props" in n ? text((n as El).props.children) : "")
const render = (states: unknown[] = []) => {
  h.states = states
  return walk(RoutineRow({ routine: R, on: false, companyId: "acme", botSlug: "sales" }))
}
const button = (els: El[], label: string) => els.find((e) => e.props.onClick && text(e.props.children) === label)!
const settle = () => new Promise((r) => setTimeout(r))

beforeEach(() => {
  Object.values(h.actions).forEach((f) => f.mockReset())
  h.push.mockReset(); h.refresh.mockReset()
})

describe("RoutineRow", () => {
  it("the switch sets this computer's state for that routine", async () => {
    h.actions.setRoutineOn.mockResolvedValue({ ok: true })
    const sw = render().find((e) => e.props.onCheckedChange)!
    ;(sw.props.onCheckedChange as (on: boolean) => void)(true)
    await settle()
    expect(h.actions.setRoutineOn).toHaveBeenCalledWith("acme", "sales", "morning", true)
    expect(h.refresh).toHaveBeenCalled()
  })
  it("Run now runs the routine and opens its chat", async () => {
    h.actions.runRoutine.mockResolvedValue({ ok: true, chatId: "abc" })
    ;(button(render(), "Run now").props.onClick as () => void)()
    await settle()
    expect(h.actions.runRoutine).toHaveBeenCalledWith("acme", "sales", "morning")
    expect(h.push).toHaveBeenCalledWith("/c/acme/bots/sales/abc")
  })
  it("Run now shows the refusal", async () => {
    h.actions.runRoutine.mockResolvedValue({ ok: false, message: "A routine is running right now." })
    ;(button(render(), "Run now").props.onClick as () => void)()
    await settle()
    expect(h.push).not.toHaveBeenCalled()
    expect(h.setters[2]).toHaveBeenCalledWith("A routine is running right now.")
  })
  it("a refused Run now that saved a chat offers a link to it", async () => {
    h.actions.runRoutine.mockResolvedValue({ ok: false, message: "It couldn't run.", chatId: "abc" })
    ;(button(render(), "Run now").props.onClick as () => void)()
    await settle()
    expect(h.setters[2]).toHaveBeenCalledWith({ message: "It couldn't run.", chatId: "abc" })
    const shown = render([false, false, { message: "It couldn't run.", chatId: "abc" }])
    expect(text(shown)).toContain("It couldn't run.")
    expect(shown.find((e) => e.props.href === "/c/acme/bots/sales/abc")).toBeTruthy()
  })
  it("an ON routine that waits for tomorrow says so", () => {
    h.states = []
    const row = (on: boolean, startsTomorrow: boolean) => text(walk(RoutineRow({ routine: R, on, startsTomorrow, companyId: "acme", botSlug: "sales" })))
    expect(row(true, true)).toContain("Starts tomorrow — use Run now to run it today.")
    expect(row(true, false)).not.toContain("Starts tomorrow")
    expect(row(false, true)).not.toContain("Starts tomorrow")
  })
  it("one click on Delete only asks; Delete after the question deletes", async () => {
    ;(button(render(), "Delete").props.onClick as () => void)()
    expect(h.actions.deleteRoutine).not.toHaveBeenCalled()
    expect(h.setters[1]).toHaveBeenCalledWith(true)
    h.actions.deleteRoutine.mockResolvedValue({ ok: true })
    const asking = render([false, true, null])
    expect(asking.map((e) => text(e.props.children)).join("|")).toContain("Delete this routine?")
    ;(button(asking, "Keep").props.onClick as () => void)()
    expect(h.setters[1]).toHaveBeenCalledWith(false)
    ;(button(asking, "Delete").props.onClick as () => void)()
    await settle()
    expect(h.actions.deleteRoutine).toHaveBeenCalledWith("acme", "sales", "morning")
  })
})
