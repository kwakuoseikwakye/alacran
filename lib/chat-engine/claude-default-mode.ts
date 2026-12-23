import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { Level } from "./types"

// Only the mode that asks is carried over, since someone chose to be asked. Every other mode (auto, acceptEdits,
// bypassPermissions) already lets Claude Code work on its own, so the chat keeps its own default, Full access (owner, 2026-12-23).
const MAP: Record<string, Level> = { default: "ask", bypassPermissions: "full-access" }

/**
 * The approval level Claude Code's own `permissions.defaultMode` implies for a company. The first settings file
 * that sets one wins (local, project, user); a mode with no level here (plan, auto, ...) gives null and
 * later files are not read, since Claude Code itself would use that file's mode. Any read or parse problem means
 * "not set". Never throws.
 */
export async function readClaudeDefaultLevel(
  rootPath: string,
  deps: { readFile?: (p: string) => Promise<string>; env?: { CLAUDE_CONFIG_DIR?: string; HOME?: string } } = {}
): Promise<Level | null> {
  const read = deps.readFile ?? ((p: string) => readFile(p, "utf8"))
  const env = deps.env ?? process.env
  const files = [
    path.join(rootPath, ".claude", "settings.local.json"),
    path.join(rootPath, ".claude", "settings.json"),
    path.join(env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), ".claude"), "settings.json"),
  ]
  for (const file of files) {
    try {
      const parsed = JSON.parse(await read(file)) as { permissions?: { defaultMode?: unknown } } | null
      const mode = parsed && typeof parsed === "object" ? parsed.permissions?.defaultMode : undefined
      if (typeof mode === "string") return Object.hasOwn(MAP, mode) ? MAP[mode] : null
    } catch {
      // not set here: next file
    }
  }
  return null
}
