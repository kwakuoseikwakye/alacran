import type { Agent } from "@/lib/adapters/types"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { countPendingProposals } from "@/lib/memory-core/proposals"
import { listToolActions } from "@/lib/tools/actions-store"

/**
 * Everything of one company's that is waiting for the owner's OK: command runs
 * with changes nobody has approved, facts the chat suggested saving (v252) and
 * actions the assistant drafted for a connected tool. `null` when the command
 * reviews cannot be listed, so a caller can say nothing rather than claim
 * "nothing is waiting". Every waiting count (the sidebar badge, the tray, the
 * phone strip) comes from here. File reads only: no subprocess, no network.
 * The chat's tray (`trayFor` in ./waiting) sums the same things; a new pending
 * card kind goes in both, and the parity test in this file's tests checks it.
 */
export async function countWaitingApprovals(agent: Agent): Promise<number | null> {
  const reviews = await listPendingReviews([agent]).catch(() => null)
  if (reviews === null) return null
  const [facts, actions] = await Promise.all([countPendingProposals(agent.id), listToolActions(agent.id)])
  return reviews.filter((r) => r.agentId === agent.id).length + facts + actions.filter((a) => a.status === "pending").length
}
