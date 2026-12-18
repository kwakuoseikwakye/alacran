import { describe, it, expect } from "vitest"
import { AI_EXECUTORS, listAiExecutors, type AiExecutorBuildArgsInput } from "./ai-executors"

const INPUT: AiExecutorBuildArgsInput = { prompt: "P", editScopePattern: "notes/**", bashPatterns: [] }

// AC9: two required, nullable answers per executor.
describe("chat models and usage source are answered by every executor", () => {
  it("every executor carries both fields, as its own key", () => {
    for (const e of listAiExecutors()) {
      expect(Object.hasOwn(e, "chatModels"), e.id).toBe(true)
      expect(Object.hasOwn(e, "chatUsageSource"), e.id).toBe(true)
    }
  })

  it("Claude Code lists the measured aliases; every chat agent reads its own usage, the rest none", () => {
    expect(AI_EXECUTORS["claude-code"].chatModels?.map((m) => m.id)).toEqual(["fable", "opus", "sonnet"])
    expect(AI_EXECUTORS["claude-code"].chatUsageSource).toBe("claude-rate-limit-event")
    // Owner, 2026-12-18: the same usage in the chat's header for Codex and Antigravity as for Claude Code.
    expect(AI_EXECUTORS.codex.chatUsageSource).toBe("codex-session-log")
    expect(AI_EXECUTORS["google-antigravity"].chatUsageSource).toBe("agy-usage")
    for (const id of ["kiro", "kimi", "codex", "google-antigravity"] as const) expect(AI_EXECUTORS[id].chatModels, id).toBeNull()
    for (const id of ["kiro", "kimi"] as const) expect(AI_EXECUTORS[id].chatUsageSource, id).toBeNull()
    expect(listAiExecutors().flatMap((e) => e.chatModels ?? []).map((m) => m.id)).not.toContain("default")
  })
})

// AC7, AC8: the chat's model reaches argv through the engine (claude-driver.test.ts); nothing else changed.
describe("the chat's model choice reaches argv only where it should", () => {
  it("buildArgs, streamingRunArgs and routineModelArgs are unchanged", () => {
    const c = AI_EXECUTORS["claude-code"]
    expect(c.buildArgs(INPUT)).not.toContain("--model")
    expect(c.streamingRunArgs!(INPUT)).not.toContain("--model")
    expect(c.routineModelArgs).toEqual(["--model", "haiku"])
  })
})
