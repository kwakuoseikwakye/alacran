import { describe, expect, it } from "vitest"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import { botAgentChoices } from "./agent-choice"

const status = (id: ToolStatus["id"], label: string, connected: boolean, over: Partial<ToolStatus> = {}): ToolStatus => ({
  id, label, connected, detail: "", guidance: { steps: [] }, ...over,
})
const STATUSES: ToolStatus[] = [
  status("claude-code", "Claude Code", true),
  status("kiro", "Kiro", false, { guidance: { steps: [], link: "https://kiro.dev" } }),
  status("kimi", "Kimi Code", true),
  status("google-antigravity", "Google Antigravity", false),
  status("codex", "Codex CLI", false, { needsSignIn: true }),
]

describe("botAgentChoices", () => {
  it("offers only agents that are ready AND can chat; the rest are listed with why", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: null, defaultLabel: "Claude Code" })
    expect(c.eligible.map((e) => e.id)).toEqual(["claude-code"])
    // Kimi is connected but has no chat mode: never pickable.
    expect(c.others.map((o) => o.id)).toEqual(["kiro", "kimi", "google-antigravity", "codex"])
    expect(c.others.find((o) => o.id === "kimi")?.reason).toMatch(/can't answer in chat/)
    expect(c.others.find((o) => o.id === "codex")?.reason).toBe("Needs sign-in")
    expect(c.others.find((o) => o.id === "kiro")).toMatchObject({ reason: "Not installed", link: "https://kiro.dev" })
    expect(c.selected).toBe("default")
    expect(c.note).toBeNull()
  })

  it("a ready stored agent is the selection, with no note", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: "claude-code", defaultLabel: "Kiro" })
    expect(c.selected).toBe("claude-code")
    expect(c.note).toBeNull()
  })

  it("a retired agent falls back to the company default and says so (Review Focus 4)", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: null, retiredAgent: "aider", defaultLabel: "Claude Code" })
    expect(c.selected).toBeNull()
    expect(c.note).toBe("aider is no longer offered, so this bot will use Claude Code. Pick one below to change that.")
  })

  it("an agent with no chat mode falls back to the default and says so", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: "kimi", defaultLabel: "Claude Code" })
    expect(c.selected).toBeNull()
    expect(c.note).toMatch(/^Kimi Code can't answer in chat.* This bot will use Claude Code until Kimi Code is ready\.$/)
  })

  it("a chat agent that isn't installed or signed in says plainly that answers fail", () => {
    expect(botAgentChoices({ statuses: STATUSES, agent: "kiro", defaultLabel: "Claude Code" }).note).toBe(
      "Kiro isn't installed on this Mac, so this bot can't answer. Install Kiro or pick another."
    )
    expect(botAgentChoices({ statuses: STATUSES, agent: "codex", defaultLabel: "Claude Code" }).note).toBe(
      "Codex CLI isn't signed in, so this bot can't answer. Sign in to Codex CLI or pick another."
    )
  })
})
