import { buildAppMapBlock } from "@/lib/assistant/app-map"
import { buildWrittenPersonaBlock, type AssistantPersona } from "@/lib/assistant/persona"
import { assistantDisplayName } from "@/lib/assistant/basics"
import { fenceNotice, fenceUntrusted } from "@/lib/company-commands/prefetch/untrusted-fence"
import {
  factFormatSection,
  factsSection,
  HISTORY_MAX_CHARS,
  HISTORY_MAX_PER_TURN,
  HISTORY_MAX_TURNS,
  introLine,
  newestFitting,
  SUMMARY_HEADING,
  SUMMARY_MAX_CHARS,
  skillsSection,
  sourcesSection,
  toolsSection,
} from "@/lib/chat/prompt"
import { chatHadOutsideText } from "@/lib/chat/skill-draft"
import { answerTime } from "@/lib/chat/references"
import { cardsOf, sinceLastSummary, type ChatTurn } from "@/lib/chat/thread"
import { GATE_ROW_LABEL, GATE_RULES } from "./gate"
import type { Seed } from "./types"

/**
 * What a fresh session starts from (spec §6.7): the standing rules as the
 * system prompt, and a first message carrying what other companies share, the
 * conversation so far from the app's own transcript, and the new message. A
 * switch of agent, model or effort, an idle timeout and a restart are all this
 * one mechanism; there is no native resume.
 */
export type SeedInput = {
  companyId: string
  companyName: string
  persona: AssistantPersona | null
  /** What other companies share with this one; "" when none. Fenced, and it taints the session. */
  shared: string
  memory: { facts: Array<{ field: string; value: string }>; factsReason?: string }
  canSave: boolean
  nonce: string
  skills?: Array<{ name: string; description: string; path: string }>
  tools?: { reads: Array<{ label: string; names: string[] }>; grants: Array<{ id: string; label: string }> }
  history: ChatTurn[]
  message: string
}

export const CAN_ACT_LINE =
  "You can read, search, edit files and run commands in this company's folder, as in a Terminal: when asked to make or change something, do it. Changes may need the person's approval first; when one is refused, accept it. " +
  // Codex at Ask (its read-only mode) took the approval step to mean it couldn't write, and drafted a gate block for a
  // one-line file instead of trying it (measured 2026-12-14).
  "If your setup says a change needs approval, still make the attempt: the app shows the person an Allow card and carries on once they answer. A gate block is only for the five kinds of step above, never for an ordinary edit or command. " +
  // "If you have them": Codex has no file tools and does everything, reads included, with commands; told to avoid
  // commands it refused to list or create anything (measured 2026-12-14).
  "If you have your own file-reading tools, look at files with them rather than a command such as cat, ls, head or grep: at Ask every command waits for the person's OK, and a file read doesn't. If commands are all you have, use them."

/** A turn's steps beyond this read as one "and N more" line, so one busy answer can't push the rest of the conversation out. */
const STEPS_PER_TURN = 20

const cap = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

