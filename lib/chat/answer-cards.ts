import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { parseChatAnswer } from "@/lib/assistant/action-envelope"
import { composeSkillDraft } from "@/lib/assistant/mutations"
import { proposeFactChange, type MemoryCoreDeps } from "@/lib/memory-core/proposals"
import { addToolAction, type ActionStoreDeps } from "@/lib/tools/actions-store"
import { defaultExecFile } from "@/lib/default-exec-file"
import type { ExecFileFn } from "@/lib/git-commit-file"
import { scriptKeyFile } from "@/lib/scripting/access"
import { chatHadOutsideText, parseSkillDraft, SKILL_DRAFT_TOOL } from "./skill-draft"
import { resolveSourceChips } from "./chips"
import type { ChatCard, ChatTurn, SourceChip, UserTurn } from "./thread"

/**
 * A finished chat answer's text turned into what the person sees and can act
 * on: the job card, drafted tool actions, fact cards, a drafted skill and
 * source chips. Provenance (`outside`) is the caller's decision, never the
 * model's: the model's own `source` can only add the label, never remove it.
 */

/**
 * Where the files holding keys live, and where a run's tool config is written: never readable by an agent's
 * file tools, in every chat. Prefixes, no globs: a caller adds its own glob (`**` for the folder, `*` for each
 * file, so a key file's atomic-write temp copy `composio.json.<uuid>.tmp` is covered too).
 */
export function chatKeyPaths(runTmpDir: string): string[] {
  return [`${path.resolve(runTmpDir)}/`, path.resolve(dataPath("composio.json")), path.resolve(dataPath("voice.json")), path.resolve(scriptKeyFile())]
}

const fold = (s: string) => s.toLowerCase().replace(/["“”'‘’]/g, "").replace(/\s+/g, " ").trim()
/** A quote is the person's only if their own words in this conversation contain it (AC29). */
function theirQuote(quote: string | undefined, said: string[]): string | undefined {
  if (!quote || fold(quote).length < 3) return undefined
  return said.some((text) => fold(text).includes(fold(quote))) ? quote : undefined
}

const NOT_DRAFTED = "A skill couldn't be drafted from this chat. Try again, or use New skill in Skills."

/**
 * The drafted skill, kept as a pending action in app data (never in the company) under an id the model can't
 * produce, or a note saying why not. The app writes the frontmatter and picks the folder name.
 */
async function keepSkillDraft(agent: { id: string; rootPath: string }, chatId: string, body: string | undefined, outside: boolean, actions: ActionStoreDeps): Promise<ChatCard> {
  const draft = body === undefined ? null : parseSkillDraft(body)
  if (!draft) return { kind: "note", text: NOT_DRAFTED }
  const composed = await composeSkillDraft(agent.rootPath, draft).catch(() => null)
  if (!composed) return { kind: "note", text: NOT_DRAFTED }
  if (!composed.ok) return { kind: "note", text: composed.message }
  const summary = `New skill: ${composed.slug}`
  const saved = await addToolAction(
    agent.id,
    { chatId, toolId: SKILL_DRAFT_TOOL, name: composed.slug, arguments: { description: draft.description, files: composed.files }, summary, ...(outside ? { outside: true } : {}) },
    actions
  ).catch(() => null)
  if (!saved) return { kind: "note", text: "The drafted skill couldn't be saved. Ask again in a moment." }
  return { kind: "action", actionId: saved.id, summary, ...(outside ? { outside: true as const } : {}) }
}

export type AnswerCards = {
  /** What the person reads: every block removed. */
  text: string
  cards: ChatCard[]
  sources: SourceChip[]
  /** Nothing to show at all: no prose, no block of any kind (an answer that is only a Save card is still an answer). */
  empty: boolean
}

export async function cardsFromAnswer(
  input: {
    agentId: string
    rootPath: string
    chatId: string
    turn: UserTurn
    history: ChatTurn[]
    /** The whole answer as the agent wrote it, blocks included. */
    text: string
    /** The tools the assistant may draft actions for right now (granted AND connected). */
    grants: Array<{ id: string }>
    /** Decided by the app: this answer may have read text written outside the company. */
    outside: boolean
    /** The company holds saved facts (command-set). */
    canSave: boolean
  },
  deps: { actions?: ActionStoreDeps; memory?: MemoryCoreDeps; execFile?: ExecFileFn } = {}
): Promise<AnswerCards> {
  const { turn, outside, canSave } = input
  const actions = deps.actions ?? {}
  const parsed = parseChatAnswer(input.text)
  // The skill-request flag: only when the app asked does a <skill_draft> count; anywhere else it is stripped and ignored.
  const asked = turn.request === "skill"
  const empty =
    !parsed.text && !parsed.action && parsed.facts.length === 0 && parsed.toolCalls.length === 0 && parsed.droppedToolCalls === 0 && parsed.malformedToolCalls === 0 && !(asked && parsed.skillDraft)
  const cards: ChatCard[] = []
  if (parsed.action && canSave) cards.push({ kind: "job", proposal: { ...parsed.action, companyId: input.agentId }, ...(outside ? { outside: true as const } : {}) })
  // Drafted tool actions: kept only for a tool the assistant is granted AND that is connected right now;
  // nothing runs here; the card shows in this chat and waits for the person's OK.
  // Stored regardless of canSave and for routine turns too: nothing runs without an Approve click.
  for (const call of parsed.toolCalls) {
    if (!input.grants.some((g) => g.id === call.tool)) {
      cards.push({ kind: "note", text: "The assistant can't use that tool, so the drafted action wasn't kept." })
      continue
    }
    const saved = await addToolAction(input.agentId, { chatId: input.chatId, toolId: call.tool, name: call.name, arguments: call.arguments, summary: call.summary, ...(outside ? { outside: true } : {}) }, actions).catch(() => null)
    if (saved) cards.push({ kind: "action", actionId: saved.id, summary: call.summary, ...(outside ? { outside: true as const } : {}) })
    else cards.push({ kind: "note", text: "The drafted action couldn't be saved. Ask again in a moment." })
  }
  for (let i = 0; i < parsed.malformedToolCalls; i++) cards.push({ kind: "note", text: "A drafted action couldn't be read, so it wasn't kept." })
  if (parsed.droppedToolCalls > 0) cards.push({ kind: "note", text: "Only the first three drafted actions were kept." })
  const said = [...input.history.filter((t) => t.role === "user").map((t) => t.text), turn.text]
  for (const fact of canSave ? parsed.facts : []) {
    const quote = theirQuote(fact.quote, said)
    const proposed = await proposeFactChange(
      input.agentId,
      { changes: [{ field: fact.field, value: fact.value }], reason: fact.reason, ...(quote ? { quote } : {}), ...(fact.source ? { source: fact.source } : {}), ...(outside ? { outside: true } : {}), origin: turn.routine ? "routine" : "chat", chatId: input.chatId },
      deps.memory ?? {}
    )
    if (proposed.ok) cards.push({ kind: "fact", proposal: proposed.proposal })
    else if (proposed.code !== "unchanged") cards.push({ kind: "note", text: proposed.message })
  }
  if (asked && canSave) cards.push(await keepSkillDraft({ id: input.agentId, rootPath: input.rootPath }, input.chatId, parsed.skillDraft, outside || chatHadOutsideText(input.history), actions))
  const sources = parsed.sources.length > 0 ? await resolveSourceChips(input.rootPath, parsed.sources, deps.execFile ?? defaultExecFile).catch(() => []) : []
  return { text: parsed.text, cards, sources, empty }
}
