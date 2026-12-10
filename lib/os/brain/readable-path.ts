import { typeOfPath } from "./memory-graph"

const SKILL_MD = /^\.(claude|agents)\/(?:[^/]+\/)*[^/]+\.md$/

/**
 * Whether a committed company file may be shown read-only: the brain's note
 * viewer and the chat's source chips both ask this before any git call.
 *
 * Every check runs before git does. The path ends up inside a `HEAD:./<path>`
 * argv token, so it must be a plain relative path that cannot climb out of the
 * company tree, cannot be read as an option, and is one of the file kinds the
 * memory map actually shows.
 */
export function isReadablePath(p: string): boolean {
  if (!p || p.startsWith("/") || p.startsWith("-") || p.includes("\\")) return false
  // `*`, `?` and `[` are allowed: a `HEAD:<path>` object name is read literally, never as a pattern,
  // and real note names use them ("[draft] plan.md"). No pathspec follows the `--`.
  if (/[\x00-\x1f\x7f]/.test(p)) return false
  if (p.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) return false
  return typeOfPath(p) !== null || SKILL_MD.test(p)
}
