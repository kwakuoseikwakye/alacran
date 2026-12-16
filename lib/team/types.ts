import type { Selection } from "@/lib/chat-engine/types"
import type { ChatCard } from "@/lib/chat/thread"

// No Node imports here: the browser page bundles this file.
export type TeamRole = "plan" | "build" | "check"
export type ChecklistItem = { id: number; text: string }
export type LineVerdict = { id: number; met: boolean; evidence: string }
export type TestsResult = { ran: boolean; passed: boolean; summary: string }
export type TeamStatus = "planning" | "awaiting-start" | "building" | "checking" | "waiting" | "done" | "out-of-rounds" | "stopped" | "failed" | "outside-text" | "cancelled"
export const TERMINAL: readonly TeamStatus[] = ["done", "out-of-rounds", "stopped", "failed", "outside-text", "cancelled"]
export type RoleTurnRecord = { role: TeamRole; round: number; chatId: string; startedAt: string; endedAt?: string; outcome?: "finished" | "stopped" | "failed" | "outside" | "timeout" | "voided"
  /** A voided check: files that changed during it which the run never touched, kept as they were (another writer's, maybe). */
  keptChanges?: string[] }
export type TeamRun = {
  v: 1; id: string; companyId: string; chatId: string; turnId: string; request: string
  selection: Selection; status: TeamStatus; reason?: string
  checklist: ChecklistItem[]; verdicts: LineVerdict[]; tests?: TestsResult
  round: number; maxRounds: number; turns: RoleTurnRecord[]; activeChatId?: string
  pendingGate?: { role: TeamRole; card: Extract<ChatCard, { kind: "gate" }> }
  /** rel path → content hash the run last left it at (null: the run deleted it). */
  touched: Record<string, string | null>
  /** What the builder's own file tools changed (their steps' paths). Absent on a run saved before it existed: can't tell. */
  builderPaths?: string[]
  ranCommand: boolean; outsideText: boolean; dirtyAtStart: string[]
  resolution?: "approved" | "auto-approved" | "undone"; leftAlone?: string[]
  /** Finished at Auto but not saved by itself: why it waits for the person, in one plain sentence. */
  heldBecause?: string
  /** A refused Approve's pin: each file's hash as the refusal found it, so the next Approve accepts what the card re-read. Undo never reads it. */
  reviewed?: Record<string, string | null>
  createdAt: string; updatedAt: string
}
export const MAX_ROUNDS = 3, MORE_ROUNDS = 2, ROLE_TURN_MS = 20 * 60_000
export const CHECKLIST_MAX_ITEMS = 20, CHECKLIST_ITEM_MAX_CHARS = 300
