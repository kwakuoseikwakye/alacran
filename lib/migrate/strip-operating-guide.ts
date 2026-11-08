import { access, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { commitFile } from "../git-commit-file"
import type { ExecFileFn } from "../terminal-launch-command"
import { GitTimeoutError } from "./git-exec"

// Copied from the deleted lib/guide/markers.ts: the start line carries more text after the prefix.
const START_PREFIX = "<!-- alacran:operating-guide:start"
const END_MARKER = "<!-- alacran:operating-guide:end -->"

// `busy` and `commit-failed` are temporary: the company is tried again on a later launch.
export type StripResult = "stripped" | "absent" | "dirty" | "unreadable" | "busy" | "commit-failed"

/** A git operation another process is in the middle of: committing now would fail or interfere. */
const GIT_BUSY = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "index.lock"]
const exists = (p: string) => access(p).then(() => true, () => false)

/**
 * 1.0: the app no longer writes into a company's AGENTS.md, so remove the block
 * older versions appended. Never throws; any doubt leaves the file alone, and a
 * failed commit puts back the exact original bytes, so the user's repo is never
 * left with an uncommitted edit of ours.
 */
export async function stripOperatingGuide(
  root: string,
  exec: ExecFileFn,
  lockHeld: () => Promise<boolean> = async () => false
): Promise<StripResult> {
  try {
    const file = path.join(root, "AGENTS.md")
    let text: string
    try {
      text = await readFile(file, "utf-8")
    } catch (err) {
      return (err as NodeJS.ErrnoException)?.code === "ENOENT" ? "absent" : "unreadable"
    }
    const lines = text.split("\n")
    const start = lines.findIndex((l) => l.startsWith(START_PREFIX))
    if (start < 0) return "absent"
    const end = lines.findIndex((l, i) => i > start && l.trim() === END_MARKER)
    if (end < 0) return "unreadable"
    if (await lockHeld()) return "busy"
    for (const name of GIT_BUSY) if (await exists(path.join(root, ".git", name))) return "busy"
    const { stdout } = await exec("git", ["-C", root, "status", "--porcelain", "--", "AGENTS.md"])
    if (stdout.trim() !== "") return "dirty"
    let from = start
    let to = end + 1
    if (from > 0 && lines[from - 1] === "") from--
    else if (lines[to] === "" && to < lines.length - 1) to++
    lines.splice(from, to - from)
    await writeFile(file, lines.join("\n"), "utf-8")
    try {
      await commitFile(root, "AGENTS.md", "chore: remove Alacrán's operating guide from AGENTS.md", exec)
    } catch (err) {
      // A rejecting hook, a lock that appeared, a timeout: put it all back.
      await writeFile(file, text, "utf-8")
      await exec("git", ["-C", root, "reset", "-q", "--", "AGENTS.md"]).catch(() => {})
      return err instanceof GitTimeoutError ? "busy" : "commit-failed"
    }
    return "stripped"
  } catch (err) {
    return err instanceof GitTimeoutError ? "busy" : "unreadable"
  }
}
