import { isDirectory } from "./path-exists"
import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { resolveWithinAgentRoot } from "./path-guard"
import { contained } from "./os/departments/safety"
import { commitFile, type ExecFileFn } from "./git-commit-file"
import { dataPath } from "./data-dir"
import { defaultExecFile } from "./default-exec-file"
import { APP_MANAGED_MESSAGE, isSkillFolder, skillSegments } from "./resolve-known-skill"
import { isAppManagedSkillPath } from "./vendored-skills"
import { syncAgentSkills } from "./skills/sync-agent-skills"
import { committablePaths } from "./portable-skills"
import { isCompanyKeyFile } from "./chat-engine/policy"

export type FileOpResult = { ok: true; message: string; path?: string } | { ok: false; message: string }

/** One entry in a company folder, for the "All files" tree. */
export type FolderEntry = { name: string; path: string; kind: "file" | "folder" }

/**
 * Directories that are never worth showing and are expensive to walk. `.git`
 * is the repo's own plumbing and `node_modules` can be six figures of files;
 * a file manager that lists either is a file manager nobody can use.
 */
const HIDDEN = new Set([".git", "node_modules", ".next", ".DS_Store"])

/**
 * A name the user typed, for a thing that does not exist yet.
 *
 * `resolveWithinAgentRoot` realpaths its argument, so it returns null for any
 * path that isn't there — which is every path a create is about. The guard
 * therefore runs on the PARENT, which does exist, and the name is checked
 * separately. Rejecting a separator is what stops `../../etc/passwd` from
 * being a "name"; `path.basename` alone would silently accept and truncate it,
 * which is worse than refusing.
 */
function nameProblem(name: string): string | null {
  const trimmed = name.trim()
  if (!trimmed) return "Give it a name."
  if (trimmed === "." || trimmed === "..") return "That name is reserved."
  if (trimmed.includes("/") || trimmed.includes("\\")) return "A name can't contain a slash. Use Move to put it somewhere else."
  if (trimmed.includes("\0")) return "That name isn't valid."
  return null
}

/*
 * The company's skills (`.agents/skills/<skill>/`) have rules no other folder has, and they live here, in
 * the shared functions, so no screen can get round them. They are keyed on REAL paths, so a folder
 * elsewhere that links into a skill is caught too. Anything outside `.agents/skills` (and `.agents`
 * itself) behaves exactly as it always has.
 */
const NOT_IN_SKILL = "New files go inside a skill. To start one, use New skill."
const ONLY_IN_SKILL = "Only files inside one of this company's skills can be changed here."
const SAME_SKILL = "A file in a skill can only move within that same skill."
const NESTED = "A skill can't hold another skill, so nothing inside one can be called SKILL.md."
const MOVE_SKILL = "A skill's own folder stays where it is. Use Make my own copy to have it under another name."
const TOP_SKILL_MD = "SKILL.md is what makes this folder a skill, so it stays where it is. Use Remove skill to remove the whole skill."
const HOLDS_SKILL = "That folder holds a SKILL.md, so moving it would put one skill inside another."
const SKILLS_FOLDER = "That folder holds every skill, so it can't be moved or deleted here."
const isSkillMd = (name: string) => /^skill\.md$/i.test(name)

/** Whether a folder's subtree holds anything named SKILL.md (any case). Links are not followed. */
async function holdsSkillMd(dir: string): Promise<boolean> {
  const names = await readdir(dir, { recursive: true }).catch(() => [] as string[])
  return names.some((n) => isSkillMd(path.basename(n)))
}

/**
 * After a change inside a skill: regenerate each agent's copy and the manifest, and commit them with the
 * change, scoped to exactly those paths (only the ones git will accept). Best-effort, like every commit here.
 */
async function commitSkillChange(root: string, paths: string[], message: string, execFn?: ExecFileFn): Promise<void> {
  const exec = execFn ?? defaultExecFile
  const report = await syncAgentSkills(root).catch(() => null)
  const posix = paths.map((p) => p.split(path.sep).join("/"))
  const all = await committablePaths(root, [...new Set([...posix, ...(report ? [...report.written, ...report.removed] : [])])], exec)
  await commitFile(root, all, message, exec)
}

