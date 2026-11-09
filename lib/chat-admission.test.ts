import { afterEach, describe, expect, it } from "vitest"
import { ADMITTED_CHAT_AGENTS, AI_EXECUTORS, canChat, type AiExecutorId } from "@/lib/ai-executors"
import { botAgentChoices, NO_CHAT_REASON } from "@/lib/bots/agent-choice"
import { botExecutor } from "@/lib/chat/answer"

const admitted = ADMITTED_CHAT_AGENTS as Set<AiExecutorId>
afterEach(() => admitted.add("kiro"))

describe("ADMITTED_CHAT_AGENTS (Ruling 9)", () => {
  it("starts as exactly the agents that have a chat mode", () => {
    const withChat = (Object.keys(AI_EXECUTORS) as AiExecutorId[]).filter((id) => AI_EXECUTORS[id].chatArgs !== null)
    expect([...ADMITTED_CHAT_AGENTS].sort()).toEqual(withChat.sort())
  })

  it("an agent taken out is not offered for chat, and a bot naming it falls back to the company default", async () => {
    admitted.delete("kiro")
    expect(canChat(AI_EXECUTORS.kiro)).toBe(false)
    const c = botAgentChoices({
      statuses: [{ id: "kiro", label: "Kiro", connected: true, detail: "", guidance: { steps: [] } }],
      agent: null,
      defaultId: "claude-code",
    })
    expect(c.eligible).toEqual([])
    expect(c.others).toEqual([{ id: "kiro", label: "Kiro", reason: NO_CHAT_REASON }])
    const fallback = AI_EXECUTORS["claude-code"]
    expect(await botExecutor("acme", { agent: "kiro" }, async () => fallback)).toBe(fallback)
  })
})
