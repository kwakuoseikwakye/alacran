import { createHash } from "node:crypto"
import type { ConnectedTool } from "@/lib/tools/connected"
import {
  createConnectLink,
  deleteConnectedAccount,
  executeTool,
  listConnectedAccounts,
  listToolkits,
  listToolkitTools,
  type ComposioTool,
  type Fail,
  type FetchFn,
  type Toolkit,
} from "./client"
import { SOCIAL_APPS } from "./social"
import { ACCOUNT_ID, TOOLKIT_SLUG, readComposioSettingsImpl, updateComposioSettings, type ComposioAccount, type ComposioSettings } from "./settings-impl"

/** Every seam this module has. Nothing here reaches the network except through `fetch`. */
export type ComposioDeps = {
  fetch?: FetchFn
  settingsPath?: string
  now?: () => number
  /** Read the tool cache only and never go to the network: for pages that render on every refresh. */
  cacheOnly?: boolean
}

const OFF: Fail = { ok: false, message: "Composio isn't set up. Turn it on in Preferences › Connected tools." }
const CACHE_MS = 5 * 60_000

/** On, with a key — or nothing at all. Every entry point checks this before any network call. */
async function live(deps: ComposioDeps): Promise<(ComposioSettings & { key: string }) | null> {
  const s = await readComposioSettingsImpl(deps.settingsPath)
  return s.enabled && s.key ? (s as ComposioSettings & { key: string }) : null
}
const fetchOf = (deps: ComposioDeps): FetchFn => deps.fetch ?? ((input, init) => fetch(input, init))

// globalThis: Next bundles each route separately, and the relay and the pages should share one cache.
type ToolCache = Map<string, { at: number; keyTag: string; name: string; tools: ComposioTool[] }>
const g = globalThis as unknown as { __alacranComposioTools?: ToolCache }
const cache: ToolCache = (g.__alacranComposioTools ??= new Map())

/** Not the key: a cache entry made under one key is never served under another. */
const keyTag = (key: string) => createHash("sha256").update(key).digest("hex")

export function clearComposioCache(): void {
  cache.clear()
}

/**
 * A toolkit's tools, cached for five minutes (v70: force-dynamic pages call this on every render).
 * Failures are never cached.
 */
export async function toolkitTools(toolkit: string, key: string, deps: ComposioDeps): Promise<{ ok: true; name: string; tools: ComposioTool[] } | Fail> {
  const now = (deps.now ?? Date.now)()
  const hit = cache.get(toolkit)
  if (hit && hit.keyTag === keyTag(key) && now - hit.at < CACHE_MS) return { ok: true, name: hit.name, tools: hit.tools }
  // A miss is not a failure the caller should show: the row falls back to the toolkit's slug.
  if (deps.cacheOnly) return { ok: false, message: "" }
  const r = await listToolkitTools(fetchOf(deps), key, toolkit)
  if (!r.ok) return r
  cache.set(toolkit, { at: now, keyTag: keyTag(key), ...r.data })
  return { ok: true, ...r.data }
}

/** For listConnectedTools: off → [] with no fetch; a failed list → that toolkit with no read tools. Never throws. */
export async function composioConnectedTools(deps: ComposioDeps = {}): Promise<ConnectedTool[]> {
  const s = await live(deps).catch(() => null)
  if (!s) return []
  const slugs = Object.keys(s.accounts).filter((slug) => s.accounts[slug].length > 0)
  return Promise.all(
    slugs.map(async (slug): Promise<ConnectedTool> => {
      const r = await toolkitTools(slug, s.key, deps).catch(() => null)
      const slugs = (read: boolean) => (r?.ok ? r.tools.filter((t) => t.read === read).map((t) => t.slug) : [])
      const readTools = slugs(true)
      return { id: `composio:${slug}`, kind: "composio", name: slug, label: r?.ok ? r.name : (SOCIAL_APPS.find((a) => a.slug === slug)?.name ?? slug), readTools, actTools: slugs(false) }
    })
  )
}

/** Which account a toolkit runs as: the chosen one, else the only one. Ruling 7. */
export function accountFor(s: ComposioSettings, toolkit: string): { ok: true; id: string } | Fail {
  const list = s.accounts[toolkit] ?? []
  const chosen = s.chosen[toolkit]
  if (chosen && list.some((a) => a.id === chosen)) return { ok: true, id: chosen }
  if (list.length === 1) return { ok: true, id: list[0].id }
  if (list.length === 0) return { ok: false, message: "No account is connected for that app." }
  return { ok: false, message: "Choose which account to use in Preferences › Connected tools." }
}

/**
 * Runs one tool with exactly these arguments. `readOnly` refuses anything not marked read-only
 * (the relay's rule with nobody there); a chat the person is in and Approve pass false.
 */
