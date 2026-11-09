import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock("@/lib/bots/actions", () => ({ saveRoutine: vi.fn(), deleteRoutine: vi.fn(), setRoutineOn: vi.fn(), runRoutine: vi.fn() }))

import { RoutinesPanel, daysLabel, submitRoutine } from "./routines-panel"

const R = [
  { id: "morning", name: "Morning brief", prompt: "Summarise", time: "07:30", days: [1, 2, 3, 4, 5] },
  { id: "eve", name: "Evening", prompt: "Wrap", time: "18:00", days: [0, 1, 2, 3, 4, 5, 6] },
]
const render = (editable: boolean, skipped = 0) =>
  renderToStaticMarkup(<RoutinesPanel companyId="acme" botSlug="sales" routines={R} onIds={["morning"]} skipped={skipped} editable={editable} />)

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
})

describe("submitRoutine", () => {
  const draft = { name: " Brief ", prompt: "Hi", time: "08:00", days: [1] }
  it("sends validated fields (and the id for an edit) to the action", async () => {
    const save = vi.fn(async () => ({ ok: true as const }))
    expect(await submitRoutine(save, "acme", "sales", { ...draft, id: "brief" })).toBeNull()
    expect(save).toHaveBeenCalledWith("acme", "sales", { id: "brief", name: "Brief", prompt: "Hi", time: "08:00", days: [1] })
  })
  it("stops bad input before the action, and passes on a server refusal", async () => {
    const save = vi.fn(async () => ({ ok: false as const, message: "No." }))
    expect(await submitRoutine(save, "acme", "sales", { ...draft, time: "25:00" })).toMatch(/time/)
    expect(await submitRoutine(save, "acme", "sales", { ...draft, days: [] })).toMatch(/day/)
    expect(save).not.toHaveBeenCalled()
    expect(await submitRoutine(save, "acme", "sales", draft)).toBe("No.")
  })
})

describe("Routines tab stays client-safe", () => {
  // A client component that reaches node:fs fails `next build` while tsc and vitest stay green.
  it("imports nothing that loads Node modules", async () => {
    const { readFile } = await import("node:fs/promises")
    for (const f of ["components/os/bots/routines-panel.tsx", "lib/bots/routine-def.ts", "lib/bots/types.ts", "lib/chat/limits.ts"]) {
      const src = await readFile(f, "utf8")
      expect(src, f).not.toMatch(/from "(node:|@\/lib\/chat\/conversation|@\/lib\/data-dir)/)
    }
  })
})
