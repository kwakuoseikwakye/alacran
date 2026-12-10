import { afterEach, describe, expect, it } from "vitest"
import { ADMITTED_CHAT_AGENTS, AI_EXECUTORS, canChat, chatPickerExecutors, type AiExecutorId } from "@/lib/ai-executors"

const admitted = ADMITTED_CHAT_AGENTS as Set<AiExecutorId>
afterEach(() => admitted.add("kiro"))
const ids = (list: Array<{ id: string }>) => list.map((e) => e.id).sort()

describe("ADMITTED_CHAT_AGENTS (Ruling 9)", () => {
  it("starts as exactly the agents that have a chat mode", () => {
    const withChat = (Object.keys(AI_EXECUTORS) as AiExecutorId[]).filter((id) => AI_EXECUTORS[id].chatArgs !== null)
    expect([...ADMITTED_CHAT_AGENTS].sort()).toEqual(withChat.sort())
  })
})

// AC7: the company's AI is the assistant's, so its picker offers only agents that pass canChat.
describe("chatPickerExecutors", () => {
  it("offers claude-code, kiro and codex, and not Kimi or Google Antigravity", () => {
    const offered = ids(chatPickerExecutors("claude-code"))
    expect(offered).toEqual(ids(Object.values(AI_EXECUTORS).filter(canChat)))
    expect(offered).toEqual(["claude-code", "codex", "kiro"])
    expect(offered).not.toContain("kimi")
    expect(offered).not.toContain("google-antigravity")
  })

  it("keeps the AI a company already uses visible, even one that can't chat", () => {
    expect(ids(chatPickerExecutors("kimi"))).toEqual(["claude-code", "codex", "kimi", "kiro"])
  })

  it("an agent taken out of the admitted set leaves the picker", () => {
    admitted.delete("kiro")
    expect(canChat(AI_EXECUTORS.kiro)).toBe(false)
    expect(ids(chatPickerExecutors("claude-code"))).toEqual(["claude-code", "codex"])
  })
})