export async function runComposioTool(
  toolkit: string,
  slug: string,
  args: Record<string, unknown>,
  opts: { readOnly: boolean },
  deps: ComposioDeps = {}
): Promise<{ ok: true; successful: boolean; text: string } | Fail> {
  const s = await live(deps)
  if (!s) return OFF
  const account = accountFor(s, toolkit)
  if (!account.ok) return account
  const listed = await toolkitTools(toolkit, s.key, deps)
  if (!listed.ok) return listed
  const tool = listed.tools.find((t) => t.slug === slug)
  if (!tool) return { ok: false, message: "That app has no tool by that name." }
  if (opts.readOnly && !tool.read) return { ok: false, message: "Not allowed in chat — ask for it to be drafted for approval" }
  const r = await executeTool(fetchOf(deps), s.key, { slug, userId: s.userId, accountId: account.id, version: tool.version, arguments: args })
  return r.ok ? { ok: true, ...r.data } : r
}

/** H4's `executeComposio`: one call, the stored arguments, result capped at 4 KB. */
export async function executeComposioForApproval(
  toolkit: string,
  name: string,
  args: Record<string, unknown>,
  deps: ComposioDeps = {}
): Promise<{ ok: true; result: string } | Fail> {
  const r = await runComposioTool(toolkit, name, args, { readOnly: false }, deps)
  if (!r.ok) return r
  const text = r.text.length > 4000 ? `${r.text.slice(0, 4000)}…` : r.text
  return r.successful ? { ok: true, result: text } : { ok: false, message: text }
}

// —— Preferences › Connected tools ——

export async function searchComposioCatalogImpl(search: unknown, deps: ComposioDeps = {}): Promise<{ ok: true; toolkits: Toolkit[] } | Fail> {
  const s = await live(deps)
  if (!s) return OFF
  const r = await listToolkits(fetchOf(deps), s.key, typeof search === "string" ? search.trim() : "")
  return r.ok ? { ok: true, toolkits: r.data } : r
}

export async function connectComposioToolkitImpl(toolkit: unknown, deps: ComposioDeps = {}): Promise<{ ok: true; url: string } | Fail> {
  if (typeof toolkit !== "string" || !TOOLKIT_SLUG.test(toolkit)) return { ok: false, message: "I can't find that app." }
  // The userId must exist (and be on disk) before Composio is told about it.
  const before = await live(deps)
  if (!before) return OFF
  const s = before.userId ? before : ((await updateComposioSettings((x) => x, deps.settingsPath)) as ComposioSettings & { key: string })
  const r = await createConnectLink(fetchOf(deps), s.key, s.userId, toolkit)
  return r.ok ? { ok: true, url: r.data.url } : r
}

/** Pulls the ACTIVE accounts from Composio into the local list, keeping local labels. */
export async function refreshComposioAccountsImpl(deps: ComposioDeps = {}): Promise<{ ok: true; accounts: Record<string, ComposioAccount[]> } | Fail> {
  const s = await live(deps)
  if (!s) return OFF
  if (!s.userId) return { ok: true, accounts: {} }
  const r = await listConnectedAccounts(fetchOf(deps), s.key, s.userId)
  if (!r.ok) return r
  const saved = await updateComposioSettings((cur) => {
    const accounts: Record<string, ComposioAccount[]> = {}
    for (const a of r.data) {
      if (!TOOLKIT_SLUG.test(a.toolkit) || !ACCOUNT_ID.test(a.id)) continue
      const label = cur.accounts[a.toolkit]?.find((x) => x.id === a.id)?.label ?? ""
      ;(accounts[a.toolkit] ??= []).push({ id: a.id, label })
    }
    return { ...cur, accounts, chosen: Object.fromEntries(Object.entries(cur.chosen).filter(([k, id]) => accounts[k]?.some((a) => a.id === id))) }
  }, deps.settingsPath)
  return { ok: true, accounts: saved.accounts }
}

export async function disconnectComposioAccountImpl(toolkit: unknown, id: unknown, deps: ComposioDeps = {}): Promise<{ ok: true } | Fail> {
  if (typeof toolkit !== "string" || typeof id !== "string") return { ok: false, message: "I can't find that account." }
  const s = await live(deps)
  if (!s) return OFF
  if (!s.accounts[toolkit]?.some((a) => a.id === id)) return { ok: false, message: "I can't find that account." }
  const r = await deleteConnectedAccount(fetchOf(deps), s.key, id)
  if (!r.ok) return r
  await updateComposioSettings((cur) => {
    const list = (cur.accounts[toolkit] ?? []).filter((a) => a.id !== id)
    const accounts = { ...cur.accounts }
    if (list.length) accounts[toolkit] = list
    else delete accounts[toolkit]
    const chosen = { ...cur.chosen }
    if (chosen[toolkit] === id) delete chosen[toolkit]
    return { ...cur, accounts, chosen }
  }, deps.settingsPath)
  return { ok: true }
}
