import { describe, it, expect } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import type { AssistantTurn, ThreadEntry, UserTurn } from "@/lib/chat/thread"
import { agentSwitches, AgentSwitch, firstNewTurn, newestAnswerAt } from "./turn-dividers"

const at = (s: number) => new Date(Date.UTC(2026, 11, 19, 12, 0, s)).toISOString()
const entry = (id: string, answer: Partial<AssistantTurn> | null = {}): ThreadEntry => {
  const user: UserTurn = { v: 1, id, role: "user", text: id, at: at(0) }
  return {
    user,
    answer: answer === null ? null : ({ v: 1, id: `a-${id}`, role: "assistant", replyTo: id, status: "finished", text: "ok", sources: [], cards: [], executorId: "claude-code", at: at(10), ...answer } as AssistantTurn),
    interrupted: false,
  }
}

describe("agentSwitches", () => {
  it("marks the first answer from a different agent, and only that one", () => {
    const thread = [entry("1"), entry("2"), entry("3", { executorId: "codex" }), entry("4", { executorId: "codex" }), entry("5")]
    expect([...agentSwitches(thread)]).toEqual([
      ["3", ["claude-code", "codex"]],
      ["5", ["codex", "claude-code"]],
    ])
  })

  it("skips answers from the company's own records and turns with no answer", () => {
    const thread = [entry("1"), entry("2", { local: true, executorId: "codex" }), entry("3", null), entry("4")]
    expect(agentSwitches(thread).size).toBe(0)
  })

  it("draws both agents' names, and says the switch for a screen reader", () => {
    const out = renderToStaticMarkup(<AgentSwitch from="claude-code" to="codex" />)
    expect(out).toContain('aria-label="Switched from Claude Code to Codex CLI"')
    expect(out).toMatch(/Claude Code.*→.*Codex/)
  })
})

describe("firstNewTurn", () => {
  const thread = [entry("1", { at: at(10) }), entry("2", { at: at(20) }), entry("3", null), entry("4", { at: at(40) })]

  it("is the first turn whose answer finished after the time last seen", () => {
    expect(firstNewTurn(thread, at(15))).toBe("2")
    expect(firstNewTurn(thread, at(30))).toBe("4")
  })

  it("is nothing when nothing is newer, or on a first visit", () => {
    expect(firstNewTurn(thread, at(40))).toBeNull()
    expect(firstNewTurn(thread, null)).toBeNull()
    expect(firstNewTurn(thread, "not a date")).toBeNull()
  })

  it("newestAnswerAt is the last saved answer's time", () => {
    expect(newestAnswerAt(thread)).toBe(at(40))
    expect(newestAnswerAt([entry("1", null)])).toBeNull()
  })
})
