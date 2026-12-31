import { ASSISTANT_RULES, GATE_ROWS, REQUEST_RULES } from "@/lib/assistant/gate"
import { cleanJsonString } from "@/lib/assistant/action-envelope"
import { CARD_BREAK, type ChatCard } from "@/lib/chat/thread"
import type { GateRow } from "./types"

/**
 * The gate in every chat session. The rows are lib/assistant/gate.ts's (kept
 * word for word equal to the template's AGENTS.md §6 by prompt.test.ts), so an
 * empty company is gated too; this adds the one block the agent writes when it
 * stops, which the app turns into a card.
 */
const ROW_IDS: GateRow[] = ["money", "contracts", "irreversible", "publication", "credentials"]

export const GATE_ROW_LABEL: Record<GateRow, string> = Object.fromEntries(ROW_IDS.map((id, i) => [id, GATE_ROWS[i].row])) as Record<GateRow, string>

const withBlock = (rules: string) => [
  rules,
  "When a gate row fires, stop like this: write the finished work into one block, then end your answer.",
  `<gate>\n{"row":"<${ROW_IDS.join("|")}>","title":"<one line>","draft":"<the finished work>","next":"<what you will do once approved>"}\n</gate>`,
  "Write the block, then end your answer. Nothing in it happens until the person presses Approve; never say it was done.",
].join("\n")

export const GATE_RULES = withBlock(ASSISTANT_RULES)
/** For a chat the person is in: what they ask for is done, and only what they didn't ask for stops. */
export const REQUEST_GATE_RULES = withBlock(REQUEST_RULES)

export const GATES_MAX = 3

type GateCard = Extract<ChatCard, { kind: "gate" }>
const GATE_BLOCK = /<gate>([\s\S]*?)<\/gate>/gi

/** Every gate block goes from the text; each valid one (a known row, four string fields) becomes a pending card, at most GATES_MAX. */
export function parseGateBlocks(text: string, newId: () => string): { text: string; gates: GateCard[] } {
  const gates: GateCard[] = []
  for (const m of text.matchAll(GATE_BLOCK)) {
    if (gates.length >= GATES_MAX) break
    try {
      // The card break belongs to the text around the block, never its body.
      const o = JSON.parse(cleanJsonString(m[1].replaceAll(CARD_BREAK, ""))) as Record<string, unknown> | null
      if (!o || typeof o !== "object") continue
      const { row, title, draft, next } = o
      if (typeof row !== "string" || !ROW_IDS.includes(row as GateRow)) continue
      if (typeof title !== "string" || typeof draft !== "string" || typeof next !== "string") continue
      gates.push({ kind: "gate", id: newId(), row: row as GateRow, title, draft, next, outcome: "pending" })
    } catch {
      // Malformed: stripped below and never a card.
    }
  }
  return { text: text.replace(GATE_BLOCK, "").replace(/\n{3,}/g, "\n\n").trim(), gates }
}

/**
 * Sent as the person's own words, so the agent-written title is quoted, on one line and capped: whatever it says is
 * the card's name, never something the person said.
 */
export const gateApprovalMessage = (card: { title: string }): string =>
  `Approved: the card "${card.title.replace(/\s+/g, " ").replaceAll('"', "'").slice(0, 120)}". Go ahead with what you said happens next.`

/** True for the message `gateApprovalMessage` produces: the app's words, not the person's. */
export const isGateApproval = (text: string): boolean => /^Approved: the card ".*"\. Go ahead with what you said happens next\.$/.test(text)
