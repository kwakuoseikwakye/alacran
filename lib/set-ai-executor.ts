"use server"

import { revalidatePath } from "next/cache"
import { setAiExecutorImpl } from "./ai-executor-registry"
import { setChatModelImpl } from "./chat/chat-ai-store"

type Result = { ok: true } | { ok: false; message: string }

// On success the company's pages are revalidated, so the fresh page (the chat's chip included) arrives with the
// action's own response: a router.refresh() issued right after an action was measured to be dropped now and then.
// A surprise reaches the client as a sentence, never a redacted digest (v91).
async function run(agentId: string, fn: () => Promise<Result>): Promise<Result> {
  try {
    const res = await fn()
    if (res.ok) revalidatePath(`/c/${agentId}`, "layout")
    return res
  } catch {
    return { ok: false, message: "Couldn't save that, so nothing changed. Try again." }
  }
}

export async function setAiExecutor(agentId: string, executorId: string): Promise<Result> {
  return run(agentId, () => setAiExecutorImpl(agentId, executorId))
}

/** The model the company's chat runs on; `null` is the AI's own default. */
export async function setChatModel(agentId: string, model: string | null): Promise<Result> {
  return run(agentId, () => setChatModelImpl(agentId, model))
}
