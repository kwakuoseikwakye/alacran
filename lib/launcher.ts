import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { shQuote } from "@/lib/company-commands/build-visible-run-script"

/**
 * A command the app puts in `~/.local/bin`, already on the PATH the packaged apps hand to every AI (COMMON_BINS). It
 * only names this machine's node and a script the app ships in `templates/tools/`, so it is rewritten whenever either
 * moves (an app update, a new location) and left alone when nothing changed. A file by that name that is not ours is
 * never overwritten and never removed.
 */
export type Launcher = { command: string; script: string; /** Set for the script; a path, never a secret. */ env?: Record<string, string> }
export type LauncherDeps = {
  binDir?: string
  node?: string
  script?: string
  read?: (file: string) => Promise<string>
  write?: (file: string, text: string) => Promise<void>
  makeDir?: (dir: string) => Promise<void>
}

const markerOf = (command: string) => `# ${command} launcher`
export const launcherFile = (command: string, deps: LauncherDeps = {}) => path.join(deps.binDir ?? path.join(os.homedir(), ".local", "bin"), command)

export async function ensureLauncher(launcher: Launcher, deps: LauncherDeps = {}): Promise<"written" | "unchanged" | "skipped"> {
  const read = deps.read ?? ((file) => readFile(file, "utf-8"))
  const write =
    deps.write ??
    (async (file, text) => {
      await writeFile(file, text, "utf-8")
      await chmod(file, 0o755)
    })
  const makeDir = deps.makeDir ?? ((dir) => mkdir(dir, { recursive: true }).then(() => undefined))
  try {
    const file = launcherFile(launcher.command, deps)
    const env = Object.entries(launcher.env ?? {}).map(([k, v]) => `export ${k}=${shQuote(v)}\n`).join("")
    const text = `#!/bin/sh\n${markerOf(launcher.command)} (written by Alacrán; rewritten when the app moves)\n${env}exec "${deps.node ?? process.execPath}" "${deps.script ?? launcher.script}" "$@"\n`
    const existing = await read(file).catch(() => null)
    if (existing === text) return "unchanged"
    if (existing !== null && !existing.includes(markerOf(launcher.command))) return "skipped"
    await makeDir(path.dirname(file))
    await write(file, text)
    return "written"
  } catch {
    return "skipped"
  }
}

/** Takes our command away again; anything else by that name stays. */
export async function removeLauncher(command: string, deps: LauncherDeps = {}): Promise<void> {
  const file = launcherFile(command, deps)
  const existing = await readFile(file, "utf-8").catch(() => null)
  if (existing?.includes(markerOf(command))) await rm(file, { force: true })
}
