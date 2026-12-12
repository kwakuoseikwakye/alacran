/**
 * Structured Action Proposal envelope protocol.
 *
 * Allows the AI Assistant to propose background tasks backed by existing
 * COMPANY_COMMANDS or direct record mutations (leads, transactions, content)
 * without executing them immediately in the conversational turn.
 * The proposal is emitted as an <action_proposal> XML block in the assistant output,
 * which is parsed out so that the spoken voice output remains natural and clean,
 * while the UI renders an interactive ActionProposalCard.
 */

import { CARD_BREAK } from "@/lib/chat/thread"

export type ActionKind =
  | "command" | "create_lead" | "create_transaction" | "create_content" | "create_department"
  | "edit_department" | "remove_department" | "verify" | "delegate_task"

export type ActionProposal = {
  companyId: string
  commandId: string
  actionType?: ActionKind
  label: string
  fields: Record<string, string>
  rationale?: string
}

export type ParsedActionEnvelope = {
  /** The clean conversational text to be spoken aloud and displayed in the transcript. */
  speech: string
  /** The structured action proposal, if validly present in the text. */
  proposal: ActionProposal | null
}

const ACTION_PROPOSAL_REGEX = /<action_proposal>([\s\S]*?)<\/action_proposal>/i

/**
 * Strips markdown code blocks (e.g. ```json ... ```) and whitespace.
 */
export function cleanJsonString(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim()
}

/**
 * Infers the action kind from parsed proposal attributes.
 */
function inferActionKind(rawActionType?: unknown, rawCommandId?: unknown, rawKind?: unknown): ActionKind {
  const candidates = [rawActionType, rawCommandId, rawKind].map((c) =>
    typeof c === "string" ? c.toLowerCase().trim() : ""
  )

  if (candidates.some((c) => c === "create_lead" || c === "lead" || c === "add_lead")) {
    return "create_lead"
  }
  if (candidates.some((c) => c === "create_transaction" || c === "transaction" || c === "add_transaction")) {
    return "create_transaction"
  }
  if (candidates.some((c) => c === "create_content" || c === "content" || c === "add_content")) {
    return "create_content"
  }
  if (candidates.some((c) => c === "create_department" || c === "department" || c === "add_department")) {
    return "create_department"
  }
  if (candidates.some((c) => c === "edit_department" || c === "edit-department")) return "edit_department"
  if (candidates.some((c) => c === "remove_department" || c === "remove-department")) return "remove_department"
  if (candidates.some((c) => c === "verify")) return "verify"
  return "command"
}

/**
 * Parses raw text from the AI assistant, separating conversational speech
 * from any embedded <action_proposal> block.
 */
export function parseActionProposal(text: string): ParsedActionEnvelope {
  if (!text) {
    return { speech: "", proposal: null }
  }

  const match = text.match(ACTION_PROPOSAL_REGEX)
  if (!match) {
    return { speech: text.trim(), proposal: null }
  }

  const cleanSpeech = text.replace(ACTION_PROPOSAL_REGEX, "").trim()
  const rawProposalContent = match[1]

  try {
    const cleanedJson = cleanJsonString(rawProposalContent)
    const parsed = JSON.parse(cleanedJson)

    // A drafted tool call is a different thing (its arguments are an object, not strings): never read it as a command.
    if (parsed?.kind === "tool_call") return { speech: cleanSpeech, proposal: null }

    if (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof parsed.companyId === "string" &&
      typeof parsed.commandId === "string"
    ) {
      const rawFields = typeof parsed.fields === "object" && parsed.fields !== null ? parsed.fields : {}
      const stringFields: Record<string, string> = {}
      for (const [k, v] of Object.entries(rawFields)) {
        stringFields[k] = typeof v === "string" ? v : String(v)
      }

      const actionType = inferActionKind(parsed.actionType, parsed.commandId, parsed.kind)

      const proposal: ActionProposal = {
        companyId: parsed.companyId.trim(),
        commandId: parsed.commandId.trim(),
        ...(actionType !== "command" ? { actionType } : {}),
        label: typeof parsed.label === "string" && parsed.label.trim() ? parsed.label.trim() : parsed.commandId,
        fields: stringFields,
        rationale: typeof parsed.rationale === "string" ? parsed.rationale.trim() : undefined,
      }

      return { speech: cleanSpeech, proposal }
    }
  } catch {
    // Malformed JSON is rejected gracefully without throwing; speech is still cleaned
  }

  return { speech: cleanSpeech, proposal: null }
}

/**
 * A fact the chat's AI suggests saving to the company file. The core reads the
 * current value from disk itself; nothing here is trusted as "what the file says".
 */
export type FactProposalBlock = { field: string; value: string; reason: string; quote?: string; source?: string }

/** An action the assistant drafted for a connected tool. Nothing here has run; the app validates the grant before keeping it. */
export type ToolCallDraft = { tool: string; name: string; arguments: Record<string, unknown>; summary: string }

export const MAX_TOOL_ARGS_BYTES = 20_000
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/
const TOOL_ID = /^(mcp|composio):[A-Za-z0-9_-]{1,64}$/

