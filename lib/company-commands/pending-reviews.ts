import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "../adapters/types"
import { COMPANY_COMMANDS_DATA_DIR } from "./paths"
import { getCompanyCommandResultImpl } from "./company-command-result-impl"
import { getCompanyCommand } from "./registry"

/** `waiting`: why a company at Auto didn't save this by itself (the sweep wrote it on the record). */
export type PendingReview = { agentId: string; commandId: string; waiting?: string }

/** The sentence the Auto sweep left on a run record, if any. A missing or unreadable record has none. */
async function waitingOf(dataDir: string, commandId: string): Promise<string | undefined> {
  try {
    const record = JSON.parse(await readFile(path.join(dataDir, `${commandId}${RUN_RECORD_SUFFIX}`), "utf-8")) as { autoCommitWaiting?: unknown } | null
    return typeof record?.autoCommitWaiting === "string" && record.autoCommitWaiting ? record.autoCommitWaiting : undefined
  } catch {
    return undefined
  }
}

const RUN_RECORD_SUFFIX = ".run.json"

/**
 * Every run that produced changes nobody has approved yet.
 *
 * A run record survives the run that wrote it — that's what lets a scheduled
 * 07:00 digest still be sitting there when you sit down at 09:00. It stops
 * counting as pending when the result is committed, because the commit path
 * deletes the record (see commit-company-command-result-impl.ts); without
 * that, every approved run would show up here forever.
 */
export async function listPendingReviews(
  agents: Agent[],
  dataRoot: string = COMPANY_COMMANDS_DATA_DIR
): Promise<PendingReview[]> {
  const perAgent = await Promise.all(
    agents.map(async (agent) => {
      const dataDir = path.join(dataRoot, agent.id)
      let files: string[]
      try {
        files = await readdir(dataDir)
      } catch {
        return []
      }
      const commandIds = files
        .filter((name) => name.endsWith(RUN_RECORD_SUFFIX))
        .map((name) => name.slice(0, -RUN_RECORD_SUFFIX.length))
      const results = await Promise.all(
        commandIds.map(async (commandId) => {
          // Strays deliberately NOT computed here. This function runs in the
          // root layout — every render of every page, once per run record per
          // company — and only reads `changed`. Computing them would spawn a
          // `git status` on the app's hottest path to answer a question this
          // caller never asks (v70). The exception is a command that declares
          // `alsoWrites` (v234): a run whose only change is a file in one of
          // those lanes reads `changed: false` without the git read, and would
          // never reach Approvals. Only those commands pay for the spawn.
          const computeStrayFiles = !!getCompanyCommand(commandId)?.alsoWrites?.length
          const result = await getCompanyCommandResultImpl(commandId, dataDir, agent.rootPath, undefined, computeStrayFiles)
          if (!result.changed) return null
          const waiting = await waitingOf(dataDir, commandId)
          return { agentId: agent.id, commandId, ...(waiting ? { waiting } : {}) }
        })
      )
      return results.filter((r): r is PendingReview => r !== null)
    })
  )
  return perAgent.flat()
}
