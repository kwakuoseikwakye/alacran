import { readdir } from "node:fs/promises"
import path from "node:path"
import { liveStates } from "@/lib/chat-engine/sessions"
import { ASSISTANT_DIR, chatsRoot, type ConversationDeps } from "./conversation"
import type { ChatSignal, ChatSignals } from "./thread"

const ASKING = ".asking"

/**
 * Every company's chats that are working or asking something, for the marks beside their names: what the running
 * sessions say, over the markers left by answers nobody has replied to. A chat in neither is not listed. One readdir
 * per company and no file opened, because the page asks every few seconds. Never throws.
 */
export async function chatStates(deps: ConversationDeps = {}, live: Map<string, ChatSignal> = liveStates()): Promise<ChatSignals> {
  const out: ChatSignals = {}
  const set = (companyId: string, chatId: string, state: ChatSignal) => void ((out[companyId] ??= {})[chatId] = state)
  const root = chatsRoot(deps)
  const companies = await readdir(root, { withFileTypes: true }).catch(() => [])
  await Promise.all(
    companies.filter((c) => c.isDirectory()).map(async (c) => {
      const names = new Set(await readdir(path.join(root, c.name, ASSISTANT_DIR)).catch(() => []))
      for (const name of names) {
        const chatId = name.slice(0, -ASKING.length)
        if (name.endsWith(ASKING) && names.has(`${chatId}.jsonl`) && !names.has(`${chatId}.archived`)) set(c.name, chatId, "asking")
      }
    })
  )
  for (const [key, state] of live) {
    const [companyId, chatId] = key.split("/")
    set(companyId, chatId, state)
  }
  return out
}
