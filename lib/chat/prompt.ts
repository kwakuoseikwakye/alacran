import { buildAppMapBlock } from "@/lib/assistant/app-map"
import { buildWrittenPersonaBlock, type AssistantPersona } from "@/lib/assistant/persona"
import { fenceNotice, fenceUntrusted } from "@/lib/company-commands/prefetch/untrusted-fence"
import { OTHER_FACTS_KEY } from "@/lib/memory-core/company-file"
import { isUnfilled } from "@/lib/memory-core/unfilled"
import type { ChatTurn } from "./thread"

/**
 * The one chat prompt, the same shape on every AI. Pure: everything it says
 * is handed in, so a test can read exactly what an answer is grounded in.
 */
export const HISTORY_MAX_TURNS = 12
export const HISTORY_MAX_CHARS = 6_000
export const HISTORY_MAX_PER_TURN = 1_500
const FACTS_MAX_CHARS = 8_000
const PROMPT_MAX_BYTES = 120_000

/** Folders holding text people outside the company wrote; anything from them is fenced. */
export const OUTSIDE_TEXT_DIRS = ["notes/company/messages/", "notes/company/email-checks/"]

const cap = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`)

/**
 * The newest turns, oldest first, bounded by count and characters (AC19). The
 * latest answer per message only; a failed answer is the app's sentence, not
 * the AI's words, so it is left out.
 */
export function recentTurnsForPrompt(turns: ChatTurn[], them = "The person"): string {
  const latest = new Map<string, string>()
  for (const t of turns) if (t.role === "assistant" && t.status !== "failed" && t.text.trim()) latest.set(t.replyTo, t.text)
  const lines: string[] = []
  for (const t of turns) {
    if (t.role !== "user") continue
    lines.push(`${them}: ${cap(t.text.trim(), HISTORY_MAX_PER_TURN)}`)
    const answer = latest.get(t.id)
    if (answer) lines.push(`You: ${cap(answer.trim(), HISTORY_MAX_PER_TURN)}`)
  }
  const kept: string[] = []
  let used = 0
  for (const line of lines.slice(-HISTORY_MAX_TURNS).reverse()) {
    if (used + line.length > HISTORY_MAX_CHARS) break
    kept.unshift(line)
    used += line.length
  }
  return kept.join("\n\n")
}

/** Each `##`/`###` section the app read from an outside-text folder goes inside the fence; the rest is the company's own. */
export function fenceOutsideSections(context: string, nonce: string): string {
  const out: string[] = []
  let fenced: string[] | null = null
  const flush = () => {
    if (fenced) out.push(fenceUntrusted(fenced.join("\n"), nonce))
    fenced = null
  }
  for (const line of context.split("\n")) {
    const head = /^#{2,3} (\S+)/.exec(line)
    if (head) {
      flush()
      if (OUTSIDE_TEXT_DIRS.some((dir) => head[1].startsWith(dir))) {
        fenced = [line]
        continue
      }
    }
    if (fenced) (fenced as string[]).push(line)
    else out.push(line)
  }
  flush()
  return out.join("\n")
}

function factsSection(memory: ChatPromptInput["memory"]): string {
  if (memory.facts.length === 0) return memory.factsReason ?? "The company file is empty."
  const lines = memory.facts.map((f) => `- ${f.field}: ${isUnfilled(f.value) ? "(not filled in)" : f.value.replace(/\s+/g, " ")}`)
  return cap(lines.join("\n"), FACTS_MAX_CHARS)
}

export type ChatPromptInput = {
  companyId: string
  companyName: string
  persona: AssistantPersona | null
  /** Read at send time, so a fact kept a moment ago is what this answer sees (AC21). */
  memory: { facts: Array<{ field: string; value: string }>; factsReason?: string }
  /** gatherSingleCompanyContext's output, unchanged. */
  context: string
  /** Earlier turns, NOT including the new message. */
  history: ChatTurn[]
  message: string
  /** Whether the company can hold saved facts (command-set): only then is the fact format offered. */
  canSave: boolean
  /** The only machine-readable text the app reads back; the nonce is fresh per answer. */
  nonce: string
  /** Where the answering AI can read files from, when it has file access at all. */
  readFrom: string | null
}

export function buildChatPrompt(input: ChatPromptInput): string {
  const them = input.persona?.userName || "the person"
  const history = recentTurnsForPrompt(input.history, input.persona?.userName || "The person")
  const sections = (context: string) =>
    [
      `You are the chat on ${input.companyName}'s Home page in Alacrán. The person who runs ${input.companyName} is writing to you about their business, and you write back.`,
      buildWrittenPersonaBlock(input.persona).trim(),
      `What ${input.companyName}'s company file says right now (definitions/ontology/company.yaml, read just now — this beats anything older below):\n${factsSection(input.memory)}`,
      input.readFrom
        ? `You may read more of this company's files with your read tools, under ${input.readFrom}. You cannot change any of them.`
        : "You have no file access in this run: everything the app read for you is below, so answer from it and never offer to open or check a file.",
      `${fenceNotice(input.nonce, "text written by people outside this company (messages and emails), and the earlier turns of this conversation, which can quote them.")}`,
      `What the app read from ${input.companyName}'s files for this message:\n${fenceOutsideSections(context, input.nonce)}`,
      history ? `The conversation so far, oldest first:\n${fenceUntrusted(history, input.nonce)}` : "",
      input.canSave
        ? `Saving facts:
- When ${them} tells you something about the business that the company file should hold, or that changes what it says, offer to save it: append one block per fact, at most 3.
<fact_proposal>
{"field": "<a field from the company file list above, or ${OTHER_FACTS_KEY}>", "value": "<the new value, in plain words>", "reason": "<why, in a few words>", "quote": "<their exact words from this conversation, only if they said it>", "source": "<the file path you read it in, only if it came from a file>"}
</fact_proposal>
- Use "${OTHER_FACTS_KEY}" when nothing in the list fits. Never put a fact in an unrelated field.
- Only what ${them} stated or a file says. Never invent a value, and never suggest saving a password, key or anything secret.
- Nothing is saved until ${them} presses Keep on the card the app shows. Never say you saved it.`
        : "",
      `Sources:
- If your answer used any of ${input.companyName}'s files, end with one line per file you actually used, by the path shown above:
<sources>
<the path of one file you used, as shown above; one per line>
</sources>`,
      buildAppMapBlock(`/c/${input.companyId}/dashboard`, input.companyName).trim(),
      `New message from ${them}:\n${input.message}`,
    ]
      .filter(Boolean)
      .join("\n\n")

  // Over budget: the gathered context gives way first, everything else is small.
  const full = sections(input.context)
  const over = new TextEncoder().encode(full).length - PROMPT_MAX_BYTES
  return over > 0 ? sections(cap(input.context, Math.max(0, input.context.length - over - 1_000))) : full
}
