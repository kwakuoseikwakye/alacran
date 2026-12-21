import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { agyWindows, codexWindows, readAgentUsage, readAllAgentUsage } from "./agent-usage"
import { percentLeft } from "./ai-limits"

const AT = new Date("2026-12-18T07:00:00Z")

// Shaped like a real Codex 2026-12 session log's token count line (free plan: one 30-day window).
const codexLine = (rateLimits: unknown) =>
  JSON.stringify({ timestamp: AT.toISOString(), type: "event_msg", payload: { type: "token_count", info: {}, rate_limits: rateLimits } })

// Shaped like a real `agy usage --json` (Antigravity CLI, 2026-12-18).
const AGY = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen",
          buckets: [
            { id: "gemini-weekly", window: "weekly", remaining_fraction: 0.7, reset_time: "2026-12-20T18:37:18Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.9, reset_time: "2026-12-18T12:07:04Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5, Claude Sonnet 5.5",
          buckets: [
            { id: "3p-weekly", window: "weekly", remaining_fraction: 1 },
            { id: "3p-5h", window: "5h", remaining_fraction: 0.5 },
          ],
        },
      ],
    },
  },
})

afterEach(() => vi.restoreAllMocks())

describe("codexWindows", () => {
  it("reads the last rate_limits: plus-plan 5-hour and weekly windows", () => {
    const text = [
      codexLine({ primary: { used_percent: 90, window_minutes: 300, resets_at: 1797600000 } }),
      codexLine({ primary: { used_percent: 12, window_minutes: 300, resets_at: 1797600000 }, secondary: { used_percent: 40, window_minutes: 10080, resets_at: 1798000000 } }),
    ].join("\n")
    expect(codexWindows(text, AT)).toEqual([
      { type: "five_hour", at: AT.toISOString(), utilization: 0.12, resetsAt: new Date(1797600000 * 1000).toISOString() },
      { type: "seven_day", at: AT.toISOString(), utilization: 0.4, resetsAt: new Date(1798000000 * 1000).toISOString() },
    ])
  })

  it("reads the free plan's 30-day window and drops windows it doesn't know", () => {
    const text = codexLine({ primary: { used_percent: 1, window_minutes: 43200, resets_at: 1799805017 }, secondary: { used_percent: 5, window_minutes: 60 } })
    expect(codexWindows(text, AT).map((w) => [w.type, w.utilization])).toEqual([["thirty_day", 0.01]])
  })

  it("skips a torn last line and lines with no reading", () => {
    const text = [codexLine({ primary: { used_percent: 30, window_minutes: 300 } }), codexLine(null), '{"type":"event_msg","payload":{"rate_limits":{"pri'].join("\n")
    expect(codexWindows(text, AT).map((w) => w.utilization)).toEqual([0.3])
  })
})

describe("agyWindows", () => {
  it("picks the group that lists the chat's model", () => {
    expect(agyWindows(AGY, "Gemini 4 Neon (Low)", AT).map((w) => [w.type, w.utilization])).toEqual([
      ["seven_day", expect.closeTo(0.3)],
      ["five_hour", expect.closeTo(0.1)],
    ])
    expect(agyWindows(AGY, "Claude Opus 5.5", AT).map((w) => [w.type, w.utilization])).toEqual([
      ["seven_day", 0],
      ["five_hour", 0.5],
    ])
  })

  it("falls back to the first group, and to nothing on output it can't read", () => {
    expect(agyWindows(AGY, undefined, AT)).toHaveLength(2)
    expect(agyWindows("not json", "Gemini 4 Neon", AT)).toEqual([])
  })

  it("counts a fresh window with no reset time in % left", () => {
    expect(percentLeft(agyWindows(AGY, "Claude Opus 5.5", AT), AT, true)).toBe(50)
  })
})

describe("readAgentUsage", () => {
  it("reads Codex's newest session log, by its year, month and day folders", async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), "alacran-codex-"))
    try {
      const old = path.join(home, "sessions/2026/11/30")
      const newest = path.join(home, "sessions/2026/12/14")
      await mkdir(old, { recursive: true })
      await mkdir(newest, { recursive: true })
      await writeFile(path.join(old, "rollout-2026-11-30T10-00-00-a.jsonl"), codexLine({ primary: { used_percent: 80, window_minutes: 300 } }))
      await writeFile(path.join(newest, "rollout-2026-12-14T09-00-00-a.jsonl"), codexLine({ primary: { used_percent: 70, window_minutes: 300 } }))
      await writeFile(path.join(newest, "rollout-2026-12-14T11-00-00-b.jsonl"), codexLine({ primary: { used_percent: 20, window_minutes: 300 } }) + "\n")
      expect((await readAgentUsage("codex", undefined, { codexHome: home })).map((w) => w.utilization)).toEqual([0.2])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it("asks Antigravity's own usage command, and answers nothing when it fails", async () => {
    const exec = vi.fn(async () => ({ stdout: AGY, stderr: "" }))
    expect(await readAgentUsage("google-antigravity", "Gemini 4 Neon", { exec, now: () => AT })).toHaveLength(2)
    expect(exec).toHaveBeenCalledWith("agy", ["usage", "--json"])
    const failing = vi.fn(async () => {
      throw new Error("not signed in")
    })
    expect(await readAgentUsage("google-antigravity", undefined, { exec: failing })).toEqual([])
  })

  it("answers nothing for an agent with no usage source, or one it doesn't know", async () => {
    const exec = vi.fn()
    expect(await readAgentUsage("kiro", undefined, { exec })).toEqual([])
    expect(await readAgentUsage("../etc", undefined, { exec })).toEqual([])
    expect(exec).not.toHaveBeenCalled()
  })
})

describe("readAllAgentUsage", () => {
  const window = { type: "five_hour" as const, at: "2026-12-21T12:00:00.000Z", utilization: 0.1 }

  it("reads only the chat agents that are ready here, and leaves out one with no reading", async () => {
    const asked: string[] = []
    const read = async (id: string) => {
      asked.push(id)
      return id === "codex" ? [] : [window]
    }
    const out = await readAllAgentUsage({ "claude-code": "ready", codex: "ready", "google-antigravity": "not-installed", kiro: "ready" }, read)
    expect(asked.sort()).toEqual(["claude-code", "codex"])
    expect(out).toEqual([{ agentId: "claude-code", label: "Claude Code", windows: [window], live: false }])
  })

  it("marks Antigravity's reading live, and a reader that fails is no reading", async () => {
    const out = await readAllAgentUsage({ "google-antigravity": "ready", "claude-code": "ready" }, async (id) => {
      if (id === "claude-code") throw new Error("boom")
      return [window]
    })
    expect(out).toEqual([{ agentId: "google-antigravity", label: expect.any(String), windows: [window], live: true }])
  })
})
