"use server"

import type { RegisteredCompany } from "@/lib/companies-registry"
import { backupCompanyImpl, getCompanyRemoteImpl } from "./backup-company-impl"
import { restoreCompanyImpl } from "./restore-company-impl"
import type { BackupResult, RemoteResult } from "./backup-company-impl"

export async function getCompanyRemote(agentId: string): Promise<RemoteResult> {
  return getCompanyRemoteImpl(agentId)
}

const MAX_BACKUP_CHECKS = 50

/**
 * Preferences' "Backup to GitHub" list, asked once from the client when that section is reached —
 * never on render, because each answer is a git subprocess. One company at a time, at most
 * MAX_BACKUP_CHECKS. Per company: the remote URL, null for "not backed up", false for "couldn't tell".
 */
export async function getBackupStates(
  agentIds: string[]
): Promise<{ ok: true; states: Record<string, string | null | false> } | { ok: false; message: string }> {
  if (!Array.isArray(agentIds) || !agentIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= 200)) {
    return { ok: false, message: "That list of companies isn't usable." }
  }
  const states: Record<string, string | null | false> = {}
  for (const id of [...new Set(agentIds)].slice(0, MAX_BACKUP_CHECKS)) {
    try {
      const r = await getCompanyRemoteImpl(id)
      states[id] = r.ok ? r.remoteUrl : false
    } catch {
      states[id] = false
    }
  }
  return { ok: true, states }
}

export async function backupCompany(agentId: string): Promise<BackupResult> {
  return backupCompanyImpl(agentId)
}

export async function restoreCompany(
  name: string,
  cloneUrl: string,
  targetPath: string
): Promise<{ ok: true; company: RegisteredCompany } | { ok: false; message: string }> {
  try {
    return await restoreCompanyImpl(name, cloneUrl, targetPath)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}
