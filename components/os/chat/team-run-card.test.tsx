import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { FAILED, keepsPolling, refusalText, TeamRunView, type TeamRunViewProps } from "./team-run-card"
import type { TeamRun } from "@/lib/team/types"
import { GateCard } from "./gate-card"
import { PermissionCard } from "./permission-card"

const run = (over: Partial<TeamRun> = {}): TeamRun => ({
  v: 1, id: "11111111-2222-4333-8444-555555555555", companyId: "acme", chatId: "cccccccc-2222-4333-8444-555555555555", turnId: "t1",
  request: "Write the onboarding guide", selection: { agentId: "claude-code", model: "opus", level: "auto-edits" }, status: "building",
  checklist: [{ id: 1, text: "A welcome section" }, { id: 2, text: "A first-week plan" }], verdicts: [], round: 1, maxRounds: 3, turns: [],
  touched: {}, ranCommand: false, outsideText: false, dirtyAtStart: [], createdAt: "2026-12-13T10:00:00Z", updatedAt: "2026-12-13T10:00:00Z", ...over,
})
const html = (r: TeamRun, extra: Partial<TeamRunViewProps> = {}) =>
  renderToStaticMarkup(<TeamRunView run={r} act={() => {}} answerPermission={() => {}} {...extra} />)
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ")
const buttons = (s: string) => [...s.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
const touched = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}.md`, "h"]))

describe("TeamRunView", () => {
  it("awaiting-start: an editable line per item, Add a line, Start and Cancel", () => {
    const out = html(run({ status: "awaiting-start", round: 0 }))
    expect(out).toContain('value="A welcome section"')
    expect(out).toContain('value="A first-week plan"')
    expect((out.match(/<input/g) ?? []).length).toBe(2)
    expect(buttons(out)).toEqual(expect.arrayContaining(["Add a line", "Start", "Cancel"]))
  })

  it("awaiting-start with unsaved changes says how many files and what Approve does", () => {
    const out = html(run({ status: "awaiting-start", round: 0, dirtyAtStart: ["a.md", "b.md"] }))
    expect(text(out)).toContain("You have unsaved changes in 2 files. If the team changes one of them, Approve saves your changes too.")
    expect(text(html(run({ status: "awaiting-start", round: 0 })))).not.toContain("unsaved changes")
  })

  it("building, round 2 of 3: the strip, ticks from verdicts, and Stop", () => {
    const out = html(run({ status: "building", round: 2, verdicts: [{ id: 1, met: true, evidence: "x" }, { id: 2, met: false, evidence: "y" }] }))
    const t = text(out)
    for (const s of ["Plan ✓", "Build", "round 2 of 3", "Check"]) expect(t).toContain(s)
    expect(out).toMatch(/data-met="true"[^>]*>.*A welcome section/)
    expect(out).toMatch(/data-met="false"[^>]*>.*A first-week plan/)
    expect(buttons(out)).toContain("Stop")
  })

  it("waiting: the gate's title and draft, Approve and Not now", () => {
    const card = { kind: "gate" as const, id: "g1", row: "publication" as const, title: "Post the guide on the blog", draft: "Welcome, everyone", next: "It goes live.", outcome: "pending" as const }
    const out = html(run({ status: "waiting", round: 1, pendingGate: { role: "build", card } }))
    expect(text(out)).toContain("Post the guide on the blog")
    expect(text(out)).toContain("Welcome, everyone")
    expect(buttons(out)).toEqual(expect.arrayContaining(["Approve", "Not now"]))
  })

  it("done, unresolved: rounds and files, Approve and Undo", () => {
    const out = html(run({ status: "done", round: 2, touched: touched(7) }))
    expect(text(out)).toContain("Done in 2 rounds · 7 files changed")
    expect(buttons(out)).toEqual(expect.arrayContaining(["Approve", "Undo"]))
  })

  it("done and held at Auto: says why, above Approve and Undo", () => {
    const out = html(run({ status: "done", round: 1, touched: touched(1), heldBecause: "A command ran during the run, so it waits for your OK." }))
    expect(text(out)).toContain("Done in 1 round · 1 file changed")
    const t = text(out)
    expect(t.indexOf("A command ran during the run, so it waits for your OK.")).toBeGreaterThan(-1)
    expect(t.indexOf("A command ran during the run")).toBeLessThan(t.indexOf("Approve"))
  })

  it("a voided check's kept files are named once", () => {
    const out = html(run({ status: "done", round: 1, touched: touched(1), turns: [
      { role: "check", round: 1, chatId: "x", startedAt: "", outcome: "voided", keptChanges: ["notes/a.md", "notes/b.md"] },
    ] }))
    expect(text(out)).toContain("Left alone because someone else changed them: notes/a.md, notes/b.md")
    expect(text(html(run({ status: "done", round: 1, touched: touched(1) })))).not.toContain("Left alone because someone else")
  })

  it("out-of-rounds: which lines are unmet, Approve what's done, Undo and Two more rounds", () => {
    const out = html(run({ status: "out-of-rounds", round: 3, touched: touched(2), verdicts: [{ id: 1, met: true, evidence: "" }, { id: 2, met: false, evidence: "" }] }))
    const t = text(out)
    expect(t).toMatch(/Not done yet: A first-week plan/)
    expect(t).not.toMatch(/Not done yet:[^.]*A welcome section/)
    expect(buttons(out).map((b) => b.replace(/&#x27;/g, "'"))).toEqual(expect.arrayContaining(["Approve what's done", "Undo", "Two more rounds"]))
  })

  for (const status of ["outside-text", "failed", "stopped"] as const) {
    it(`${status}: the reason, and Approve and Undo only when something changed`, () => {
      const out = html(run({ status, reason: "Something plain went wrong.", touched: touched(1) }))
      expect(text(out)).toContain("Something plain went wrong.")
      expect(buttons(out)).toEqual(expect.arrayContaining(["Approve", "Undo"]))
      const none = html(run({ status, reason: "Something plain went wrong." }))
      expect(text(none)).toContain("Something plain went wrong.")
      expect(buttons(none)).not.toContain("Approve")
      expect(buttons(none)).not.toContain("Undo")
    })
  }

  it('resolved approved: "Saved." and no buttons', () => {
    const out = html(run({ status: "done", touched: touched(2), resolution: "approved" }))
    expect(text(out)).toContain("Saved.")
    expect(buttons(out)).toEqual([])
  })

  it("resolved undone with files left alone names them", () => {
    const out = html(run({ status: "done", touched: touched(2), resolution: "undone", leftAlone: ["x.md"] }))
    expect(text(out)).toContain("Undone. Left alone because they changed since: x.md")
    expect(buttons(out)).toEqual([])
  })

  it("a refusal's message shows inline", () => {
    expect(text(html(run({ status: "done", touched: touched(1) }), { notice: "That's already been settled." }))).toContain("That's already been settled.")
  })

  it("the finished diff is one collapsed section per file", () => {
    const out = html(run({ status: "done", touched: touched(2) }), { diff: [{ path: "a.md", before: "old", after: "new" }, { path: "b.md", before: null, after: "made" }] })
    expect(out.match(/<details/g)?.length).toBe(2)
    expect(out).not.toMatch(/<details[^>]* open/)
    expect(text(out)).toContain("a.md")
    expect(text(out)).toContain("b.md")
  })

  it("the live role's permission card is shown", () => {
    const live = { turnId: "t", text: "", steps: [], agentId: "claude-code", model: "opus", activity: "waiting" as const, startedAt: "2026-12-13T10:00:00Z",
      cards: [{ kind: "permission" as const, requestId: "r1", stepId: "s1", verb: "run", target: "npm test", outcome: "pending" as const }] }
    const out = html({ ...run({ status: "building", activeChatId: "dddddddd-2222-4333-8444-555555555555" }), live } as TeamRun)
    expect(buttons(out)).toEqual(expect.arrayContaining(["Deny", "Allow"]))
  })

  it("keeps asking while the team works; once finished, asks once more (an Auto run saves itself) and then stops", () => {
    expect(keepsPolling(run({ status: "building" }), false)).toBe(true)
    expect(keepsPolling(run({ status: "awaiting-start" }), true)).toBe(true)
    // The first finished read: one more, to catch the self-save.
    expect(keepsPolling(run({ status: "done", touched: touched(1) }), false)).toBe(true)
    // The second: stop, even though Approve and Undo still apply (they restart it with the re-read).
    expect(keepsPolling(run({ status: "done", touched: touched(1) }), true)).toBe(false)
    expect(keepsPolling(run({ status: "failed" }), true)).toBe(false)
  })

  it("a refusal shows the runner's message, else the local gate's error, else a plain sentence", () => {
    expect(refusalText({ ok: false, message: "Nope." })).toBe("Nope.")
    expect(refusalText({ error: "Forbidden." })).toBe("Forbidden.")
    expect(refusalText(null)).toBe(FAILED)
    expect(FAILED).toBe("That didn't go through, so nothing changed. Try again.")
  })

  it("before Start, each line has a Remove control", () => {
    const out = html(run({ status: "awaiting-start", round: 0 }))
    expect(out).toContain('aria-label="Remove line 1"')
    expect(out).toContain('aria-label="Remove line 2"')
  })

  it("while the team works, the unsaved-changes sentence stays conditional", () => {
    const t = text(html(run({ status: "building", dirtyAtStart: ["a.md", "b.md"], touched: { "a.md": "h" } })))
    expect(t).toContain("You have unsaved changes in 2 files. If the team changes one of them, Approve saves your changes too.")
    expect(t).not.toContain("Approve also saves")
  })

  it("once finished, it names exactly which unsaved files the team touched, or says nothing", () => {
    const hit = text(html(run({ status: "done", dirtyAtStart: ["a.md", "b.md", "c.md"], touched: { "a.md": "h", "b.md": null, "z.md": "h" } })))
    expect(hit).toContain("Approve also saves your own unsaved changes in: a.md, b.md")
    expect(hit).not.toContain("If the team changes one of them")
    const miss = text(html(run({ status: "done", dirtyAtStart: ["c.md"], touched: { "z.md": "h" } })))
    expect(miss).not.toContain("unsaved changes")
    const settled = text(html(run({ status: "done", dirtyAtStart: ["a.md"], touched: { "a.md": "h" }, resolution: "approved" })))
    expect(settled).not.toContain("unsaved changes")
  })

  it("a gate or permission answer is ignored while an action is in flight", () => {
    type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
    const find = (n: unknown, type: unknown): El[] =>
      Array.isArray(n) ? n.flatMap((c) => find(c, type)) : n && typeof n === "object" && "props" in n ? [...((n as El).type === type ? [n as El] : []), ...find((n as El).props.children, type)] : []
    const card = { kind: "gate" as const, id: "g1", row: "publication" as const, title: "Post it", draft: "x", next: "y", outcome: "pending" as const }
    const live = { turnId: "t", text: "", steps: [], agentId: "a", model: "m", activity: "waiting" as const, startedAt: "",
      cards: [{ kind: "permission" as const, requestId: "r1", stepId: "s1", verb: "run", target: "npm test", outcome: "pending" as const }] }
    for (const busy of [true, false]) {
      const act = vi.fn()
      const answerPermission = vi.fn()
      const waiting = TeamRunView({ run: run({ status: "waiting", pendingGate: { role: "build", card } }), act, answerPermission, busy })
      ;(find(waiting, GateCard)[0].props.onSettle as (a: boolean) => void)(true)
      const building = TeamRunView({ run: { ...run({ status: "building", activeChatId: "x" }), live } as TeamRun, act, answerPermission, busy })
      ;(find(building, PermissionCard)[0].props.onAnswer as (a: boolean) => void)(true)
      expect(act).toHaveBeenCalledTimes(busy ? 0 : 1)
      expect(answerPermission).toHaveBeenCalledTimes(busy ? 0 : 1)
    }
  })
})
