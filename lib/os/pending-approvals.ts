import type { Agent } from "@/lib/adapters/types"
import { listPendingReviews, type PendingReview } from "@/lib/company-commands/pending-reviews"
import { companyLevel } from "@/lib/chat-engine/selection"
import { isAutonomous } from "@/lib/chat-engine/types"
import type { Level } from "@/lib/chat-engine/types"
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
  const reviews = await listWaitingReviews(agent).catch(() => null)
  if (reviews === null) return null
  const [facts, actions] = await Promise.all([countPendingProposals(agent.id), listToolActions(agent.id)])
  return reviews.length + facts + actions.filter((a) => a.status === "pending").length
}

/**
 * This company's command reviews that are waiting for the person. At Auto a finished run's diff saves itself
 * (lib/schedules/auto-commit-reviews.ts), so only the ones it refused, which carry the sentence saying why, wait;
 * at Ask every review does. The tray and the badge both read this, so they can't disagree. Throws when the
 * reviews can't be listed.
 */
export async function listWaitingReviews(agent: Agent, levelOf: (companyId: string, rootPath: string) => Promise<Level> = companyLevel): Promise<PendingReview[]> {
  const reviews = (await listPendingReviews([agent])).filter((r) => r.agentId === agent.id)
  // Only what the sweep would commit can be hidden: it sweeps command-set companies only.
  if (reviews.length === 0 || agent.kind !== "command-set") return reviews
  return isAutonomous(await levelOf(agent.id, agent.rootPath)) ? reviews.filter((r) => r.waiting) : reviews
}