/** Where a deleted thing goes. Inside the app's own data dir, so it works the
 *  same on every platform and needs no `osascript`/`gio` spawn.
 *
 *  ponytail: the app's own trash, not the OS one — so Finder's "Put Back"
 *  doesn't apply and nothing empties it. Move to a real OS trash if someone
 *  asks; it needs a per-platform spawn that can be absent, which is exactly
 *  what this avoids. */
export function trashDir(): string {
  return dataPath("trash")
}

/**
 * Create a file or folder inside a company.
 *
 * The commit is what makes this undoable, and it is best-effort on purpose
 * (v61): `.mcp.json` and friends are commonly gitignored, and a company
 * registered from an existing directory may not be a repo at all — neither is
 * a reason to refuse to create a file.
 */
export async function createEntryImpl(
  parentPath: string,
  name: string,
  kind: "file" | "folder",
  execFn?: ExecFileFn
): Promise<FileOpResult> {
  const bad = nameProblem(name)
  if (bad) return { ok: false, message: bad }
  const trimmed = name.trim()

  const guard = await resolveWithinAgentRoot(parentPath)
  if (!guard) return { ok: false, message: "That folder isn't inside a company Alacrán manages." }
  if (!(await isDirectory(guard.realPath))) return { ok: false, message: "That isn't a folder." }

  const target = path.join(guard.realPath, trimmed)
  const place = await skillSegments(guard.agentRootPath, target)
  if (place.touches) {
    if (!place.segs || place.segs.length < 2 || !(await isSkillFolder(guard.agentRootPath, place.segs[0]))) {
      return { ok: false, message: NOT_IN_SKILL }
    }
    if (await isAppManagedSkillPath(guard.agentRootPath, target)) return { ok: false, message: APP_MANAGED_MESSAGE }
    if (isSkillMd(trimmed)) return { ok: false, message: NESTED }
  }
  try {
    await stat(target)
    return { ok: false, message: `"${trimmed}" already exists here.` }
  } catch {
    // Not there — which is what we want.
  }

  try {
    if (kind === "folder") {
      await mkdir(target)
      // git tracks files, not directories, so a bare mkdir has nothing to
      // commit. Saying "created" and leaving no trace in history would be a
      // lie the next update quietly erases.
      await writeFile(path.join(target, ".gitkeep"), "", "utf-8")
    } else {
      await writeFile(target, "", { flag: "wx" })
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }

  const relative = path.relative(guard.agentRootPath, kind === "folder" ? path.join(target, ".gitkeep") : target)
  if (place.touches) await commitSkillChange(guard.agentRootPath, [relative], `Create ${relative} via Alacrán`, execFn).catch(() => {})
  else await commitFile(guard.agentRootPath, relative, `Create ${relative} via Alacrán`, execFn).catch(() => {})
  return { ok: true, message: `Created ${trimmed}`, path: target }
}

/**
 * Rename or move — one operation, because on a filesystem they are the same
 * one. `toRelativePath` is relative to the company root, so "rename in place"
 * and "put it in docs/decisions" are the same call with a different string.
 */
export async function moveEntryImpl(
  fromPath: string,
  toRelativePath: string,
  execFn?: ExecFileFn
): Promise<FileOpResult> {
  const guard = await resolveWithinAgentRoot(fromPath)
  if (!guard) return { ok: false, message: "That isn't inside a company Alacrán manages." }

  const cleaned = toRelativePath.trim().replace(/^\/+/, "")
  if (!cleaned) return { ok: false, message: "Give it a name." }
  if (cleaned.includes("\0")) return { ok: false, message: "That name isn't valid." }

  const target = path.resolve(guard.agentRootPath, cleaned)
  // The destination does not exist yet, so it cannot be realpath'd. Containment
  // is checked on the resolved string against the already-realpath'd root, and
  // the PARENT is guarded properly below — a symlinked parent pointing outside
  // is the case the string check alone would miss.
  if (target !== guard.agentRootPath && !target.startsWith(guard.agentRootPath + path.sep)) {
    return { ok: false, message: "That would move it outside the company folder." }
  }
  const parentGuard = await resolveWithinAgentRoot(path.dirname(target))
  if (!parentGuard || parentGuard.agentRootPath !== guard.agentRootPath) {
    // A folder that isn't there yet is the person's typo or plan, not an escape: say so plainly. Only when its
    // nearest existing folder really is inside the company, or the sentence would say whether a folder outside exists.
    const missing =
      !parentGuard &&
      (await contained(guard.agentRootPath, path.dirname(target))) &&
      (await stat(path.dirname(target)).then(() => false, (err: NodeJS.ErrnoException) => err.code === "ENOENT"))
    return { ok: false, message: missing ? "That folder doesn't exist yet. Create it first." : "That destination folder isn't inside this company." }
  }
  const destination = path.join(parentGuard.realPath, path.basename(target))
  if (destination === guard.realPath) return { ok: false, message: "That's already where it is." }

  const skillProblem = await moveSkillProblem(guard.agentRootPath, guard.realPath, destination)
  if (skillProblem === undefined) {
    // Not a skill move: exactly as before.
  } else if (skillProblem !== null) {
    return { ok: false, message: skillProblem }
  }

  try {
    await stat(target)
    return { ok: false, message: "Something is already there." }
  } catch {
    /* free */
  }

  const fromRelative = path.relative(guard.agentRootPath, guard.realPath)
  try {
    await rename(guard.realPath, target)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }

  // Both paths in one commit: `git add --` stages the removal of the old and
  // the addition of the new, so history shows a move rather than a delete and
  // an unrelated create.
  const toRelative = path.relative(guard.agentRootPath, target)
  const message = `Move ${fromRelative} to ${toRelative} via Alacrán`
  if (skillProblem === null) await commitSkillChange(guard.agentRootPath, [fromRelative, toRelative], message, execFn).catch(() => {})
  else await commitFile(guard.agentRootPath, [fromRelative, toRelative], message, execFn).catch(() => {})
  return { ok: true, message: `Moved to ${toRelative}`, path: target }
}

/**
 * The skill rules for a move, by real paths: undefined when neither end touches the skills folder (an
 * ordinary move), null when it is a permitted move inside one skill, else the refusal.
 */
async function moveSkillProblem(root: string, fromReal: string, toReal: string): Promise<string | null | undefined> {
  const from = await skillSegments(root, fromReal)
  const to = await skillSegments(root, toReal)
  if (!from.touches && !to.touches) return undefined
  if (from.touches && (!from.segs || from.segs.length === 0)) return SKILLS_FOLDER
  if (!from.segs) return SAME_SKILL
  if (!(await isSkillFolder(root, from.segs[0]))) return ONLY_IN_SKILL
  if (from.segs.length === 1) return MOVE_SKILL
  if (await isAppManagedSkillPath(root, fromReal)) return APP_MANAGED_MESSAGE
  if (from.segs.length === 2 && isSkillMd(from.segs[1])) return TOP_SKILL_MD
  if (!to.segs || to.segs.length < 2 || to.segs[0] !== from.segs[0]) return SAME_SKILL
  if (isSkillMd(path.basename(toReal))) return NESTED
  if ((await isDirectory(fromReal)) && (await holdsSkillMd(fromReal))) return HOLDS_SKILL
  return null
}

/**
 * Delete — which never unlinks.
 *
 * The thing is moved into the app's trash first, so it is recoverable whatever
 * happens next, and the removal is then committed best-effort so a tracked
 * file is also recoverable from its own History. Both, rather than choosing:
 * deciding which one applies costs a `git ls-files` spawn to answer a question
 * whose wrong answer destroys the user's work.
 */
export async function deleteEntryImpl(
  targetPath: string,
  execFn?: ExecFileFn,
  trashRoot: string = trashDir(),
  stamp: string = new Date().toISOString().replace(/[:.]/g, "-")
): Promise<FileOpResult> {
  const guard = await resolveWithinAgentRoot(targetPath)
  if (!guard) return { ok: false, message: "That isn't inside a company Alacrán manages." }
  if (guard.realPath === guard.agentRootPath) {
    return { ok: false, message: "That's the company's own folder. Remove the company instead." }
  }

  const place = await skillSegments(guard.agentRootPath, guard.realPath)
  if (place.touches) {
    if (!place.segs || place.segs.length === 0) return { ok: false, message: SKILLS_FOLDER }
    if (!(await isSkillFolder(guard.agentRootPath, place.segs[0]))) return { ok: false, message: ONLY_IN_SKILL }
    if (await isAppManagedSkillPath(guard.agentRootPath, guard.realPath)) return { ok: false, message: APP_MANAGED_MESSAGE }
    if (place.segs.length === 2 && isSkillMd(place.segs[1])) return { ok: false, message: TOP_SKILL_MD }
  }

  const relative = path.relative(guard.agentRootPath, guard.realPath)
  const bin = path.join(trashRoot, `${stamp}-${path.basename(guard.realPath)}`)
  try {
    await mkdir(trashRoot, { recursive: true })
    await rename(guard.realPath, bin)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }

  if (place.touches) await commitSkillChange(guard.agentRootPath, [relative], `Delete ${relative} via Alacrán`, execFn).catch(() => {})
  else await commitFile(guard.agentRootPath, relative, `Delete ${relative} via Alacrán`, execFn).catch(() => {})
  return { ok: true, message: `Deleted ${relative}`, path: bin }
}

/**
 * One directory's contents, for the "All files" view.
 *
 * One level, on demand, rather than a recursive walk: a company holds a git
 * repo and possibly a node_modules, and the only way a tree stays cheap is by
 * never reading a folder nobody opened.
 */
export async function listFolderImpl(dirPath: string): Promise<{ entries: FolderEntry[] } | { error: string }> {
  const guard = await resolveWithinAgentRoot(dirPath)
  if (!guard) return { error: "That folder isn't inside a company Alacrán manages." }

  let raw
  try {
    raw = await readdir(guard.realPath, { withFileTypes: true })
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }

  const entries = raw
    .filter((e) => !HIDDEN.has(e.name))
    .map((e) => ({
      name: e.name,
      path: path.join(guard.realPath, e.name),
      kind: e.isDirectory() ? ("folder" as const) : ("file" as const),
    }))
    // Folders first, then by name — the order every file manager uses, and the
    // one that keeps a long list scannable.
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "folder" ? -1 : 1))

  return { entries }
}

