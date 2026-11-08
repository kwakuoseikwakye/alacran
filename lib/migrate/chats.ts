import { chmod, copyFile, link, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises"
import { randomUUID } from "node:crypto"
import path from "node:path"
import { DEFAULT_BOT_SLUG } from "@/lib/bots/types"
import { chatFile, COMPANY_ID } from "@/lib/chat/conversation"
import { mergeQueuedSends, type QueuedSend } from "@/lib/chat/send-later"

/**
 * 1.0: each company had ONE conversation (`chat/<company>/conversation.jsonl`);
 * chats are per bot now. Copy it into the company's Assistant bot as one chat
 * and carry queued "send later" messages across. The old tree is only read.
 *
 * Retry-safe: a company's new chat id is recorded in a progress file BEFORE its
 * copy starts, and the copy goes tmp -> link (never overwrites), so a retry
 * after a failure reuses the same id and cannot create a second copy. The
 * queue is merged and the marker written last, only when every company is done.
 */
export type MigrateChatsDeps = {
  /** The app data root: holds `chat/` (old) and `chats/` (new). */
  dataDir: string
  markerPath: string
  newId?: () => string
  merge?: typeof mergeQueuedSends
  copy?: (src: string, dest: string, mode?: number) => Promise<void>
}

type Progress = { ids: Record<string, string>; merged: string[] }

async function findCopy(dir: string, bytes: Buffer): Promise<string | undefined> {
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!f.endsWith(".jsonl")) continue
    const b = await readFile(path.join(dir, f)).catch(() => null)
    if (b && b.equals(bytes)) return f.slice(0, -".jsonl".length)
  }
}

export async function migrateLegacyChatsOnce(deps: MigrateChatsDeps): Promise<{ copied: string[] } | null> {
  const newId = deps.newId ?? randomUUID
  const copy = deps.copy ?? copyFile
  try {
    await readFile(deps.markerPath)
    return null
  } catch {
    // No marker: not done yet.
  }
  const oldRoot = path.join(deps.dataDir, "chat")
  const newRoot = path.join(deps.dataDir, "chats")
  const progressPath = `${deps.markerPath}.progress`
  let state: Progress = { ids: {}, merged: [] }
  try {
    const p = JSON.parse(await readFile(progressPath, "utf-8"))
    if (p && typeof p.ids === "object" && p.ids && Array.isArray(p.merged)) state = p
  } catch {
    // First attempt.
  }
  const progress = state.ids
  const saveProgress = async () => {
    const tmp = `${progressPath}.tmp`
    await writeFile(tmp, JSON.stringify(state), { mode: 0o600 })
    await rename(tmp, progressPath)
  }
  let names: string[]
  try {
    names = await readdir(oldRoot)
  } catch {
    names = []
  }
  const copied: string[] = []
  let failed = false
  for (const companyId of names) {
    if (!COMPANY_ID.test(companyId)) continue
    const src = path.join(oldRoot, companyId, "conversation.jsonl")
    try {
      await stat(src)
    } catch {
      continue // No conversation (e.g. only scratch folders).
    }
    try {
      if (!progress[companyId]) {
        // A lost or garbled progress file must not mean a second copy: reuse an id whose chat already holds these exact bytes.
        const existing = await findCopy(path.join(newRoot, companyId, DEFAULT_BOT_SLUG), await readFile(src))
        progress[companyId] = existing ?? newId()
        await saveProgress()
      }
      const ref = { companyId, botSlug: DEFAULT_BOT_SLUG, chatId: progress[companyId] }
      const dest = chatFile(ref, { dataDir: newRoot })
      await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })
      const tmp = `${dest}.${randomUUID()}.tmp`
      try {
        await copy(src, tmp, 1 /* COPYFILE_EXCL */)
        await chmod(tmp, 0o600)
        await link(tmp, dest)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST" || !(await readFile(dest).then(() => true, () => false))) throw e
      } finally {
        await unlink(tmp).catch(() => {})
      }
      copied.push(companyId)
    } catch {
      failed = true
    }
  }

  let entries: unknown[] = []
  try {
    const q = JSON.parse(await readFile(path.join(oldRoot, "send-later.json"), "utf-8"))
    if (Array.isArray(q?.entries)) entries = q.entries
  } catch {
    // No old queue.
  }
  const moved: QueuedSend[] = []
  for (const e of entries as Record<string, string>[]) {
    if (e && typeof e.companyId === "string" && typeof e.turnId === "string" && progress[e.companyId] && copied.includes(e.companyId) && !state.merged.includes(e.turnId)) {
      moved.push({ companyId: e.companyId, botSlug: DEFAULT_BOT_SLUG, chatId: progress[e.companyId], turnId: e.turnId, sendAt: e.sendAt, label: e.label, queuedAt: e.queuedAt })
    }
  }
  // Merged on every run for the companies that copied, so one permanently failing company never holds the others' sends.
  // ponytail: an entry taken for sending whose answer turn was never saved (crash) can be re-merged here and sent once more.
  if (moved.length) {
    // Recorded only AFTER the merge landed: a lock timeout records nothing and the next launch retries.
    // ponytail: a crash between merge and record re-merges next launch; a still-queued entry is deduped, a fired one is skipped by send-later's answered-turn guard, only one cancelled inside that window could return.
    if (!(await (deps.merge ?? mergeQueuedSends)(moved, { dataDir: newRoot }))) return null
    state.merged.push(...moved.map((m) => m.turnId))
    await saveProgress()
  }
  if (failed) return null

  await mkdir(path.dirname(deps.markerPath), { recursive: true })
  const tmp = `${deps.markerPath}.tmp`
  await writeFile(tmp, JSON.stringify({ migratedAt: new Date().toISOString(), copied }))
  await rename(tmp, deps.markerPath)
  return { copied }
}
