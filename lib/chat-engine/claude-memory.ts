import os from "node:os"
import path from "node:path"

/** Where Claude Code keeps its own memory for a folder: every non-alphanumeric character of the path becomes "-". */
export function claudeMemoryDir(root: string, env: Record<string, string | undefined> = process.env): string {
  const base = env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(), ".claude")
  return path.join(base, "projects", root.replace(/[^a-zA-Z0-9]/g, "-"), "memory")
}
