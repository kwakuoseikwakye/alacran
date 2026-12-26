import { randomBytes, timingSafeEqual } from "node:crypto"
import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import { dataPath } from "@/lib/data-dir"
import { ensureLauncher, removeLauncher, type LauncherDeps } from "@/lib/launcher"
import { resolveTemplatesDir } from "@/lib/template-paths"
import { relayUrl } from "@/lib/tools/relay-tokens"
import { SCRIPT_COMMAND } from "./command"

/**
 * "Scripts can open chats" (Preferences, Advanced), off by default. On is one owner-only file holding this app's
 * local address and a random key, plus the `alacran-chat` command that reads it; off is neither. The key is made
 * again at every launch, so a copied one stops working, and the command reads the file each time it runs.
 */
/** Its own word, because `bashFloorDenies` refuses any chat command whose text names it. */
export const scriptKeyFile = () => dataPath("script-key.json")

export type AccessDeps = { file?: string; port?: string; launcher?: LauncherDeps }

const KEY = /^[A-Za-z0-9_-]{43}$/

async function savedKey(deps: AccessDeps): Promise<string | null> {
  try {
    const { key } = JSON.parse(await readFile(deps.file ?? scriptKeyFile(), "utf-8")) as { key?: unknown }
    return typeof key === "string" && KEY.test(key) ? key : null
  } catch {
    return null
  }
}

export const scriptAccessOn = async (deps: AccessDeps = {}): Promise<boolean> => (await savedKey(deps)) !== null

export async function checkScriptKey(authorization: string | null, deps: AccessDeps = {}): Promise<boolean> {
  const key = await savedKey(deps)
  if (!key) return false
  const want = Buffer.from(`Bearer ${key}`)
  const got = Buffer.from(authorization ?? "")
  return got.length === want.length && timingSafeEqual(got, want)
}

export async function setScriptAccessImpl(on: boolean, deps: AccessDeps = {}): Promise<{ ok: true } | { ok: false; message: string }> {
  const file = deps.file ?? scriptKeyFile()
  try {
    if (!on) {
      await rm(file, { force: true })
      await removeLauncher(SCRIPT_COMMAND, deps.launcher)
      return { ok: true }
    }
    // Null when this app can't tell its own port: guessing one could hand the key to whatever else listens there.
    const relay = relayUrl(deps.port ?? process.env.PORT)
    if (!relay) return { ok: false, message: "Alacrán couldn't tell its own address, so this stayed off. Quit it, open it again, then try once more." }
    const command = { command: SCRIPT_COMMAND, script: path.join(resolveTemplatesDir(), "tools", "chat-cli.mjs"), env: { ALACRAN_SCRIPT_KEY_FILE: file } }
    if ((await ensureLauncher(command, deps.launcher)) === "skipped") {
      return { ok: false, message: `The ${SCRIPT_COMMAND} command couldn't be put in ~/.local/bin, so this stayed off. Another program there may already have that name.` }
    }
    await writeJsonAtomic(file, { v: 1, url: new URL("/api/script", relay).href, key: randomBytes(32).toString("base64url") })
    return { ok: true }
  } catch {
    return { ok: false, message: "That couldn't be saved, so nothing changed. Try again." }
  }
}

/** Once per launch: a new key, this launch's address and this install's script. Nothing at all while it is off. */
export async function refreshScriptAccess(deps: AccessDeps = {}): Promise<void> {
  if (await scriptAccessOn(deps)) await setScriptAccessImpl(true, deps)
}
