import { homedir } from "node:os"
import path from "node:path"
import { existsSync, cpSync } from "node:fs"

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

/**
 * Copy each existing `from` dir into `to`, never overwriting (`force: false`),
 * so newer real data always wins and re-running is safe. Sources are left
 * untouched. Best-effort: a failure must not stop the app from starting.
 */
export function migrateDataDir(
  from: string[],
  to: string,
  fs: { exists: (p: string) => boolean; cp: (src: string, dst: string) => void } = {
    exists: existsSync,
    cp: (src, dst) => cpSync(src, dst, { recursive: true, force: false, errorOnExist: false }),
  }
): void {
  for (const src of from) {
    if (src === to || !fs.exists(src)) continue
    try {
      fs.cp(src, to)
    } catch {
      // Losing the migration is recoverable; crashing on startup is not.
    }
  }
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
