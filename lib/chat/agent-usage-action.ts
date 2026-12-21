"use server"

import { getAiReadiness } from "@/lib/ai-readiness"
import { readAgentUsage, readAllAgentUsage, type AgentUsage } from "./agent-usage"
import type { LimitWindow } from "./ai-limits"

/**
 * The chat agent's usage, for the picker in the chat's header. Loaded by the picker on mount and when it opens, never
 * on a page render: Antigravity's reading is a CLI call. Both parameters are matched against known values only;
 * anything else answers with no reading.
 */
export async function getAgentUsage(agentId: string, modelLabel?: string): Promise<LimitWindow[]> {
  if (typeof agentId !== "string") return []
  return readAgentUsage(agentId, typeof modelLabel === "string" ? modelLabel.slice(0, 200) : undefined)
}

/** Every ready chat agent's usage, for the line under the message box. Loaded by the chat, never on a page render. */
export async function getAllAgentUsage(): Promise<AgentUsage[]> {
  try {
    return await readAllAgentUsage(await getAiReadiness())
  } catch {
    return []
  }
}
