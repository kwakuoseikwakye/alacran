"use server"

import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { companyFiles, slashItems, type ChatSuggestions } from "./mentions"

/** What the chat box offers after `@` and `/` for this company. An unknown company gets nothing. */
export async function chatSuggestions(companyId: string): Promise<ChatSuggestions> {
  const agent = (await getEffectiveAgents()).find((a) => a.id === companyId)
  if (!agent) return { files: [], commands: [] }
  const [files, commands] = await Promise.all([companyFiles(agent.rootPath), slashItems(agent.rootPath)])
  return { files, commands }
}
