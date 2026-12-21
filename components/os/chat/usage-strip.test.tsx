import { describe, it, expect } from "vitest"
import type { AgentUsage } from "@/lib/chat/agent-usage"
import { usageLines } from "./usage-strip"

const NOW = new Date("2026-12-21T12:00:00Z")
const LATER = "2026-12-21T15:00:00.000Z"
const EARLIER = "2026-12-21T09:00:00.000Z"
const agent = (over: Partial<AgentUsage>): AgentUsage => ({ agentId: "claude-code", label: "Claude Code", windows: [], live: false, ...over })

describe("usageLines", () => {
  it("is what is left of each window, per agent", () => {
    const lines = usageLines(
      [
        agent({ windows: [{ type: "five_hour", at: EARLIER, utilization: 0.26, resetsAt: LATER }, { type: "seven_day", at: EARLIER, utilization: 0.45, resetsAt: LATER }] }),
        agent({ agentId: "codex", label: "Codex CLI", windows: [{ type: "five_hour", at: EARLIER, utilization: 0, resetsAt: LATER }] }),
      ],
      NOW
    )
    expect(lines).toEqual([
      { agentId: "claude-code", label: "Claude Code", parts: [{ label: "5h", left: 74, resetsAt: LATER }, { label: "Week", left: 55, resetsAt: LATER }] },
      { agentId: "codex", label: "Codex CLI", parts: [{ label: "5h", left: 100, resetsAt: LATER }] },
    ])
  })

  it("never shows a figure it doesn't know: no utilization, a reset already past, or no reset on a stored reading", () => {
    const lines = usageLines(
      [
        agent({ windows: [{ type: "five_hour", at: EARLIER, status: "allowed", resetsAt: LATER }] }),
        agent({ agentId: "codex", windows: [{ type: "five_hour", at: EARLIER, utilization: 0.5, resetsAt: EARLIER }] }),
        agent({ agentId: "x", windows: [{ type: "seven_day", at: EARLIER, utilization: 0.5 }] }),
      ],
      NOW
    )
    expect(lines).toEqual([])
  })

  it("a live reading (asked for just now) counts a window that hasn't started its clock", () => {
    const lines = usageLines([agent({ agentId: "google-antigravity", label: "Google Antigravity", live: true, windows: [{ type: "seven_day", at: EARLIER, utilization: 0.29 }] })], NOW)
    expect(lines).toEqual([{ agentId: "google-antigravity", label: "Google Antigravity", parts: [{ label: "Week", left: 71 }] }])
  })
})
