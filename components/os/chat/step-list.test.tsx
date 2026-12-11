import { describe, it, expect } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { groupSteps, StepList, stepsSummary } from "./step-list"
import { STEP_DETAIL_MAX, type Step } from "@/lib/chat-engine/types"

const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 10, 0, s)).toISOString()
const step = (over: Partial<Step> & { id: string }): Step => ({ kind: "read", title: "Read company.yaml", status: "done", startedAt: at(0), endedAt: at(1), ...over })
const html = (props: React.ComponentProps<typeof StepList>) => renderToStaticMarkup(<StepList {...props} />)

describe("StepList", () => {
  it('collapses, once not live, to "<n> steps · <duration>"', () => {
    const steps = [step({ id: "1" }), step({ id: "2" }), step({ id: "3" }), step({ id: "4", endedAt: at(38) })]
    expect(stepsSummary(steps, at(0), at(38))).toBe("4 steps · 38s")
    expect(stepsSummary([step({ id: "1", endedAt: at(2) })])).toBe("1 step · 2s")
    expect(stepsSummary([step({ id: "1", startedAt: at(0), endedAt: at(125) })])).toBe("1 step · 2m 05s")
    const out = html({ steps, live: false, startedAt: at(0), endedAt: at(38) })
    expect(out).toContain("<summary>4 steps · 38s</summary>")
    expect(out).not.toMatch(/<details class="chat-steps" open/)
  })

  // 2026-12-11: one line while it works (the step it is on), so the answer doesn't jump as steps arrive.
  it("is one folded line while live: the running step, else Writing", () => {
    const running = html({ steps: [step({ id: "1" }), step({ id: "2", title: "Read notes/plan.md", status: "running", endedAt: undefined })], live: true })
    expect(running).not.toMatch(/<details[^>]* open/)
    expect(running).toMatch(/<span class="chat-steps-now">Read notes\/plan.md<\/span>/)
    expect(html({ steps: [step({ id: "1" })], live: true })).toMatch(/<span class="chat-steps-now">Writing…<\/span>/)
  })

  it("folds back-to-back repeats into one line with a count, keeping the newest", () => {
    const cat = (id: string, status: Step["status"] = "done") => step({ id, kind: "command", title: "Ran cat LEARNINGS.md", status })
    expect(groupSteps([cat("1"), cat("2"), cat("3"), step({ id: "4" }), cat("5")]).map((g) => [g.step.id, g.count])).toEqual([["3", 3], ["4", 1], ["5", 1]])
    expect(groupSteps([cat("1"), cat("2", "denied")]).map((g) => g.count)).toEqual([1, 1])
    expect(html({ steps: [cat("1"), cat("2")], live: false })).toContain('<span class="chat-step-count">×2</span>')
  })

  it("nothing for no steps", () => {
    expect(html({ steps: [], live: false })).toBe("")
  })

  it("an edit or create step's detail renders with DiffView", () => {
    const out = html({ steps: [step({ id: "1", kind: "edit", title: "Edited notes/plan.md", detail: { diff: { before: "old line\n", after: "new line\n" } } })], live: false })
    expect(out).toContain("Edited notes/plan.md")
    expect(out).toMatch(/line-through[^>]*>old line/)
    expect(out).toMatch(/text-success[^>]*>new line/)
  })

  it("a command step's output renders in <pre>", () => {
    const out = html({ steps: [step({ id: "1", kind: "command", title: "Ran git status", detail: { output: "On branch main" } })], live: false })
    expect(out).toContain("<pre>On branch main</pre>")
  })

  it("a 50k-char output renders without hanging: the capped text only", () => {
    const started = Date.now()
    const out = html({ steps: [step({ id: "1", kind: "command", title: "Ran cat", detail: { output: "x".repeat(50_000) } })], live: false })
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(out.match(/x/g)!.length).toBeLessThanOrEqual(STEP_DETAIL_MAX + 10)
    expect(out).toContain("30,000 more characters")
  })

  it("says each step's state in words", () => {
    const out = html({ steps: [step({ id: "1", status: "failed" }), step({ id: "2", status: "denied" })], live: false })
    expect(out).toContain("Didn&#x27;t work")
    expect(out).toContain("Not allowed")
  })
})
