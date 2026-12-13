import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { defaultExecFile } from "../default-exec-file"
import type { ExecFileFn } from "../git-commit-file"

/** rel path → sha1 of content, or null when deleted; only paths that differ from HEAD, gitignored excluded. */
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

export async function hashOf(root: string, rel: string): Promise<string | null> {
  try {
    const buf = await readFile(inside(root, rel))
    return createHash("sha1").update(buf).digest("hex")
  } catch (e) {
    if ((e as Error).message.startsWith("Refusing")) throw e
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
    if (hash === null) continue
    const dest = inside(path.join(dir, "files"), rel)
    await mkdir(path.dirname(dest), { recursive: true })
    await writeFile(dest, await readFile(inside(root, rel)))
  }
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, "state.json"), JSON.stringify(entries))
}

async function savedState(dir: string): Promise<TreeState> {
  try {
    const raw = JSON.parse(await readFile(path.join(dir, "state.json"), "utf8")) as [string, string | null][]
    return new Map(raw)
  } catch {
    return new Map()
  }
}

export async function baselineContent(
  root: string,
  dir: string,
  rel: string,
  _exec: ExecFileFn = defaultExecFile,
  readHeadBlob: ReadHeadBlobFn = defaultReadHeadBlob,
): Promise<Buffer | null> {
  inside(root, rel)
  const saved = await savedState(dir)
  if (saved.get(rel) === null) return null // already deleted at baseline
  try {
    return await readFile(inside(path.join(dir, "files"), rel))
  } catch {
    return readHeadBlob(root, rel)
  }
}

export async function restoreFromBaseline(
  root: string,
  dir: string,
  rels: string[],
  exec: ExecFileFn = defaultExecFile,
  readHeadBlob: ReadHeadBlobFn = defaultReadHeadBlob,
): Promise<void> {
  for (const rel of rels) {
    const target = inside(root, rel)
    const content = await baselineContent(root, dir, rel, exec, readHeadBlob)
    if (content === null) {
      await rm(target, { force: true })
    } else {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, content)
    }
  }
}
