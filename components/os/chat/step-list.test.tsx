import { describe, it, expect } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { durationLabel, groupSteps, nestSteps, StepList, stepsSummary } from "./step-list"
import { STEP_DETAIL_MAX, type Step } from "@/lib/chat-engine/types"

const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 10, 0, s)).toISOString()
const step = (over: Partial<Step> & { id: string }): Step => ({ kind: "read", title: "Read company.yaml", status: "done", startedAt: at(0), endedAt: at(1), ...over })
const html = (props: React.ComponentProps<typeof StepList>) => renderToStaticMarkup(<StepList {...props} />)

describe("StepList", () => {
  it('collapses, once not live, to "Worked for <duration> · <n> steps"', () => {
    const steps = [step({ id: "1" }), step({ id: "2" }), step({ id: "3" }), step({ id: "4", endedAt: at(38) })]
    expect(stepsSummary(steps, at(0), at(38))).toBe("Worked for 38s · 4 steps")
    expect(stepsSummary([step({ id: "1", endedAt: at(2) })])).toBe("Worked for 2s · 1 step")
    expect(stepsSummary([step({ id: "1", startedAt: at(0), endedAt: at(125) })])).toBe("Worked for 2m 05s · 1 step")
    const out = html({ steps, live: false, startedAt: at(0), endedAt: at(38) })
    expect(out).toContain("<summary>Worked for 38s · 4 steps</summary>")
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

  it("an answer with no steps still says how long it worked, once finished", () => {
    expect(html({ steps: [], live: false, startedAt: at(0), endedAt: at(12) })).toBe('<p class="chat-steps chat-worked">Worked for 12s</p>')
    expect(html({ steps: [], live: true, startedAt: at(0), endedAt: at(12) })).toBe("")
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

describe("subagent steps", () => {
  const agent = (over: Partial<Step> = {}) => step({ id: "a", kind: "agent", title: "Ran a subagent: X", ...over })
  const kid = (id: string, over: Partial<Step> = {}) => step({ id, parent: "a", ...over })
  it("nestSteps puts each subagent step under its parent, in order; an orphan stays top-level", () => {
    const n = nestSteps([agent(), kid("1"), step({ id: "o", parent: "gone" }), kid("2")])
    expect(n.map((x) => [x.step.id, x.children.map((c) => c.id)])).toEqual([["a", ["1", "2"]], ["o", []]])
  })
  it("an orphan subagent step is marked as subagent work; a nested or main-agent one is not", () => {
    expect(html({ steps: [step({ id: "o", parent: "gone" })], live: false })).toContain("(subagent)")
    expect(html({ steps: [step({ id: "m" })], live: false })).not.toContain("(subagent)")
    expect(html({ steps: [agent(), kid("1")], live: false })).not.toContain("(subagent)")
  })
  it("a finished subagent step shows the count and folds; a running one is open", () => {
    const done = html({ steps: [agent(), kid("1"), kid("2")], live: false })
    expect(done).toContain("Ran a subagent: X</span> · 2 steps")
    expect(done).not.toMatch(/<details class="chat-step-group" open/)
    expect(html({ steps: [agent({ status: "running" }), kid("1")], live: false })).toMatch(/<details class="chat-step-group" open/)
  })
  it("two back-to-back identical subagent steps keep their own children", () => {
    const out = html({ steps: [agent({ id: "a" }), kid("1"), agent({ id: "b" }), step({ id: "2", parent: "b", title: "Read other.md" })], live: false })
    expect(out.match(/chat-step-group/g)?.length).toBe(2)
    expect(out).toContain("Read company.yaml")
    expect(out).toContain("Read other.md")
  })
  it("stepsSummary counts top-level steps only", () => {
    expect(stepsSummary([agent(), kid("1"), kid("2"), kid("3")])).toMatch(/1 step$/)
  })
})

describe("durationLabel", () => {
  it("counts seconds, then minutes, then hours and minutes", () => {
    expect(durationLabel(38_000)).toBe("38s")
    expect(durationLabel(125_000)).toBe("2m 05s")
    expect(durationLabel(3_905_000)).toBe("1h 05m")
  })
})
