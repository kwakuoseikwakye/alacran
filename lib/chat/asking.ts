import type { AssistantTurn } from "./thread"

/** Why a chat waits for the person: `question` is over once they have seen it, `approval` only once they decide. */
export type AskingKind = "question" | "approval"

const LIST_LINE = /^\s*(?:[-*+•]|\d+[.)])\s+/
/** A question mark that ends a sentence: not the one inside an address. Latin, full-width (Japanese, Chinese) and Arabic. */
const ASKS = /[?？؟](?=["'”’»)\]*_\s]|$)/

/**
 * Does the answer's last paragraph ask something? "Shall I go ahead? It takes a minute." does, and so does a question
 * followed by its list of choices. Code is left out: a `?` in a query is not a question.
 * ponytail: reads punctuation, so a question written without its mark is missed; ask the AI to say so if that matters.
 */
export function endsInQuestion(text: string): boolean {
  const lines = text.replace(/```[\s\S]*?(?:```|$)/g, "\n").trimEnd().split("\n")
  while (lines.length > 0 && (LIST_LINE.test(lines[lines.length - 1]) || !lines[lines.length - 1].trim())) lines.pop()
  const from = lines.findLastIndex((line) => !line.trim()) + 1
  return ASKS.test(lines.slice(from).join("\n"))
}

/** What a saved answer leaves waiting for the person, or null. */
export function askingOf(answer: AssistantTurn): AskingKind | null {
  if (answer.status !== "finished") return null
  if (answer.cards.some((c) => c.kind === "gate" && c.outcome === "pending")) return "approval"
  return endsInQuestion(answer.text) ? "question" : null
}
