import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import { cannotNote } from "@/lib/executor-capabilities"
import { READINESS_TEXT, readinessOf } from "@/lib/executor-readiness"

export const NO_CHAT_REASON = "This AI can't answer in chat in Alacrán yet."

export type AgentChoices = {
  /** Pickable: ready on this computer AND able to chat. */
  eligible: Array<{ id: AiExecutorId; label: string }>
  /** Listed under "Add another agent", with why each can't be picked yet; `link` only when installing would help. */
  others: Array<{ id: AiExecutorId; label: string; reason: string; link?: string }>
  /** "default" = the company default; null = the stored choice isn't pickable right now. */
  selected: AiExecutorId | "default" | null
  /** The company default's own label, and why it can't answer (null when it can). */
  defaultLabel: string
  defaultNote: string | null
  /** One line when the bot won't run on what it says it runs on. */
  note: string | null
}

const isExecutor = (id: string): id is AiExecutorId => Object.hasOwn(AI_EXECUTORS, id)

/** Why an agent can't answer a chat right now, or null when it can. */
function problem(id: AiExecutorId, statuses: ToolStatus[]): string | null {
  if (cannotNote(AI_EXECUTORS[id], "chat")) return "can't answer in chat"
  const s = statuses.find((x) => x.id === id)
  if (!s || s.connected) return null // unknown counts as ready: a wrong warning is worse than an answer that reports its own failure
  return s.needsSignIn ? "isn't signed in yet" : "isn't installed yet"
}

/**
 * The bot's AI tab. Eligibility is `canChat` (chat mode + admitted) plus readiness, never a list of names.
 * The notes mirror `botExecutor` (lib/chat/answer.ts): a retired or chat-less agent falls back to the
 * company default; a chat agent that isn't ready is still used, so its answers fail until it is.
 * The default is checked the same way, since it can be unable to chat too.
 */
export function botAgentChoices(input: {
  statuses: ToolStatus[]
  agent: AiExecutorId | null
  retiredAgent?: string
  defaultId: AiExecutorId
}): AgentChoices {
  const eligible: AgentChoices["eligible"] = []
  const others: AgentChoices["others"] = []
  for (const s of input.statuses) {
    if (!isExecutor(s.id)) continue
    const readiness = readinessOf(s)
    if (cannotNote(AI_EXECUTORS[s.id], "chat")) others.push({ id: s.id, label: s.label, reason: NO_CHAT_REASON })
    else if (readiness === "ready") eligible.push({ id: s.id, label: s.label })
    else others.push({ id: s.id, label: s.label, reason: READINESS_TEXT[readiness], ...(readiness === "not-installed" && s.guidance.link ? { link: s.guidance.link } : {}) })
  }

  const defaultLabel = AI_EXECUTORS[input.defaultId].label
  const defaultProblem = problem(input.defaultId, input.statuses)
  const defaultNote = defaultProblem ? `${defaultLabel} ${defaultProblem}, so pick an agent below.` : null
  const base = { eligible, others, defaultLabel, defaultNote }
  // What happens instead: the default runs, or the default can't either and the person must pick.
  const fallback = (why: string, until = "") =>
    defaultProblem
      ? `${why}, and the company default (${defaultLabel}) ${defaultProblem} — pick an agent below.`
      : `${why}, so this bot uses the company default (${defaultLabel})${until}.`

  if (!input.agent) {
    return input.retiredAgent
      ? { ...base, selected: null, note: fallback(`The AI this bot used (${input.retiredAgent}) is no longer offered`) }
      : { ...base, selected: "default", note: null }
  }
  if (eligible.some((e) => e.id === input.agent)) return { ...base, selected: input.agent, note: null }

  const name = AI_EXECUTORS[input.agent].label
  const status = input.statuses.find((s) => s.id === input.agent)
  const note = cannotNote(AI_EXECUTORS[input.agent], "chat")
    ? fallback(`${name} can't answer in chat in Alacrán yet`, " until it can")
    : status?.needsSignIn
      ? `${name} isn't signed in, so this bot can't answer. Sign in to ${name} or pick another.`
      : `${name} isn't installed on this computer, so this bot can't answer. Install ${name} or pick another.`
  return { ...base, selected: null, note }
}
