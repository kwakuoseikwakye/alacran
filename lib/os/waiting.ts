import type { PendingReview } from "@/lib/company-commands/pending-reviews"
import type { ProposalView } from "@/lib/memory-core/proposals"
import type { ToolAction } from "@/lib/tools/actions-store"
import type { ConnectedTool } from "@/lib/tools/connected"
import type { ToolActionView } from "@/components/os/tool-action-card"
import { TURN_ID, type ChatTurn } from "@/lib/chat/thread"
import { SKILL_DRAFT_TOOL } from "@/lib/chat/skill-draft"

/** A drafted skill's files as its card shows them, in full: SKILL.md first, then the rest by path. */
function draftFiles(a: ToolAction): { path: string; text: string }[] {
  const files = a.arguments.files
  if (!files || typeof files !== "object") return []
  const entries = Object.entries(files as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")
  const rank = (rel: string) => (rel === "SKILL.md" ? 0 : 1)
  return entries
    .sort(([x], [y]) => rank(x) - rank(y) || (x < y ? -1 : x > y ? 1 : 0))
    .map(([rel, text]) => ({ path: `${a.name}/${rel}`, text }))
}

/** A drafted tool action as its card shows it: every field from the app's store, never from model output. */
export function actionView(a: ToolAction, assistantName: string, tools: ConnectedTool[]): ToolActionView {
  if (a.toolId === SKILL_DRAFT_TOOL) {
    // A settled card is one line: its files would only weigh down every render of the chat.
    const settled = a.status === "done" || a.status === "failed" || a.status === "discarded"
    return { id: a.id, summary: a.summary, assistantName, toolLabel: "your skills", toolName: a.name, arguments: {}, status: a.status, outside: a.outside, result: a.result, files: settled ? [] : draftFiles(a) }
  }
  return {
    id: a.id,
    summary: a.summary,
    assistantName,
    toolLabel: tools.find((t) => t.id === a.toolId)?.label ?? a.toolId,
    toolName: a.name,
    arguments: a.arguments,
    status: a.status,
    outside: a.outside,
    result: a.result,
  }
}

/**
 * The action cards one chat page can show: the tray's own cards and the ones inline in the loaded turns. Nothing
 * else is sent to the browser, so another chat's drafts and the decided history never ship their full text.
 */
export function actionViews(stored: ToolAction[], tray: Tray, turns: ChatTurn[], assistantName: string, tools: ConnectedTool[]): Record<string, ToolActionView> {
  const shown = new Set(tray.actions.map((a) => a.id))
  for (const turn of turns) if (turn.role === "assistant") for (const card of turn.cards) if (card.kind === "action") shown.add(card.actionId)
  return Object.fromEntries(stored.filter((a) => shown.has(a.id)).map((a) => [a.id, actionView(a, assistantName, tools)]))
}

export type Elsewhere = { chatId: string; summary: string }
export type Tray = { reviews: PendingReview[]; facts: ProposalView[]; actions: ToolAction[]; elsewhere: Elsewhere[]; count: number }

/**
 * What the "Waiting for your OK" tray above one chat holds. Only pending items
 * count. A card already in this chat's loaded turns stays inline; one from
 * another chat is a link row to that chat; everything else is a card here —
 * facts with no chat, items of this chat older than the loaded turns (and
 * legacy chats nobody can open), and every pending review. `count` covers all
 * of it and equals the sidebar's count (`countWaitingApprovals`).
 *
 * Note for the chat engine's card tasks: a new kind of card that stays pending
 * (gate or permission cards) must be counted here AND in
 * `countWaitingApprovals`, or the badge and the tray disagree.
 * `pending-approvals.test.ts` feeds both the same fixtures and fails when they do.
 *
 * `chats`: the chats that still exist (chatFilesView). An item drafted in a chat that was cleared is a card
 * here, never a link to a chat that is gone; absent or null (can't tell) keeps every link.
 */
export function trayFor(
  all: { reviews: PendingReview[]; facts: ProposalView[]; actions: ToolAction[] },
  chatId: string,
  turns: ChatTurn[],
  chats?: ReadonlySet<string> | null
): Tray {
  const inline = new Set<string>()
  for (const turn of turns) {
    if (turn.role !== "assistant") continue
    for (const card of turn.cards) {
      if (card.kind === "action") inline.add(`action:${card.actionId}`)
      else if (card.kind === "fact") inline.add(`fact:${card.proposal.id}`)
    }
  }
  const tray: Tray = { reviews: all.reviews, facts: [], actions: [], elsewhere: [], count: 0 }
  const place = <T,>(key: string, from: string | undefined, summary: string, item: T, list: T[]) => {
    tray.count += 1
    // A fact proposed before facts recorded their chat has no `from`; if its card is in these turns it is inline too.
    if (inline.has(key) && (from === undefined || from === chatId)) return
    if (from && from !== chatId && TURN_ID.test(from) && (!chats || chats.has(from))) tray.elsewhere.push({ chatId: from, summary })
    else list.push(item)
  }
  for (const f of all.facts) {
    if (f.status !== "pending") continue
    place(`fact:${f.id}`, f.chatId, `Save to your company file: ${f.changes.map((c) => c.label).join(", ")}`, f, tray.facts)
  }
  for (const a of all.actions) {
    if (a.status !== "pending") continue
    place(`action:${a.id}`, a.chatId, a.summary, a, tray.actions)
  }
  tray.count += all.reviews.length
  return tray
}
