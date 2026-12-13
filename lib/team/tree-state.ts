import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { lstat, mkdir, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { isCompanyKeyFile } from "../chat-engine/policy"
import { defaultExecFile } from "../default-exec-file"
import type { ExecFileFn } from "../git-commit-file"

/** rel path → sha1 of content, or null when deleted; only paths that differ from HEAD, gitignored and key files excluded. */
export type TreeState = Map<string, string | null>

/** Reads a blob from HEAD as raw bytes (ExecFileFn is text and would corrupt binaries). Null when absent. */
export type ReadHeadBlobFn = (root: string, rel: string) => Promise<Buffer | null>

const defaultReadHeadBlob: ReadHeadBlobFn = (root, rel) =>
  new Promise((resolve) => {
    execFile(
      "git",
      ["-C", root, "show", `HEAD:${rel}`],
      { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 },
      (err, stdout) => resolve(err ? null : stdout),
    )
  })

/** Absolute path for `rel`, refusing anything that could leave `root`. */
function inside(root: string, rel: string): string {
  if (!rel || rel.includes("\0") || path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) {
    throw new Error(`Refusing path outside the company folder: ${rel}`)
  }
  return path.join(root, rel)
}

const SYMLINK = "symlink:"

/** True when the nearest existing parent of `abs` resolves outside the real root. */
async function parentEscapes(root: string, abs: string): Promise<boolean> {
  const realRoot = await realpath(root)
  let dir = path.dirname(abs)
  for (;;) {
    try {
      const real = await realpath(dir)
      return real !== realRoot && !real.startsWith(realRoot + path.sep)
    } catch {
      // exists but can't be resolved (dangling or looping link): treat as escaping
      if (await lstat(dir).then(() => true, () => false)) return true
      const up = path.dirname(dir)
      if (up === dir) return true
      dir = up
    }
  }
}

/** sha1 of content; a symlink hashes its link text (never its target's content); null when missing. */
export async function hashOf(root: string, rel: string): Promise<string | null> {
  const abs = inside(root, rel)
  try {
    if (await parentEscapes(root, abs)) return `${SYMLINK}outside`
    const st = await lstat(abs)
    if (st.isSymbolicLink()) {
      return SYMLINK + createHash("sha1").update(await readlink(abs)).digest("hex")
    }
    return createHash("sha1").update(await readFile(abs)).digest("hex")
  } catch {
    return null
  }
}

export async function treeState(root: string, exec: ExecFileFn = defaultExecFile): Promise<TreeState> {
  const { stdout } = await exec("git", [
    "-C", root, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames",
  ])
  const state: TreeState = new Map()
  for (const rec of stdout.split("\0")) {
    if (rec.length < 4) continue
    const rel = rec.slice(3)
    // Key files (decide()'s own rule) are never measured: so never copied to a baseline, diffed, restored or committed.
    if (isCompanyKeyFile(rel)) continue
    state.set(rel, await hashOf(root, rel))
  }
  return state
}

export function changedBetween(a: TreeState, b: TreeState): string[] {
  const out: string[] = []
  for (const rel of new Set([...a.keys(), ...b.keys()])) {
    // absent = "as in HEAD", which is distinct from any recorded value
    const x = a.has(rel) ? a.get(rel) : "HEAD"
    const y = b.has(rel) ? b.get(rel) : "HEAD"
    if (x !== y) out.push(rel)
  }
  return out.sort()
}

export async function isGitWorkTree(root: string, exec: ExecFileFn = defaultExecFile): Promise<boolean> {
  try {
    const { stdout } = await exec("git", ["-C", root, "rev-parse", "--is-inside-work-tree"])
    return stdout.trim() === "true"
  } catch {
    return false
  }
}

export async function saveBaseline(root: string, dir: string, state: TreeState): Promise<void> {
  const entries = [...state.entries()]
  for (const [rel, hash] of entries) {
    inside(root, rel)
    if (hash === null || hash.startsWith(SYMLINK)) continue
    const dest = inside(path.join(dir, "files"), rel)
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, await readFile(inside(root, rel)))
  }
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, "state.json"), JSON.stringify(entries))
}

export const UNREADABLE = "The saved copy of the folder before the run can't be read."

async function savedState(dir: string): Promise<TreeState> {
  try {
    const raw = JSON.parse(await readFile(path.join(dir, "state.json"), "utf8"))
    if (!Array.isArray(raw)) throw new Error("bad shape")
    return new Map(raw as [string, string | null][])
  } catch {
    throw new Error(UNREADABLE)
  }
}

async function contentFrom(
  saved: TreeState, root: string, dir: string, rel: string, readHeadBlob: ReadHeadBlobFn,
): Promise<Buffer | null> {
  inside(root, rel)
  if (saved.get(rel) === null) return null // already deleted at baseline
  try {
    return await readFile(inside(path.join(dir, "files"), rel))
  } catch {
    return readHeadBlob(root, rel)
  }
}

export async function baselineContent(
  root: string,
  dir: string,
  rel: string,
  _exec: ExecFileFn = defaultExecFile,
  readHeadBlob: ReadHeadBlobFn = defaultReadHeadBlob,
): Promise<Buffer | null> {
  return contentFrom(await savedState(dir), root, dir, rel, readHeadBlob)
}

/** Returns the rels it refused to touch (a symlink, a folder, or a parent that leads outside the folder). */
export async function restoreFromBaseline(
  root: string,
  dir: string,
  rels: string[],
  _exec: ExecFileFn = defaultExecFile,
  readHeadBlob: ReadHeadBlobFn = defaultReadHeadBlob,
): Promise<string[]> {
  const saved = await savedState(dir) // before touching anything
  const refused: string[] = []
  for (const rel of rels) {
    const target = inside(root, rel)
    const wasLink = saved.get(rel)?.startsWith(SYMLINK)
    // A folder there now is someone's: never removed recursively, never written over.
    const isLinkOrDir = await lstat(target).then((s) => s.isSymbolicLink() || s.isDirectory(), () => false)
    if (wasLink || isLinkOrDir || (await parentEscapes(root, target))) {
      refused.push(rel)
      continue
    }
    const content = await contentFrom(saved, root, dir, rel, readHeadBlob)
    if (content === null) {
      await rm(target, { force: true })
    } else {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, content)
    }
  }
  return refused
}
