import { readFile, rm, stat } from "node:fs/promises"
import path from "node:path"
import type { RunChange } from "@/lib/agent-runs/landing"
import { listIgnoredFiles } from "@/lib/agent-runs/landing"
import { removeRunWorktree } from "@/lib/agent-runs/worktree"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import type { ExecFileFn } from "@/lib/git-commit-file"
import { chatsRoot, isChatRef, type ChatRef, type ConversationDeps } from "./conversation"

/**
 * A chat can work in its own copy of the company's files (owner, 2026-12-25: "run several tasks side by side"), so
 * two chats changing the same file at once can't undo each other. The copy is a git worktree on its own branch, in
 * app data, never in the company folder; nothing in it reaches the company until the person presses Keep
 * (own-copy-impl.ts). This file only reads and removes; the chat engine and Clear/Delete use it too.
 *
 * The record says where the copy is. It fails closed: a record that can't be read, or a copy whose folder is gone,
 * is an error the person sees, never a quiet return to the company's own folder.
 */
export type OwnCopy = {
  v: 1
  /** Names both the folder and the branch, so a leftover of either never blocks a new copy. */
  id: string
  /** Where git keeps this worktree, recorded at the start: the copy's own `.git` file can be rewritten by the agent. */
  gitDir: string
  /** The company's commit it was copied from. */
  baseSha: string
}

export const UNKEPT = "This chat's own copy of the files has changes you haven't kept. Keep or discard them first."
const BROKEN = "This chat's own copy of the files can't be read, so nothing was started. Discard it at the top of the chat to work in the company's folder again."

const copiesDir = (ref: ChatRef, deps: ConversationDeps) => {
  if (!isChatRef(ref)) throw new Error("Not a chat this app keeps.")
  return path.join(chatsRoot(deps), ref.companyId, "copies")
}
const recordFile = (ref: ChatRef, deps: ConversationDeps) => path.join(copiesDir(ref, deps), `${ref.chatId}.json`)
export const copyFolder = (ref: ChatRef, id: string, deps: ConversationDeps = {}) => path.join(copiesDir(ref, deps), id)
export const copyBranch = (copy: Pick<OwnCopy, "id">) => `alacran/chat/${copy.id}`
const COPY_ID = /^[a-f0-9]{8}$/

export const hasOwnCopy = (ref: ChatRef, deps: ConversationDeps = {}): Promise<boolean> => (isChatRef(ref) ? stat(recordFile(ref, deps)).then(() => true, () => false) : Promise.resolve(false))

export async function readOwnCopy(ref: ChatRef, deps: ConversationDeps = {}): Promise<OwnCopy | null> {
  let raw: string
  try {
    raw = await readFile(recordFile(ref, deps), "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null
    throw new Error(BROKEN)
  }
  try {
    const c = JSON.parse(raw) as OwnCopy
    if (c.v === 1 && COPY_ID.test(c.id) && typeof c.gitDir === "string" && path.isAbsolute(c.gitDir) && /^[a-f0-9]{40,64}$/.test(c.baseSha)) return c
  } catch {
    // Refused below.
  }
  throw new Error(BROKEN)
}

export const writeOwnCopy = (ref: ChatRef, copy: OwnCopy, deps: ConversationDeps) => writeJsonAtomic(recordFile(ref, deps), copy)

/** Where this chat's agent works: its copy's folder, or null for the company's own. Throws when the copy can't be used. */
export async function copyFolderFor(ref: ChatRef, deps: ConversationDeps = {}): Promise<string | null> {
  const copy = await readOwnCopy(ref, deps)
  if (!copy) return null
  const folder = copyFolder(ref, copy.id, deps)
  // The folder's own `.git` file: an empty folder in its place is not the copy.
  if (!(await stat(path.join(folder, ".git")).then(() => true, () => false))) throw new Error(BROKEN)
  return folder
}

/** git on the copy by the recorded path, writing nothing, with nothing the agent could have written allowed to run. */
const readGit = (copy: OwnCopy, folder: string) => ["--no-optional-locks", "--git-dir", copy.gitDir, "--work-tree", folder, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"]

/** The company commit the copy's work is measured from: the newest one both have, so what it merged in isn't counted as its own. */
export async function copyBase(root: string, copy: OwnCopy, exec: ExecFileFn): Promise<string> {
  return (await exec("git", ["-C", root, "merge-base", "HEAD", copyBranch(copy)])).stdout.trim()
}

/** What the copy changes, saved on its branch or not, and what it made that git ignores. */
export async function copyChanges(ref: ChatRef, copy: OwnCopy, root: string, exec: ExecFileFn, deps: ConversationDeps = {}): Promise<{ files: RunChange[]; ignored: string[] }> {
  const folder = copyFolder(ref, copy.id, deps)
  const git = readGit(copy, folder)
  const base = await copyBase(root, copy, exec)
  const [changed, fresh, ignored] = await Promise.all([
    exec("git", [...git, "diff", "-z", "--name-status", "--no-renames", "--no-ext-diff", base]),
    exec("git", [...git, "-C", folder, "ls-files", "-z", "--others", "--exclude-standard"]),
    listIgnoredFiles({ gitDir: copy.gitDir, worktreePath: folder }, exec),
  ])
  const files: RunChange[] = fresh.stdout.split("\0").filter(Boolean).map((p) => ({ status: "A", path: p }))
  const parts = changed.stdout.split("\0").filter(Boolean)
  for (let i = 0; i + 1 < parts.length; i += 2) files.push({ status: parts[i][0] as RunChange["status"], path: parts[i + 1] })
  return { files: files.sort((a, b) => a.path.localeCompare(b.path)), ignored }
}

/** The copy, its branch and its record go. The branch and folder are best-effort: a leftover blocks nothing. */
export async function removeCopy(ref: ChatRef, copy: OwnCopy | null, root: string, exec: ExecFileFn, deps: ConversationDeps = {}): Promise<void> {
  if (copy) await removeRunWorktree(root, copyFolder(ref, copy.id, deps), copyBranch(copy), exec)
  await rm(recordFile(ref, deps), { force: true })
}
