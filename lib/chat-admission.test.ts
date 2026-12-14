import { afterEach, describe, expect, it } from "vitest"
import { ADMITTED_CHAT_AGENTS, AI_EXECUTORS, canChat, chatPickerExecutors, type AiExecutorId } from "@/lib/ai-executors"
import { cannotNote } from "@/lib/executor-capabilities"

const admitted = ADMITTED_CHAT_AGENTS as Set<AiExecutorId>
afterEach(() => {
  admitted.clear()
  admitted.add("claude-code")
})
const ids = (list: Array<{ id: string }>) => list.map((e) => e.id).sort()

describe("ADMITTED_CHAT_AGENTS (decided 2026-12-03)", () => {
  // Owner, 2026-12-14: Codex and Antigravity join, each with an ACP driver and a recorded real run (acp-driver.ts).
  it("Claude Code, Codex and Antigravity can chat; Kiro and Kimi can't yet", () => {
    expect([...ADMITTED_CHAT_AGENTS]).toEqual(["claude-code", "codex", "google-antigravity"])
    expect(ids(Object.values(AI_EXECUTORS).filter(canChat))).toEqual(["claude-code", "codex", "google-antigravity"])
    for (const id of ["kiro", "kimi"] as const) {
      expect(canChat(AI_EXECUTORS[id]), id).toBe(false)
      expect(cannotNote(AI_EXECUTORS[id], "chat"), id).toBe(`${AI_EXECUTORS[id].label} can't answer in chat yet.`)
    }
  })

  it("canChat is membership and nothing else: admitting an agent is the one-line change", () => {
    admitted.add("kiro")
    expect(canChat(AI_EXECUTORS.kiro)).toBe(true)
  })
})

// The company AI picker asks canChat too, and keeps the AI a company already uses visible.
describe("chatPickerExecutors", () => {
  it("offers Claude Code", () => {
    expect(ids(chatPickerExecutors("claude-code"))).toEqual(["claude-code"])
  })

  it("keeps the AI a company already uses visible, even one that can't chat", () => {
    expect(ids(chatPickerExecutors("kiro"))).toEqual(["claude-code", "kiro"])
  })
})