/** `{kind:"tool_call", fields:{tool,name,arguments,summary}}`; null when it is not well formed. */
function toolCallBlock(o: Record<string, unknown>): ToolCallDraft | null {
  const f = o.fields as Record<string, unknown> | null
  if (!f || typeof f !== "object") return null
  const args = f.arguments
  if (typeof f.tool !== "string" || !TOOL_ID.test(f.tool) || typeof f.name !== "string" || !TOOL_NAME.test(f.name)) return null
  if (!args || typeof args !== "object" || Array.isArray(args) || Buffer.byteLength(JSON.stringify(args), "utf8") > MAX_TOOL_ARGS_BYTES) return null
  const summary = typeof f.summary === "string" ? f.summary.trim().slice(0, 300) : ""
  if (!summary) return null
  return { tool: f.tool, name: f.name, arguments: args as Record<string, unknown>, summary }
}

export type ParsedChatAnswer = {
  /** Drafted tool calls (valid shape only, at most 3) and how many tool_call blocks were dropped as malformed. */
  toolCalls: ToolCallDraft[]
  /** More than three valid drafts were written; only the first three are in `toolCalls`. */
  droppedToolCalls: number
  malformedToolCalls: number
  /** What the person reads: every block removed. */
  text: string
  action: ActionProposal | null
  facts: FactProposalBlock[]
  /** Repo-relative paths the answer says it used, one per line in a <sources> block. */
  sources: string[]
  /** The first <skill_draft> block's raw body. The app decides whether a draft is wanted; the model never does. */
  skillDraft?: string
}

// `gate` is the chat engine's stop-at-the-gate block (lib/chat-engine/gate.ts): hidden while it streams, a card once it ends.
const CHAT_TAGS = ["action_proposal", "fact_proposal", "sources", "skill_draft", "gate"]
const BLOCK = (tag: string) => new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "gi")
const ANY_BLOCK = /<(action_proposal|fact_proposal|sources|skill_draft|gate)>[\s\S]*?<\/\1>/gi
const OPEN_OR_CLOSE = /<\/?(action_proposal|fact_proposal|sources|skill_draft|gate)>/i
const MAX_FACTS = 3

/**
 * The answer as the person sees it, at any point while it streams.
 *
 * Complete blocks go, an unterminated block goes from its opening tag on, and
 * a trailing fragment that could still become a tag (`<`, `<fact_pro`,
 * `</sour`) is held back. The result for any prefix of an answer is a prefix of
 * the result for the whole answer, so a tag split across two chunks never shows
 * for a moment and then vanishes.
 */
export function visibleAnswerText(raw: string): string {
  let text = raw.replace(ANY_BLOCK, "")
  const open = OPEN_OR_CLOSE.exec(text)
  if (open) text = text.slice(0, open.index)
  const lt = text.lastIndexOf("<")
  if (lt !== -1) {
    const tail = text.slice(lt).toLowerCase()
    if (CHAT_TAGS.some((tag) => `<${tag}>`.startsWith(tail) || `</${tag}>`.startsWith(tail))) text = text.slice(0, lt)
  }
  return text.replace(/\n{3,}/g, "\n\n").trim()
}

function factBlock(body: string): FactProposalBlock | null {
  try {
    const o = JSON.parse(cleanJsonString(body)) as Record<string, unknown>
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined)
    const field = str(o.field)
    const value = str(o.value)
    if (!field || !value) return null
    return {
      field,
      value,
      reason: str(o.reason) ?? "",
      ...(str(o.quote) ? { quote: str(o.quote) } : {}),
      ...(str(o.source) ? { source: str(o.source) } : {}),
    }
  } catch {
    return null
  }
}

/** Splits a finished chat answer into what the person reads and what the app acts on. Malformed blocks are dropped. */
export function parseChatAnswer(full: string): ParsedChatAnswer {
  // The card break (a tool step mid-block) belongs to the visible text only: no block body, which may be written to disk, keeps it.
  const bodies = full.replaceAll(CARD_BREAK, "")
  // A skill's files are its own text: nothing inside a <skill_draft> is ever read as a card or a source.
  const skillDraft = BLOCK("skill_draft").exec(bodies)?.[1]
  const raw = bodies.replace(BLOCK("skill_draft"), "")
  const toolBlocks = [...raw.matchAll(BLOCK("action_proposal"))].flatMap((m) => {
    try {
      const o = JSON.parse(cleanJsonString(m[1])) as Record<string, unknown> | null
      return o && typeof o === "object" && o.kind === "tool_call" ? [toolCallBlock(o)] : []
    } catch {
      return []
    }
  })
  const validCalls = toolBlocks.filter((t): t is ToolCallDraft => t !== null)
  const toolCalls = validCalls.slice(0, 3)
  const malformedToolCalls = toolBlocks.length - toolBlocks.filter(Boolean).length
  const action = [...raw.matchAll(BLOCK("action_proposal"))].map((m) => parseActionProposal(m[0]).proposal).find(Boolean) ?? null
  const facts = [...raw.matchAll(BLOCK("fact_proposal"))]
    .map((m) => factBlock(m[1]))
    .filter((f): f is FactProposalBlock => f !== null)
    .slice(0, MAX_FACTS)
  const sources = [
    ...new Set(
      [...raw.matchAll(BLOCK("sources"))].flatMap((m) =>
        m[1].split("\n").map((line) => line.trim().replace(/^[-*]\s+/, "").replace(/^`|`$/g, "").trim()).filter(Boolean)
      )
    ),
  ]
  return {
    text: visibleAnswerText(full),
    action,
    toolCalls,
    droppedToolCalls: validCalls.length - toolCalls.length,
    malformedToolCalls,
    facts,
    sources,
    ...(skillDraft !== undefined ? { skillDraft } : {}),
  }
}
