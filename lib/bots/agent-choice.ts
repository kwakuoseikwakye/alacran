import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import { cannotNote } from "@/lib/executor-capabilities"
import { READINESS_TEXT, readinessOf } from "@/lib/executor-readiness"

export type AgentChoices = {
  /** Pickable: ready on this Mac AND able to chat. */
  eligible: Array<{ id: AiExecutorId; label: string }>
  /** Listed under "Add another agent", with why each can't be picked yet. */
  others: Array<{ id: AiExecutorId; label: string; reason: string; link?: string }>
  /** "default" = the company default; null = the stored choice isn't pickable right now. */
  selected: AiExecutorId | "default" | null
  /** One line when the bot won't run on what it says it runs on. */
  note: string | null
}

const isExecutor = (id: string): id is AiExecutorId => Object.hasOwn(AI_EXECUTORS, id)

/**
 * The bot's AI tab. Eligibility is the registry's `chatArgs` plus readiness, never a list of names.
 * The notes mirror `botExecutor` (lib/chat/answer.ts): a retired or chat-less agent falls back to the
 * company default; a chat agent that isn't ready is still used, so its answers fail until it is.
 */
export function botAgentChoices(input: {
  statuses: ToolStatus[]
  agent: AiExecutorId | null
  retiredAgent?: string
  defaultLabel: string
}): AgentChoices {
  const eligible: AgentChoices["eligible"] = []
  const others: AgentChoices["others"] = []
  for (const s of input.statuses) {
    if (!isExecutor(s.id)) continue
    const noChat = cannotNote(AI_EXECUTORS[s.id], "chat")
    if (s.connected && !noChat) eligible.push({ id: s.id, label: s.label })
    else others.push({ id: s.id, label: s.label, reason: noChat ?? READINESS_TEXT[readinessOf(s)], ...(s.guidance.link ? { link: s.guidance.link } : {}) })
  }

  const fallback = input.defaultLabel
  if (!input.agent) {
    return input.retiredAgent
      ? { eligible, others, selected: null, note: `${input.retiredAgent} is no longer offered, so this bot will use ${fallback}. Pick one below to change that.` }
      : { eligible, others, selected: "default", note: null }
  }
  if (eligible.some((e) => e.id === input.agent)) return { eligible, others, selected: input.agent, note: null }

  const exec = AI_EXECUTORS[input.agent]
  const name = exec.label
  const noChat = cannotNote(exec, "chat")
  const status = input.statuses.find((s) => s.id === input.agent)
  const note = noChat
    ? `${noChat} This bot will use ${fallback} until ${name} is ready.`
    : status?.needsSignIn
      ? `${name} isn't signed in, so this bot can't answer. Sign in to ${name} or pick another.`
      : `${name} isn't installed on this Mac, so this bot can't answer. Install ${name} or pick another.`
  return { eligible, others, selected: null, note }
}
