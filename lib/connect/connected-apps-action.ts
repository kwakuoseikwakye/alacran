"use server"

import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { connectedApps, NO_APPS, type ChatApps } from "./connected-apps"

/** The connected apps, for the line under the message box. Loaded by the chat, never on a page render: each is a CLI call. */
export async function getChatApps(companyId: string): Promise<ChatApps> {
  try {
    const agent = (await getEffectiveAgents()).find((a) => a.id === companyId)
    return agent ? await connectedApps(agent.rootPath) : NO_APPS
  } catch {
    return NO_APPS
  }
}
