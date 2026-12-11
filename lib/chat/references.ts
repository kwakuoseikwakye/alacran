import { isGateApproval } from "@/lib/chat-engine/gate"
import { cardsOf, type AssistantTurn, type ChatTurn } from "./thread"

/** HH:MM, 24-hour, in the server's local time; "" when `at` isn't a date. */
export function answerTime(at: string): string {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return ""
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
}

const quoteOf = (text: string) => text.replace(/[\r\n]+/g, " ").replaceAll('"', "").trim().slice(0, 60).trim()

/**
 * What the person did to an earlier answer, told BY REFERENCE only: which part, which answer, what they had said.
 * Never a word of the answer itself: it can hold text from outside, and a quote would carry it past the fence.
 * An unknown, replaced or out-of-range card says nothing.
 */
export function referenceLines(input: {
  reactions: Array<{ cardId: string; emoji: string }>
  replyTo?: string
  turns: ChatTurn[]
  inContext: (answerId: string) => boolean
}): string[] {
  const latest = new Map<string, AssistantTurn>()
  for (const t of input.turns) if (t.role === "assistant") latest.set(t.replyTo, t)
  const current = new Map([...latest.values()].map((a) => [a.id, a]))
  const users = new Map(input.turns.flatMap((t) => (t.role === "user" ? [[t.id, t] as const] : [])))
  const describe = (cardId: string): { where: string; tail: string } | null => {
    const [answerId, index] = cardId.split("#")
    const answer = current.get(answerId)
    const cards = answer ? cardsOf(answer).length : 0
    if (!answer || !(Number(index) < cards)) return null
    const asked = users.get(answer.replyTo)
    const typed = asked && !asked.routine && !asked.request && !isGateApproval(asked.text)
    const time = answerTime(answer.at)
    const where = `${cards > 1 ? `part ${Number(index) + 1} of ` : ""}your answer${time ? ` at ${time}` : ""}${typed ? ` to "${quoteOf(asked.text)}"` : ""}`
    return { where, tail: input.inContext(answer.id) ? "." : " that is no longer in your context." }
  }
  const lines: string[] = []
  for (const r of input.reactions) {
    const d = describe(r.cardId)
    if (d) lines.push(`(The person reacted ${r.emoji} to ${d.where}${d.tail})`)
  }
  const reply = input.replyTo ? describe(input.replyTo) : null
  if (reply) lines.push(`(The person is replying to ${reply.where}${reply.tail})`)
  return lines
}
