import { randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "../data-dir"

/**
 * Composio, with the user's OWN key (`composio.json`, machine-wide). Off by default. Like the
 * ElevenLabs key in voice.json: the user's key, pasted by them, 0600, read only server-side, never
 * returned to the page (see `ComposioSettingsView`), never put in a config file, argv or env.
 * Claude Code chats are denied reading this file and its temp copies (lib/chat/answer.ts `denyReadPaths`);
 * Kiro chats list it as a denied read in their agent file (lib/executor-scope.ts `kiroChatDeniedPaths`, not
 * verified live). Codex chats are NOT denied (left as is pending an owner decision; SECURITY.md says so).
 */

export type ComposioAccount = { id: string; label: string }

export type ComposioSettings = {
  v: 1
  enabled: boolean
  key?: string
  /** Composio's user id for this machine: "alacran_<uuid>", generated once on first save. */
  userId: string
  accounts: Record<string, ComposioAccount[]>
  chosen: Record<string, string>
}

const KEY = /^[\x21-\x7e]{8,256}$/
export const TOOLKIT_SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/
export const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const USER_ID = /^alacran_[0-9a-f-]{36}$/
const LABEL_MAX = 64

export function composioSettingsPath(): string {
  return dataPath("composio.json")
}

const empty = (): ComposioSettings => ({ v: 1, enabled: false, userId: "", accounts: {}, chosen: {} })

/** Anything malformed is dropped, so nothing odd reaches a URL or a header. A missing key means off. */
export async function readComposioSettingsImpl(filePath: string = composioSettingsPath()): Promise<ComposioSettings> {
  let p: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, "utf-8"))
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty()
    p = parsed as Record<string, unknown>
  } catch {
    return empty()
  }
  const out = empty()
  if (typeof p.key === "string" && KEY.test(p.key)) out.key = p.key
  out.enabled = p.enabled === true && Boolean(out.key)
  if (typeof p.userId === "string" && USER_ID.test(p.userId)) out.userId = p.userId
  if (p.accounts && typeof p.accounts === "object") {
    for (const [slug, list] of Object.entries(p.accounts as Record<string, unknown>)) {
      if (!TOOLKIT_SLUG.test(slug) || !Array.isArray(list)) continue
      const ok = list.filter(
        (a): a is ComposioAccount => !!a && typeof a.id === "string" && ACCOUNT_ID.test(a.id) && typeof a.label === "string"
      )
      if (ok.length) out.accounts[slug] = ok.map((a) => ({ id: a.id, label: a.label.slice(0, LABEL_MAX) }))
    }
  }
  if (p.chosen && typeof p.chosen === "object") {
    for (const [slug, id] of Object.entries(p.chosen as Record<string, unknown>)) {
      if (typeof id === "string" && out.accounts[slug]?.some((a) => a.id === id)) out.chosen[slug] = id
    }
  }
  return out
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Read-modify-write, one at a time in this process (a toggle and an account refresh racing would
 * otherwise drop one). 0600 before the content lands, then an atomic rename.
 * ponytail: in-process queue only; one server process writes this file.
 */
export function updateComposioSettings(
  change: (s: ComposioSettings) => ComposioSettings,
  filePath: string = composioSettingsPath()
): Promise<ComposioSettings> {
  const run = queue.then(async () => {
    const next = change(await readComposioSettingsImpl(filePath))
    if (!next.userId) next.userId = `alacran_${randomUUID()}`
    if (!next.key) next.enabled = false
    await mkdir(path.dirname(filePath), { recursive: true })
    const tmp = `${filePath}.${randomUUID()}.tmp`
    await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 })
    await chmod(tmp, 0o600).catch(() => {})
    await rename(tmp, filePath)
    return next
  })
  queue = run.catch(() => {})
  return run
}

type Saved = { ok: true } | { ok: false; message: string }

export async function saveComposioKeyImpl(key: unknown, filePath?: string): Promise<Saved> {
  const typed = typeof key === "string" ? key.trim() : ""
  if (!KEY.test(typed)) return { ok: false, message: "That doesn't look like a Composio key." }
  // A different key may be a different Composio project: its accounts aren't these.
  await updateComposioSettings((s) => (s.key === typed ? s : { ...s, key: typed, accounts: {}, chosen: {} }), filePath)
  return { ok: true }
}

/** Forgets the key, switches Composio off, and forgets the accounts that key could see. */
export async function removeComposioKeyImpl(filePath?: string): Promise<Saved> {
  await updateComposioSettings((s) => ({ v: 1, enabled: false, userId: s.userId, accounts: {}, chosen: {} }), filePath)
  return { ok: true }
}

export async function setComposioEnabledImpl(on: unknown, filePath?: string): Promise<Saved> {
  if (on === true && !(await readComposioSettingsImpl(filePath)).key) return { ok: false, message: "Save your Composio key first." }
  await updateComposioSettings((s) => ({ ...s, enabled: on === true }), filePath)
  return { ok: true }
}

export async function labelComposioAccountImpl(slug: unknown, id: unknown, label: unknown, filePath?: string): Promise<Saved> {
  if (typeof slug !== "string" || !TOOLKIT_SLUG.test(slug) || typeof id !== "string" || typeof label !== "string") return { ok: false, message: "I can't find that account." }
  if (!(await readComposioSettingsImpl(filePath)).accounts[slug]?.some((a) => a.id === id)) return { ok: false, message: "I can't find that account." }
  const clean = label.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, LABEL_MAX)
  await updateComposioSettings((s) => {
    // Re-checked inside the write: an account removed in between is not re-created by its label.
    if (!s.accounts[slug]?.some((a) => a.id === id)) return s
    return { ...s, accounts: { ...s.accounts, [slug]: s.accounts[slug].map((a) => (a.id === id ? { ...a, label: clean } : a)) } }
  }, filePath)
  return { ok: true }
}

export async function chooseComposioAccountImpl(slug: unknown, id: unknown, filePath?: string): Promise<Saved> {
  if (typeof slug !== "string" || !TOOLKIT_SLUG.test(slug) || typeof id !== "string") return { ok: false, message: "I can't find that account." }
  const s = await readComposioSettingsImpl(filePath)
  if (!s.accounts[slug]?.some((a) => a.id === id)) return { ok: false, message: "I can't find that account." }
  await updateComposioSettings((cur) => ({ ...cur, chosen: { ...cur.chosen, [slug]: id } }), filePath)
  return { ok: true }
}

/** What the page may see: never the key, only whether one is saved. */
export type ComposioSettingsView = {
  enabled: boolean
  hasKey: boolean
  accounts: Record<string, ComposioAccount[]>
  chosen: Record<string, string>
}

export async function readComposioSettingsViewImpl(filePath?: string): Promise<ComposioSettingsView> {
  const { enabled, key, accounts, chosen } = await readComposioSettingsImpl(filePath)
  return { enabled, hasKey: Boolean(key), accounts, chosen }
}