export function buildStandingRules(input: SeedInput): string {
  const them = input.persona?.userName || "the person"
  const name = assistantDisplayName(input.persona)
  const persona = input.persona ? { ...input.persona, assistantName: "" } : null
  return [
    introLine(name, input.companyName),
    GATE_RULES,
    `What ${input.companyName}'s company file says (definitions/ontology/company.yaml, read when this conversation started):\n${factsSection(input.memory)}`,
    skillsSection(input.skills, "this company's folder"),
    toolsSection(input.tools),
    buildWrittenPersonaBlock(persona, { canAct: true }).trim(),
    input.canSave ? factFormatSection(them) : "",
    sourcesSection(input.companyName),
    buildAppMapBlock(`/c/${input.companyId}/chat`, input.companyName).trim(),
    CAN_ACT_LINE,
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** One block per message and per answer, the answer carrying what it did: its steps and how each card ended. */
function transcriptBlocks(turns: ChatTurn[], them: string): Array<{ text: string; answerId?: string }> {
  const latest = new Map<string, Extract<ChatTurn, { role: "assistant" }>>()
  for (const t of turns) if (t.role === "assistant") latest.set(t.replyTo, t)
  const blocks: Array<{ text: string; answerId?: string }> = []
  for (const t of turns) {
    if (t.role !== "user" || t.request === "compact") continue
    blocks.push({ text: `${them}: ${cap(t.text.trim(), HISTORY_MAX_PER_TURN)}` })
    const a = latest.get(t.id)
    if (!a) continue
    const lines: string[] = []
    if (a.status !== "failed" && a.text.trim()) {
      const parts = cardsOf(a)
      const body = parts.length > 1 ? parts.map((p, i) => `[part ${i + 1}] ${p}`).join(" ") : a.text.trim()
      const time = answerTime(a.at)
      lines.push(`You${time ? ` (at ${time})` : ""}: ${cap(body, HISTORY_MAX_PER_TURN)}`)
    }
    const steps = a.steps ?? []
    for (const s of steps.slice(0, STEPS_PER_TURN)) lines.push(`  - ${s.title}`)
    if (steps.length > STEPS_PER_TURN) lines.push(`  - … and ${steps.length - STEPS_PER_TURN} more steps`)
    for (const c of a.cards) {
      if (c.kind === "permission" && c.outcome !== "pending") {
        lines.push(`  - ${them} ${c.outcome === "allowed" ? "allowed" : c.outcome === "denied" ? "denied" : "didn't answer"}: ${c.verb} ${c.target}`)
      } else if (c.kind === "gate") {
        lines.push(`  - Gate, ${GATE_ROW_LABEL[c.row]}: ${c.outcome === "approved" ? "approved" : c.outcome === "not-now" ? "not now" : "not answered yet"}`)
      }
    }
    if (lines.length > 0) blocks.push({ text: lines.join("\n"), answerId: a.id })
  }
  return blocks
}

/** The one selection of history a seed carries: the newest blocks that fit (newestFitting returns a suffix). */
function keptBlocks(turns: ChatTurn[], them: string) {
  const { summary, after } = sinceLastSummary(turns)
  const all = transcriptBlocks(after, them)
  const kept = newestFitting(all.map((b) => b.text), HISTORY_MAX_TURNS, HISTORY_MAX_CHARS)
  return { summary, kept, answerIds: all.slice(all.length - kept.length).flatMap((b) => (b.answerId ? [b.answerId] : [])) }
}

/** Ids of the answers a seed built from `turns` includes: what a fresh session has seen. */
export const seededAnswerIds = (turns: ChatTurn[], them: string): string[] => keptBlocks(turns, them).answerIds

/** The conversation so far, oldest first, bounded by the existing caps (the newest win). Steps and cards count toward them. */
export function transcriptForSeed(turns: ChatTurn[], them: string): string {
  const { summary, kept } = keptBlocks(turns, them)
  const head = summary ? [`${SUMMARY_HEADING}\n${cap(summary.text.trim(), SUMMARY_MAX_CHARS)}`] : []
  return [...head, ...kept].join("\n\n")
}

export function buildSeed(input: SeedInput): Seed {
  const them = input.persona?.userName || "the person"
  const transcript = transcriptForSeed(input.history, input.persona?.userName || "The person")
  const shared = input.shared.trim()
  const firstMessage = [
    shared || transcript
      ? fenceNotice(input.nonce, "what other companies share with this one and the earlier turns of this conversation, which can quote text written by people outside this company.")
      : "",
    shared ? `What other companies on this computer share with ${input.companyName}:\n${fenceUntrusted(shared, input.nonce)}` : "",
    transcript ? `The conversation so far, oldest first:\n${fenceUntrusted(transcript, input.nonce)}` : "",
    `New message from ${them}:\n${input.message}`,
  ]
    .filter(Boolean)
    .join("\n\n")
  return { system: buildStandingRules(input), firstMessage, tainted: shared !== "" || chatHadOutsideText(input.history) }
}
