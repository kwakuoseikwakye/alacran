import { randomUUID } from "node:crypto"
import { lstat, readFile, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { mergeRunBranch, withRootLock, type RunChange } from "@/lib/agent-runs/landing"
import { commitRunWorktree, createRunWorktree, hasUnsavedChanges, ownsRepo } from "@/lib/agent-runs/worktree"
import { refreshSession } from "@/lib/chat-engine/sessions"
import { defaultExecFile } from "@/lib/default-exec-file"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import type { ExecFileFn } from "@/lib/git-commit-file"
import { TEAM_WORKING, teamWorkingIn } from "@/lib/team/live"
import { chatFile, chatLockFile, chatTitle, ensureChatDir, isChatRef, type ChatRef } from "./conversation"
import { copyBase, copyBranch, copyChanges, copyFolder, readOwnCopy, removeCopy, writeOwnCopy, type OwnCopy } from "./own-copy"

/** Start, look at, keep and discard a chat's own copy (own-copy.ts). Each returns a sentence and never throws. */
type Company = Pick<Agent, "id" | "name" | "rootPath">
export type OwnCopyDeps = {
  /** The chats root (conversation.ts's `chatsRoot`). */
  dataDir?: string
  agents?: () => Promise<Company[]>
  exec?: ExecFileFn
  refresh?: (ref: ChatRef) => Promise<void>
}
type Fail = { ok: false; message: string }
type Done = { ok: true; message: string } | Fail

const BUSY = "I'm still answering in this chat, so nothing changed. Try again when the answer is done."
const NONE = "This chat doesn't have its own copy any more."
const MOVED = "The copy has files you haven't seen since you looked. Look at them, then try again."
const FAILED = "That didn't go through, so nothing changed. Try again."
const no = (message: string): Fail => ({ ok: false, message })
const count = (n: number) => `${n} file${n === 1 ? "" : "s"}`
const names = (files: string[]) => (files.length <= 3 ? files.join(", ") : `${files.slice(0, 3).join(", ")} and ${files.length - 3} more`)

const refOf = (companyId: unknown, chatId: unknown): ChatRef | null => (typeof companyId === "string" && typeof chatId === "string" && isChatRef({ companyId, chatId }) ? { companyId, chatId } : null)
const companyOf = async (ref: ChatRef, deps: OwnCopyDeps) => (await (deps.agents ?? getEffectiveAgents)()).find((a) => a.id === ref.companyId)

/** Runs with the chat's lock held, so no answer is being written in the copy meanwhile. */
async function withChat<T>(companyId: unknown, chatId: unknown, deps: OwnCopyDeps, fn: (ref: ChatRef, company: Company, exec: ExecFileFn) => Promise<T>): Promise<T | Fail> {
  try {
    const ref = refOf(companyId, chatId)
    if (!ref) return no("That isn't a chat Alacrán keeps.")
    const company = await companyOf(ref, deps)
    if (!company) return no("That company isn't on this computer.")
    await ensureChatDir(ref, deps)
    const lock = chatLockFile(ref, deps)
    if (!(await acquireLock(lock))) return no(BUSY)
    try {
      return await fn(ref, company, deps.exec ?? defaultExecFile)
    } finally {
      await releaseLock(lock)
    }
  } catch {
    return no(FAILED)
  }
}

/** Gives a chat its own copy, from the company's last saved version. A chat with no messages yet is made here. */
export function startOwnCopyImpl(companyId: string, chatId: string, deps: OwnCopyDeps = {}): Promise<{ ok: true; chatId: string; note?: string } | Fail> {
  return withChat(companyId, chatId, deps, async (ref, company, exec) => {
    if (await readOwnCopy(ref, deps).catch(() => true)) return no("This chat already has its own copy.")
    if (!(await ownsRepo(company.rootPath, exec))) return no("This company's folder doesn't keep its own history of changes, so a chat can't have a copy of it.")
    const id = randomUUID().slice(0, 8)
    let made: Pick<OwnCopy, "gitDir" | "baseSha">
    try {
      made = await withRootLock(company.rootPath, () => createRunWorktree(company.rootPath, copyBranch({ id }), copyFolder(ref, id, deps), exec))
    } catch {
      return no(`Couldn't make a copy of ${company.name}'s files. If nothing has ever been saved in this company, save something first.`)
    }
    const copy: OwnCopy = { v: 1, id, ...made }
    try {
      await writeOwnCopy(ref, copy, deps)
      await writeFile(chatFile(ref, deps), "", { flag: "a", mode: 0o600 })
    } catch {
      await removeCopy(ref, copy, company.rootPath, exec, deps).catch(() => {})
      return no(FAILED)
    }
    await (deps.refresh ?? refreshSession)(ref).catch(() => {})
    const unsaved = await hasUnsavedChanges(company.rootPath, exec).catch(() => false)
    return { ok: true as const, chatId: ref.chatId, ...(unsaved ? { note: `Some changes in ${company.name}'s folder aren't saved to its history yet, so they aren't in this copy.` } : {}) }
  })
}

export type OwnCopyView = { ok: true; files: RunChange[]; ignored: string[] } | Fail

/** What the copy changes. Reads only, takes no lock: it can be looked at while the chat works. */
export async function ownCopyViewImpl(companyId: string, chatId: string, deps: OwnCopyDeps = {}): Promise<OwnCopyView> {
  try {
    const ref = refOf(companyId, chatId)
    const company = ref && (await companyOf(ref, deps))
    const copy = ref && company ? await readOwnCopy(ref, deps) : null
    if (!ref || !company || !copy) return no(NONE)
    return { ok: true, ...(await copyChanges(ref, copy, company.rootPath, deps.exec ?? defaultExecFile, deps)) }
  } catch {
    return no("Couldn't read this chat's own copy.")
  }
}

const MAX_SHOWN = 200_000
export type OwnCopyDiff = { before: string; after: string; notice?: string }

/** One changed file, in the company and in the copy. Only a file the view lists, so nothing else can be read through it. */
export async function ownCopyDiffImpl(companyId: string, chatId: string, file: string, deps: OwnCopyDeps = {}): Promise<OwnCopyDiff | null> {
  try {
    const ref = refOf(companyId, chatId)
    const company = ref && (await companyOf(ref, deps))
    const copy = ref && company ? await readOwnCopy(ref, deps) : null
    if (!ref || !company || !copy) return null
    const exec = deps.exec ?? defaultExecFile
    const change = (await copyChanges(ref, copy, company.rootPath, exec, deps)).files.find((f) => f.path === file)
    if (!change) return null
    const said = (notice: string) => ({ before: "", after: "", notice })
    let before = ""
    if (change.status !== "A") {
      const at = `${await copyBase(company.rootPath, copy, exec)}:${file}`
      if (Number((await exec("git", ["-C", company.rootPath, "cat-file", "-s", at])).stdout.trim()) > MAX_SHOWN) return said("This file is too large to show here.")
      before = (await exec("git", ["-C", company.rootPath, "show", "--no-textconv", at])).stdout
    }
    let after = ""
    if (change.status !== "D") {
      const root = await realpath(copyFolder(ref, copy.id, deps))
      const full = path.join(root, file)
      const info = await lstat(full)
      // A link is shown as a link: following it would show a file from anywhere on this computer.
      if (!info.isFile() || (await realpath(full)) !== full) return said("This is a link to another file, so it isn't shown here.")
      if (info.size > MAX_SHOWN) return said("This file is too large to show here.")
      after = await readFile(full, "utf-8")
    }
    return before.includes("\0") || after.includes("\0") ? said("This file isn't text, so it can't be shown here.") : { before, after }
  } catch {
    return null
  }
}

/** A file on the list now that the person wasn't shown: they decide again, having seen it. */
const unseen = (files: RunChange[], seen: unknown) => !Array.isArray(seen) || files.some((f) => !seen.includes(f.path))
const leftOver = (ignored: string[], fate: string) => (ignored.length === 0 ? "" : ` Files it made that the company never saves (${names(ignored)}) were ${fate}.`)

/** Keep: the copy's changes go into the company as one saved change, and the chat goes back to the company's folder. */
export function keepOwnCopyImpl(companyId: string, chatId: string, seen: string[], deps: OwnCopyDeps = {}): Promise<Done> {
  return withChat(companyId, chatId, deps, async (ref, company, exec): Promise<Done> => {
    const copy = await readOwnCopy(ref, deps)
    if (!copy) return no(NONE)
    if (teamWorkingIn(company.id)) return no(TEAM_WORKING)
    const head = (await exec("git", ["--git-dir", copy.gitDir, "symbolic-ref", "-q", "HEAD"]).catch(() => ({ stdout: "" }))).stdout.trim()
    if (head !== `refs/heads/${copyBranch(copy)}`) return no("The copy was moved to a different branch, so Keep can't tell what belongs to this chat. Ask this chat to switch back to its own branch, then keep it again.")
    const { files, ignored } = await copyChanges(ref, copy, company.rootPath, exec, deps)
    if (unseen(files, seen)) return no(MOVED)
    if (files.length === 0) return no("This copy has no changes to keep.")
    const title = (await chatTitle(ref, deps)).replace(/\s+/g, " ").slice(0, 60)
    await commitRunWorktree(copyFolder(ref, copy.id, deps), copy.gitDir, copy.baseSha, title, exec)
    const merged = await withRootLock(company.rootPath, () => mergeRunBranch(company.rootPath, { branch: copyBranch(copy), title, baseSha: copy.baseSha, what: "chat" }, exec))
    if (!merged.ok) {
      if (merged.reason === "conflict") return no(`${company.name} has changed in the same place since this copy was made (${names(merged.files)}), so nothing was kept. Ask this chat to merge the company's latest version into its copy, then keep it again.`)
      if (merged.reason === "unsaved") return no(`You have unsaved edits to ${names(merged.files)}. Save or undo them, then keep this again.`)
      if (merged.reason === "moved") return no(`${company.name}'s folder is on a different branch from the one this copy was made from, so nothing was kept.`)
      return no(`Couldn't keep it: ${merged.detail || "git refused."}`)
    }
    // Its agent is closed before the folder it stands in goes.
    await (deps.refresh ?? refreshSession)(ref).catch(() => {})
    await removeCopy(ref, copy, company.rootPath, exec, deps)
    return { ok: true, message: `Kept. ${count(files.length)} from this chat ${files.length === 1 ? "is" : "are"} now in ${company.name}.${leftOver(ignored, "not kept")}` }
  })
}

/**
 * Discard: the copy goes, and the company stays as it is. When what is in it can't be read, nobody can say what would be
 * lost, so only the record goes: the chat works in the company again, and the folder and branch stay where they are.
 */
export function discardOwnCopyImpl(companyId: string, chatId: string, seen: string[], deps: OwnCopyDeps = {}): Promise<Done> {
  return withChat(companyId, chatId, deps, async (ref, company, exec): Promise<Done> => {
    const copy = await readOwnCopy(ref, deps).catch(() => null)
    const now = copy ? await copyChanges(ref, copy, company.rootPath, exec, deps).catch(() => null) : null
    if (now && unseen(now.files, seen)) return no(MOVED)
    await (deps.refresh ?? refreshSession)(ref).catch(() => {})
    await removeCopy(ref, now ? copy : null, company.rootPath, exec, deps)
    return { ok: true, message: `This chat works in ${company.name}'s own folder again.${now?.files.length ? ` ${count(now.files.length)} discarded.` : ""}` }
  })
}