// —— The chat's file editor (components/os/chat/file-tabs.tsx): open one text file, save it back ——

/** The most the editor opens or saves. A file past this is a data file, and a textarea is the wrong tool for it. */
export const EDIT_MAX_BYTES = 1_000_000
export const FILE_CHANGED = "This file changed since you opened it, so nothing was saved."
const NOT_TEXT = "This file isn't text, so it can't be opened here."

/** `readOnly` is why this file can be read but not saved here, said before the person types (v81), not after. */
export type OpenedFile = { ok: true; content: string; base: string; rel: string; readOnly?: string } | { ok: false; message: string }
export type SavedFile = { ok: true; message: string; base: string } | { ok: false; message: string; changed?: true }

const hashOf = (content: string) => createHash("sha256").update(content).digest("hex")

/**
 * One existing text file the person may see and change here: inside a company (real path), never a folder, git's own
 * files or a key file (`secrets/`, `.env*`: a save is also a commit, and a key must never land in one), never past the
 * size cap, and only text that survives a round trip, so a binary or non-UTF-8 file is never written back damaged.
 */
async function textFile(filePath: unknown): Promise<{ ok: true; realPath: string; root: string; rel: string; content: string } | { ok: false; message: string }> {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return { ok: false, message: "That file isn't inside a company Alacrán manages." }
  const guard = await resolveWithinAgentRoot(filePath)
  if (!guard) return { ok: false, message: "That file isn't inside a company Alacrán manages." }
  const rel = path.relative(guard.agentRootPath, guard.realPath)
  if (rel.split(path.sep).includes(".git")) return { ok: false, message: "Git's own files don't open here." }
  if (isCompanyKeyFile(rel)) return { ok: false, message: "This file holds keys, so it doesn't open here. Change it in your own editor." }
  const st = await stat(guard.realPath)
  if (!st.isFile()) return { ok: false, message: "That isn't a file." }
  if (st.size > EDIT_MAX_BYTES) return { ok: false, message: "This file is too big to open here." }
  const bytes = await readFile(guard.realPath)
  const content = bytes.toString("utf-8")
  if (content.includes("\0") || !Buffer.from(content, "utf-8").equals(bytes)) return { ok: false, message: NOT_TEXT }
  return { ok: true, realPath: guard.realPath, root: guard.agentRootPath, rel, content }
}

