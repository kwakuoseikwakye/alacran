import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/lib/assistant/actions", () => ({ saveRoutine: vi.fn(), deleteRoutine: vi.fn(), setRoutineOn: vi.fn(), runRoutine: vi.fn() }))

import { RoutinesPanel, daysLabel, lastRunText, submitRoutine } from "./routines-panel"

const R = [
  { id: "morning", name: "Morning brief", prompt: "Summarise", time: "07:30", days: [1, 2, 3, 4, 5] },
  { id: "eve", name: "Evening", prompt: "Wrap", time: "18:00", days: [0, 1, 2, 3, 4, 5, 6] },
]
const render = (editable: boolean, skipped = 0) =>
  renderToStaticMarkup(<RoutinesPanel companyId="acme" routines={R} onIds={["morning"]} lastRuns={{ morning: { date: "2026-12-03", outcome: "done", chatId: "c1" } }} skipped={skipped} editable={editable} />)

describe("Routines tab", () => {
  it("lists name, time and days with a per-computer switch, and the actions", () => {
    const html = render(true)
    expect(html).toContain("Morning brief")
    expect(html).toContain("07:30 · Mon, Tue, Wed, Thu, Fri")
    expect(html).toContain("Every day")
    expect(html.match(/On this computer/g)!.length).toBeGreaterThanOrEqual(2)
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('aria-checked="false"')
    for (const label of ["Run now", "Edit", "Delete", "Add routine"]) expect(html).toContain(label)
  })
  it("says plainly that runs count toward the plan and start paused", () => {
    expect(render(true)).toMatch(/counts toward your plan’s usage/)
    expect(render(true)).toMatch(/paused by default/)
  })
  it("notes routines that couldn't be read", () => {
    expect(render(true, 1)).toContain("1 routine couldn’t be read")
  })
  it("is read-only for a folder the app only opens", () => {
    const html = render(false)
    expect(html).toContain("Morning brief")
    for (const label of ["Run now", "Edit", "Delete", "Add routine", 'role="switch"']) expect(html).not.toContain(label)
  })
  it("daysLabel", () => expect(daysLabel([0, 6])).toBe("Sun, Sat"))
  // AC10: a routine's outcome is visible in its row, with a way into the chat it ran as.
  it("shows the last run's outcome with a link to its chat", () => {
    const html = render(true)
    expect(html).toContain("Last run 2026-12-03: done.")
    expect(html).toContain('href="/c/acme/chat/c1"')
    expect(html).toContain("Open the chat")
  })
  it("lastRunText has words for every outcome, and nothing for a routine that never ran", () => {
    expect(lastRunText(undefined)).toBeNull()
    for (const outcome of ["claimed", "done", "failed", "missed", "skipped"] as const) {
      expect(lastRunText({ date: "2026-12-03", outcome })).toMatch(/^Last run 2026-12-03: \S/)
    }
    expect(lastRunText({ date: "2026-12-03", outcome: "failed" })).toContain("didn’t finish")
  })
})

describe("submitRoutine", () => {
  const draft = { name: " Brief ", prompt: "Hi", time: "08:00", days: [1] }
  it("sends validated fields (and the id for an edit) to the action", async () => {
    const save = vi.fn(async () => ({ ok: true as const }))
    expect(await submitRoutine(save, "acme", { ...draft, id: "brief" })).toBeNull()
    expect(save).toHaveBeenCalledWith("acme", { id: "brief", name: "Brief", prompt: "Hi", time: "08:00", days: [1] })
  })
  it("stops bad input before the action, and passes on a server refusal", async () => {
    const save = vi.fn(async () => ({ ok: false as const, message: "No." }))
    expect(await submitRoutine(save, "acme", { ...draft, time: "25:00" })).toMatch(/time/)
    expect(await submitRoutine(save, "acme", { ...draft, days: [] })).toMatch(/day/)
    expect(save).not.toHaveBeenCalled()
    expect(await submitRoutine(save, "acme", draft)).toBe("No.")
  })
})

describe("Routines tab stays client-safe", () => {
  // A client component that reaches node:fs fails `next build` while tsc and vitest stay green.
  it("imports nothing that loads Node modules", async () => {
    const { readFile } = await import("node:fs/promises")
    for (const f of ["components/os/assistant/routines-panel.tsx", "components/os/assistant/tools-panel.tsx", "lib/assistant/routine-def.ts", "lib/assistant/basics.ts", "lib/chat/limits.ts"]) {
      const src = await readFile(f, "utf8")
      expect(src, f).not.toMatch(/from "(node:|@\/lib\/chat\/conversation|@\/lib\/data-dir)/)
    }
  })
})
