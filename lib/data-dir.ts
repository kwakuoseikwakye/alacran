import { homedir } from "node:os"
import path from "node:path"
import { existsSync, cpSync, mkdirSync, writeFileSync } from "node:fs"

/**
 * Where this app keeps the user's own data (company registry, chats, avatars,
 * command-run state): `~/.alacran` on every platform in production.
 *
 * This MUST NOT live inside the .app bundle: an update replaces the bundle
 * wholesale. The pre-1.0 locations (`~/Library/Application Support/Alacrán`,
 * `$XDG_DATA_HOME/Alacrán`) are LEGACY: read once, copied from, never written
 * or deleted. (The accented name is deliberate history; the bundle itself is
 * `Alacran.app`, unaccented.)
 *
 * Development keeps using the repo's own .data (gitignored).
 */
export function resolveDataDirFrom(
  env: { ALACRAN_DATA_DIR?: string; NODE_ENV?: string; XDG_DATA_HOME?: string },
  cwd: string,
  home: string,
  // kept for call-site compatibility; production no longer varies by platform
  _platform: NodeJS.Platform = process.platform
): string {
  const override = env.ALACRAN_DATA_DIR?.trim()
  if (override) return override
  if (env.NODE_ENV === "production") return path.join(home, ".alacran")
  return path.join(cwd, ".data")
}

/** Pre-1.0 production data locations, to copy from once. */
export function legacyDataDirs(
  env: { XDG_DATA_HOME?: string },
  home: string,
  platform: NodeJS.Platform = process.platform
): string[] {
  if (platform === "darwin") {
    return [path.join(home, "Library", "Application Support", "Alacrán")]
  }
  const xdg = env.XDG_DATA_HOME?.trim()
  return [path.join(xdg || path.join(home, ".local", "share"), "Alacrán")]
}

/** Written in the data dir after a complete legacy copy; its presence skips every later one. */
export const LEGACY_COPIED_STAMP = ".legacy-copied"

/**
 * Copy each existing `from` dir into `to` ONCE, never overwriting
 * (`force: false`), so newer real data always wins. The stamp is written last
 * and only after every copy succeeded: without it, every launch re-copied any
 * file the app had since deleted on purpose (an approved run's `.run.json`, a
 * forgotten agent run, a removed chat). A crash mid-copy is safe to repeat.
 * Sources are left untouched. Best-effort: a failure must not stop the app.
 */
export function migrateDataDir(
  from: string[],
  to: string,
  fs: {
    exists: (p: string) => boolean
    cp: (src: string, dst: string) => void
    stamp?: (p: string) => void
  } = {
    exists: existsSync,
    cp: (src, dst) => cpSync(src, dst, { recursive: true, force: false, errorOnExist: false }),
  }
): void {
  const stampPath = path.join(to, LEGACY_COPIED_STAMP)
  if (fs.exists(stampPath)) return
  let ok = true
  for (const src of from) {
    if (src === to || !fs.exists(src)) continue
    try {
      fs.cp(src, to)
    } catch {
      // Losing the migration is recoverable; crashing on startup is not.
      ok = false
    }
  }
  if (!ok) return
  try {
    ;(fs.stamp ?? writeStamp)(stampPath)
  } catch {
    // No stamp means one more (harmless, non-overwriting) copy next launch.
  }
}

function writeStamp(p: string): void {
  mkdirSync(path.dirname(p), { recursive: true })
  writeFileSync(p, new Date().toISOString() + "\n")
}

/**
 * Copy order matters: with `force: false` the FIRST source wins, so the newer
 * app-support dir goes before the stale in-bundle `.data`.
 */
export function migrationSources(
  bundleDir: string,
  env: { XDG_DATA_HOME?: string },
  home: string,
  platform: NodeJS.Platform = process.platform
): string[] {
  return [...legacyDataDirs(env, home, platform), bundleDir]
}

/** The older in-bundle location. */
const LEGACY_DIR = path.join(process.cwd(), ".data")

export const DATA_DIR = resolveDataDirFrom(process.env, process.cwd(), homedir())

if (process.env.NODE_ENV === "production" && !process.env.ALACRAN_DATA_DIR?.trim()) {
  migrateDataDir(
    migrationSources(LEGACY_DIR, { XDG_DATA_HOME: process.env.XDG_DATA_HOME }, homedir()),
    DATA_DIR
  )
}

/** Resolve a path inside the user-data directory. */
export function dataPath(...segments: string[]): string {
  return path.join(DATA_DIR, ...segments)
}
