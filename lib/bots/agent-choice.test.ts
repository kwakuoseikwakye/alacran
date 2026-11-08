import { describe, expect, it } from "vitest"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import { NO_CHAT_REASON, botAgentChoices } from "./agent-choice"

const status = (id: ToolStatus["id"], label: string, connected: boolean, over: Partial<ToolStatus> = {}): ToolStatus => ({
  id, label, connected, detail: "", guidance: { steps: [] }, ...over,
})
const STATUSES: ToolStatus[] = [
  status("claude-code", "Claude Code", true),
  status("kiro", "Kiro", false, { guidance: { steps: [], link: "https://kiro.dev" } }),
  status("kimi", "Kimi Code", true, { guidance: { steps: [], link: "https://kimi.example" } }),
  status("google-antigravity", "Google Antigravity", false, { guidance: { steps: [], link: "https://agy.example" } }),
  status("codex", "Codex CLI", false, { needsSignIn: true, guidance: { steps: [], link: "https://codex.example" } }),
]

describe("botAgentChoices", () => {
  it("offers only agents that are ready AND can chat; the rest are listed with why", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: null, defaultId: "claude-code" })
    expect(c.eligible.map((e) => e.id)).toEqual(["claude-code"])
    // Kimi is connected but has no chat mode: never pickable.
    expect(c.others.map((o) => o.id)).toEqual(["kiro", "kimi", "google-antigravity", "codex"])
    expect(c.selected).toBe("default")
    expect(c.note).toBeNull()
    expect(c.defaultNote).toBeNull()
    expect(c.defaultLabel).toBe("Claude Code")
  })

  it("an install link only where installing would help (review fix 3)", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: null, defaultId: "claude-code" })
    const by = (id: string) => c.others.find((o) => o.id === id)
    expect(by("kiro")).toEqual({ id: "kiro", label: "Kiro", reason: "Not installed", link: "https://kiro.dev" })
    // Installed or not, an agent with no chat mode isn't fixed by installing it.
    expect(by("kimi")).toEqual({ id: "kimi", label: "Kimi Code", reason: NO_CHAT_REASON })
    expect(by("google-antigravity")).toEqual({ id: "google-antigravity", label: "Google Antigravity", reason: NO_CHAT_REASON })
    expect(NO_CHAT_REASON).toBe("This AI can't answer in chat in Alacrán yet.")
    expect(by("codex")).toEqual({ id: "codex", label: "Codex CLI", reason: "Needs sign-in" })
  })

  it("a ready stored agent is the selection, with no note", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: "claude-code", defaultId: "kiro" })
    expect(c.selected).toBe("claude-code")
    expect(c.note).toBeNull()
  })

  it("a retired agent falls back to the company default and says so (Review Focus 4)", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: null, retiredAgent: "aider", defaultId: "claude-code" })
    expect(c.selected).toBeNull()
    expect(c.note).toBe("The AI this bot used (aider) is no longer offered, so this bot uses the company default (Claude Code).")
  })

  it("an agent with no chat mode falls back to the default and says which runs", () => {
    const c = botAgentChoices({ statuses: STATUSES, agent: "kimi", defaultId: "claude-code" })
    expect(c.selected).toBeNull()
    expect(c.note).toBe("Kimi Code can't answer in chat in Alacrán yet, so this bot uses the company default (Claude Code) until it can.")
  })

  it("a chat agent that isn't installed or signed in says plainly that answers fail", () => {
    expect(botAgentChoices({ statuses: STATUSES, agent: "kiro", defaultId: "claude-code" }).note).toBe(
      "Kiro isn't installed on this computer, so this bot can't answer. Install Kiro or pick another."
    )
    expect(botAgentChoices({ statuses: STATUSES, agent: "codex", defaultId: "claude-code" }).note).toBe(
      "Codex CLI isn't signed in, so this bot can't answer. Sign in to Codex CLI or pick another."
    )
  })

  describe("a company default that can't chat either (review fix 1)", () => {
    it("Kimi as the default: the default option says so, and no note promises it", () => {
      const c = botAgentChoices({ statuses: STATUSES, agent: null, defaultId: "kimi" })
      expect(c.selected).toBe("default")
      expect(c.defaultNote).toBe("Kimi Code can't answer in chat, so pick an agent below.")
      const retired = botAgentChoices({ statuses: STATUSES, agent: null, retiredAgent: "aider", defaultId: "kimi" })
      expect(retired.note).toBe(
        "The AI this bot used (aider) is no longer offered, and the company default (Kimi Code) can't answer in chat — pick an agent below."
      )
    })

    it("a default that isn't installed or signed in", () => {
      expect(botAgentChoices({ statuses: STATUSES, agent: null, defaultId: "kiro" }).defaultNote).toBe("Kiro isn't installed yet, so pick an agent below.")
      expect(botAgentChoices({ statuses: STATUSES, agent: null, defaultId: "codex" }).defaultNote).toBe("Codex CLI isn't signed in yet, so pick an agent below.")
      expect(botAgentChoices({ statuses: STATUSES, agent: "kimi", defaultId: "kiro" }).note).toBe(
        "Kimi Code can't answer in chat in Alacrán yet, and the company default (Kiro) isn't installed yet — pick an agent below."
      )
    })
  })
})
