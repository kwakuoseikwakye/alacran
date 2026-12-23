import { readTextFile, saveTextFile } from "@/lib/file-ops"

/**
 * The files open as tabs above the chat (file-tabs.tsx), per company folder. It lives in a module, not in a component,
 * because the chat page is rebuilt on every chat switch and what someone typed in a file must outlive that.
 *
 * ponytail: kept in memory only, so unsaved text survives moving around the app but not a reload or quitting it. A
 * leave-page warning is not the fix: in the Mac shell it would silently stop the window closing. Keep drafts in app
 * data if someone loses work this way.
 */
export type OpenFile = {
  /** The file's real path, as the Files panel lists it. */
  path: string
  name: string
  /** Its path inside the company, for the bar and for `@` mentions. The name until the first read answers. */
  rel: string
  status: "loading" | "ready" | "failed"
  /** What is in the editor, and what is on disk as last read or saved. Different means unsaved changes. */
  text: string
  saved: string
  /** The fingerprint of `saved`: a save is refused when the file on disk is no longer that. */
  base: string
  saving?: boolean
  justSaved?: boolean
  /** Why it can't be saved here, said when it opens. */
  readOnly?: string
  problem?: string
  /** It changed on disk under unsaved edits: the person picks which version to keep. */
  stale?: boolean
}
export type OpenFiles = { files: OpenFile[]; active: string | null }

export const NO_FILES: OpenFiles = { files: [], active: null }
export const GONE = "This file can't be read any more. It may have been moved or deleted."

const stores = new Map<string, OpenFiles>()
const listeners = new Set<() => void>()

export const openFilesOf = (root: string): OpenFiles => stores.get(root) ?? NO_FILES
export function subscribeOpenFiles(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
function set(root: string, next: OpenFiles) {
  stores.set(root, next)
  listeners.forEach((listener) => listener())
}
const find = (root: string, path: string) => openFilesOf(root).files.find((f) => f.path === path)
function patch(root: string, path: string, change: Partial<OpenFile>) {
  const now = openFilesOf(root)
  if (now.files.some((f) => f.path === path)) set(root, { ...now, files: now.files.map((f) => (f.path === path ? { ...f, ...change } : f)) })
}
export const isDirty = (file: OpenFile) => file.status === "ready" && file.text !== file.saved

/** Show a file's tab, or the chat (null). */
export function showTab(root: string, path: string | null) {
  const now = openFilesOf(root)
  if (now.active !== path) set(root, { ...now, active: path })
}

/** Open a file as a tab and show it. A file already open is only shown: its unsaved text is never reloaded over. */
export async function openTab(root: string, path: string, name: string): Promise<void> {
  if (find(root, path)) return showTab(root, path)
  const now = openFilesOf(root)
  set(root, { files: [...now.files, { path, name, rel: name, status: "loading", text: "", saved: "", base: "" }], active: path })
  await loadTab(root, path)
}

/** Read the file from disk into its tab, replacing what is in the editor. */
export async function loadTab(root: string, path: string): Promise<void> {
  const r = await readTextFile(path).catch(() => ({ ok: false as const, message: "Couldn't open that file. Try again." }))
  if (!r.ok) return patch(root, path, { status: "failed", problem: r.message })
  patch(root, path, { status: "ready", text: r.content, saved: r.content, base: r.base, rel: r.rel, readOnly: r.readOnly, problem: undefined, stale: false, justSaved: false })
}

/**
 * Look at the file on disk again, for a tab someone is looking at. With nothing unsaved the editor follows the disk, so
 * a file the assistant is writing shows as it is written. With unsaved text the editor is left alone and the tab is
 * marked, so the person picks a version.
 * ponytail: reads the whole file each time; send the fingerprint and answer "same" if a big file makes this slow.
 */
export async function refreshTab(root: string, path: string): Promise<void> {
  const before = find(root, path)
  if (!before || before.status !== "ready" || before.saving) return
  const r = await readTextFile(path).catch(() => null)
  const file = find(root, path)
  // Typed in, saved or closed while the read was out: this answer is about an older moment, so drop it.
  if (!r || !file || file.saving || file.base !== before.base || file.text !== before.text) return
  if (!r.ok) return patch(root, path, { problem: GONE })
  if (r.base === file.base) return file.problem === GONE ? patch(root, path, { problem: undefined }) : undefined
  if (isDirty(file)) return patch(root, path, { stale: true, problem: "This file changed while you were editing it." })
  patch(root, path, { text: r.content, saved: r.content, base: r.base, readOnly: r.readOnly, problem: undefined, justSaved: false })
}

export function editTab(root: string, path: string, text: string) {
  patch(root, path, { text, justSaved: false })
}

/** Save what is in the editor. Refused, with nothing written, when the file changed on disk since it was read. */
export async function saveTab(root: string, path: string): Promise<void> {
  const file = find(root, path)
  if (!file || !isDirty(file) || file.saving || file.readOnly) return
  const sent = file.text
  patch(root, path, { saving: true, problem: undefined })
  const r = await saveTextFile(path, sent, file.base).catch(() => ({ ok: false as const, message: "Couldn't save. Try again." }))
  if (r.ok) patch(root, path, { saving: false, saved: sent, base: r.base, stale: false, justSaved: true })
  else patch(root, path, { saving: false, problem: r.message, stale: ("changed" in r && r.changed) || file.stale })
}

/** Close a tab. The one beside it is shown next, or the chat when it was the last. */
export function closeTab(root: string, path: string) {
  const now = openFilesOf(root)
  const at = now.files.findIndex((f) => f.path === path)
  if (at < 0) return
  const files = now.files.filter((f) => f.path !== path)
  set(root, { files, active: now.active === path ? (files[at - 1] ?? files[at])?.path ?? null : now.active })
}

/** Tests only: forget every open file. */
export const resetOpenFiles = () => stores.clear()
