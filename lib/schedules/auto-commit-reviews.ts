import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "../adapters/types"
import { writeJsonAtomic } from "../assistant/routines"
import { companyLevel } from "../chat-engine/selection"
import { isAutonomous } from "../chat-engine/types"
import type { Level } from "../chat-engine/types"
import type { CommitCompanyCommandResult } from "../company-commands/commit-company-command-result-impl"
import { COMPANY_COMMANDS_DATA_DIR } from "../company-commands/paths"
import { listPendingReviews, type PendingReview } from "../company-commands/pending-reviews"
import { getCompanyCommand } from "../company-commands/registry"
import { lockReview } from "../company-commands/review-lock"
import { getEffectiveAgents } from "../get-effective-agents"
import { withoutRepoHooks, type ExecFileFn } from "../git-commit-file"
import { afterAutoCommit } from "../os/preferences/outcome-hooks"
import { commitFinishedRun, type CommitFinishedRunOptions } from "./schedules-impl"

export type AutoCommitDeps = {
  agents?: () => Promise<Agent[]>
  levelOf?: (companyId: string, rootPath: string) => Promise<Level>
  listReviews?: (agents: Agent[]) => Promise<PendingReview[]>
  commit?: (agentId: string, commandId: string, opts: CommitFinishedRunOptions) => Promise<CommitCompanyCommandResult | null>
  markWaiting?: (agentId: string, commandId: string, sentence: string) => Promise<void>
  /** The git exec under the commit's hooks-off wrapper. Tests only. */
  gitExec?: ExecFileFn
}

/**
 * What a Terminal-typed note or task looked like on the previous tick. It has no run lock to wait on, so "finished"
 * is "the same as a minute ago".
 *
 * ponytail: a heuristic. A note written slower than one tick is committed half-done, and the rest is left as an
 * uncommitted edit for the next review. The upgrade is the terminal session's own idle signal.
 */
const lastSeen = new Map<string, string>()
/**
 * Ticks in a row a review hit a "not now" (a lock someone else holds, git failing, the sweep throwing). Tried again
 * each tick; only after this many is the reason written, so a lasting failure still shows up instead of hiding.
 */
const transientTicks = new Map<string, number>()
export const TRANSIENT_TICKS = 5
let sweeping = false

/** The sentence a review waits with. The tray already says "Waited for you", so the schedules' prefix is dropped. */
export const waitingReason = (message: string): string => {
  const rest = message.replace(/^Waiting for you\s*[—-]\s*/, "")
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

/** Tests only. */
export function _resetAutoCommitForTests(): void {
  lastSeen.clear()
  transientTicks.clear()
  sweeping = false
}

/**
 * At Auto (owner, 2026-12-12: "the divs are the git changes"), a finished run's diff saves itself through
 * `commitFinishedRun`, the one commit path that runs with nobody looking, so every refusal it keeps at Auto (fields
 * people own, outside text, company facts) still holds; strays and "can't tell" don't stop it at Auto (2026-12-14). A refused review stays pending with the
 * sentence written on its record, and is then what the tray and the badge show. At Ask nothing here runs.
 *
 * Runs in the instrumentation tick BEFORE schedules fire (v84: a new run would retake the before-snapshot and bury
 * a finished diff). Starts no agent, so it covers whichever executor produced the run. Never throws.
 */
export async function autoCommitReviews(deps: AutoCommitDeps = {}): Promise<number> {
  // A slow sweep (a git read per review) can outlive one tick; the next tick waits its turn rather than racing it.
  if (sweeping) return 0
  sweeping = true
  try {
    return await sweep(deps)
  } finally {
    sweeping = false
  }
}

async function sweep(deps: AutoCommitDeps): Promise<number> {
  const agents = (await (deps.agents ?? getEffectiveAgents)().catch(() => [] as Agent[])).filter((a) => a.kind === "command-set")
  const levelOf = deps.levelOf ?? companyLevel
  const commit = deps.commit ?? commitFinishedRun
  const markWaiting = deps.markWaiting ?? markReviewWaiting
  const auto: Agent[] = []
  for (const agent of agents) if (isAutonomous(await levelOf(agent.id, agent.rootPath).catch(() => "ask" as const))) auto.push(agent)
  if (auto.length === 0) return 0
  const reviews = await (deps.listReviews ?? listPendingReviews)(auto).catch(() => [] as PendingReview[])
  let committed = 0
  for (const review of reviews) {
    // A review that waited is looked at again every tick (owner, 2026-12-14): its reason can go away (the person
    // committed by hand, or the refusal no longer applies), and skipping it left it in the tray for good.
    const key = `${review.agentId}:${review.commandId}`
    const live = getCompanyCommand(review.commandId)?.requiresLiveSession === true
    const ready: CommitFinishedRunOptions["ready"] = live
      ? (result) => {
          // Strays are left out: at Auto they don't stop a save, and the person's own edits elsewhere would reset this
          // every minute, so a note would never read as finished.
          const print = JSON.stringify([result.outputPath, result.newText, (result.ownedFiles ?? []).map((f) => [f.path, f.newText])])
          const same = lastSeen.get(key) === print
          lastSeen.set(key, print)
          return same
        }
      : () => true
    // Counts this tick's "not now"; true while it should just be tried again next tick.
    const retry = () => {
      const n = (transientTicks.get(key) ?? 0) + 1
      transientTicks.set(key, n)
      return n < TRANSIENT_TICKS
    }
    try {
      const outcome = await commit(review.agentId, review.commandId, { ready, afterCommit: afterAutoCommit, execFn: withoutRepoHooks(deps.gitExec), atAuto: true })
      if (!outcome) continue
      if (!outcome.committed && outcome.transient && retry()) continue
      lastSeen.delete(key)
      transientTicks.delete(key)
      if (outcome.committed) committed++
      else if (waitingReason(outcome.message) !== review.waiting) await markWaiting(review.agentId, review.commandId, waitingReason(outcome.message))
    } catch (err) {
      if (retry()) continue
      lastSeen.delete(key)
      transientTicks.delete(key)
      await markWaiting(review.agentId, review.commandId, `Couldn't save this on its own: ${err instanceof Error ? err.message : String(err)}`).catch(() => {})
    }
  }
  return committed
}

/**
 * Writes why a review waited onto its run record, under the review lock. A held lock (a run is going) is skipped:
 * the next tick tries again. A record that is gone was approved or discarded meanwhile, and stays gone.
 */
export async function markReviewWaiting(agentId: string, commandId: string, sentence: string, dataRoot: string = COMPANY_COMMANDS_DATA_DIR): Promise<void> {
  const dataDir = path.join(dataRoot, agentId)
  const file = path.join(dataDir, `${commandId}.run.json`)
  const release = await lockReview(dataDir, commandId).catch(() => null)
  if (!release) return
  try {
    const record = JSON.parse(await readFile(file, "utf-8").catch(() => "null")) as Record<string, unknown> | null
    if (!record || typeof record !== "object" || Array.isArray(record)) return
    await writeJsonAtomic(file, { ...record, autoCommitWaiting: sentence })
  } finally {
    await release().catch(() => {})
  }
}