/** Inside `.agents/skills` the skills' own rules hold: why this file can't be saved, or null. Also says whether it is a skill's. */
async function skillRule(root: string, realPath: string): Promise<{ inSkills: boolean; problem: string | null }> {
  const place = await skillSegments(root, realPath)
  if (!place.touches) return { inSkills: false, problem: null }
  if (!place.segs || place.segs.length < 2 || !(await isSkillFolder(root, place.segs[0]))) return { inSkills: true, problem: ONLY_IN_SKILL }
  return { inSkills: true, problem: (await isAppManagedSkillPath(root, realPath)) ? APP_MANAGED_MESSAGE : null }
}

/** A file's text for the editor, with the fingerprint a later save must still match. */
export async function readTextFileImpl(filePath: unknown): Promise<OpenedFile> {
  const file = await textFile(filePath)
  if (!file.ok) return file
  const { problem } = await skillRule(file.root, file.realPath)
  return { ok: true, content: file.content, base: hashOf(file.content), rel: file.rel.split(path.sep).join("/"), ...(problem ? { readOnly: problem } : {}) }
}

/**
 * Save what the person typed over a file they opened, and commit that one file. `base` is the fingerprint of the text
 * they opened: if the file is no longer that (the assistant, or another window, changed it meanwhile) nothing is
 * written, because saving would silently undo that change. Inside `.agents/skills` the skills' own rules hold, as for
 * every other write there. The commit is best-effort, like every file operation's (v61).
 */
export async function saveTextFileImpl(filePath: unknown, content: unknown, base: unknown, execFn?: ExecFileFn): Promise<SavedFile> {
  if (typeof content !== "string" || typeof base !== "string") return { ok: false, message: "That didn't go through, so nothing was saved." }
  if (content.includes("\0")) return { ok: false, message: "That isn't text, so it can't be saved here." }
  if (Buffer.byteLength(content, "utf-8") > EDIT_MAX_BYTES) return { ok: false, message: "That is too big to save here." }
  const file = await textFile(filePath)
  if (!file.ok) return file
  if (hashOf(file.content) !== base) return { ok: false, message: FILE_CHANGED, changed: true }
  if (file.content === content) return { ok: true, message: "Nothing to save", base }

  const skill = await skillRule(file.root, file.realPath)
  if (skill.problem) return { ok: false, message: skill.problem }

  try {
    await writeFile(file.realPath, content, "utf-8")
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
  if (skill.inSkills) await commitSkillChange(file.root, [file.rel], `Edit ${file.rel} via Alacrán`, execFn).catch(() => {})
  else await commitFile(file.root, file.rel, `Edit ${file.rel} via Alacrán`, execFn).catch(() => {})
  return { ok: true, message: "Saved", base: hashOf(content) }
}
