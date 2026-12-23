/**
 * The ONLY file that talks to Composio, and only to `COMPOSIO_BASE`. `fetch` is always injected.
 * The key goes in the `x-api-key` header and nowhere else; no message built here ever contains it
 * (Composio's own error bodies are never read, so they can't echo it back either).
 *
 * Endpoints, REST API v3.0 (verified against the docs on 2026-11-10; v3 is "frozen and still
 * supported", v3.1 is current — https://docs.composio.dev/reference/v3.md):
 *  - GET    /toolkits?search=&limit=                     list toolkits (catalogue)
 *      https://docs.composio.dev/reference/v3/api-reference/toolkits/getToolkits
 *  - GET    /tools?toolkit_slug=&toolkit_versions=latest&limit=  list a toolkit's tools; each item has
 *      `slug`, `name`, `description`, `input_parameters`, `version`, `tags` (string[])
 *      https://docs.composio.dev/reference/v3/api-reference/tools/getTools
 *      Read-only is decided by the tool's hint tags: `readOnlyHint` and none of
 *      `createHint`/`updateHint`/`destructiveHint` (https://docs.composio.dev/docs/governance/tool-hints,
 *      https://docs.composio.dev/docs/tool-tags). Composio assigns hints "on a best-effort basis".
 *      v3.0 defaults an omitted version to the pinned `00000000_00`, hence `toolkit_versions=latest`
 *      (https://docs.composio.dev/reference/v3/api-reference/tools).
 *  - GET    /connected_accounts?user_ids=&statuses=ACTIVE&limit=&cursor=   list a user's accounts
 *      https://docs.composio.dev/reference/v3/api-reference/connected-accounts/getConnectedAccounts
 *  - GET    /auth_configs?toolkit_slug=                find the auth config a link needs
 *      https://docs.composio.dev/reference/v3/api-reference/auth-configs/getAuthConfigs
 *  - POST   /auth_configs {toolkit:{slug}, auth_config:{type:"use_composio_managed_auth"}}  when none
 *      https://docs.composio.dev/reference/v3/api-reference/auth-configs/postAuthConfigs
 *  - POST   /connected_accounts/link {auth_config_id, user_id} → {redirect_url, connected_account_id}
 *      https://docs.composio.dev/reference/v3/api-reference/connected-accounts/postConnectedAccountsLink
 *  - DELETE /connected_accounts/{nanoid}?revoke_on_delete=true  (also revokes the app's own grant upstream)
 *      https://docs.composio.dev/reference/v3/api-reference/connected-accounts/deleteConnectedAccountsByNanoid
 *  - POST   /tools/execute/{tool_slug} {connected_account_id, user_id, arguments, version} →
 *      {data, error, successful}
 *      https://docs.composio.dev/reference/v3/api-reference/tools/postToolsExecuteByToolSlug
 */

export const COMPOSIO_BASE = "https://backend.composio.dev/api/v3"
const TIMEOUT_MS = 15_000

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>
export type Fail = { ok: false; message: string }
type Result<T> = { ok: true; data: T } | Fail

export const MESSAGES = {
  401: "Composio refused the key.",
  403: "Composio says this key isn't allowed to do that.",
  429: "Composio is busy — try again in a minute.",
  network: "Couldn't reach Composio.",
  timeout: "Composio took too long to answer.",
  shape: "Composio answered in a way Alacrán doesn't understand.",
} as const

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

async function call(
  fetchFn: FetchFn,
  key: string,
  method: string,
  route: string,
  opts: { query?: Record<string, string>; body?: unknown } = {}
): Promise<Result<unknown>> {
  const url = new URL(COMPOSIO_BASE + route)
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v)
  let res: Response
  try {
    res = await fetchFn(url.toString(), {
      method,
      headers: { "x-api-key": key, Accept: "application/json", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    })
  } catch (err) {
    return { ok: false, message: err instanceof Error && err.name === "TimeoutError" ? MESSAGES.timeout : MESSAGES.network }
  }
  if (res.status === 401 || res.status === 403 || res.status === 429) return { ok: false, message: MESSAGES[res.status] }
  if (!res.ok) return { ok: false, message: `Composio couldn't do that right now (error ${res.status}).` }
  try {
    return { ok: true, data: await res.json() }
  } catch {
    return { ok: false, message: MESSAGES.shape }
  }
}

const SHAPE: Fail = { ok: false, message: MESSAGES.shape }

export type Toolkit = { slug: string; name: string; logo: string | null; description: string }

export async function listToolkits(fetchFn: FetchFn, key: string, search: string): Promise<Result<Toolkit[]>> {
  const query: Record<string, string> = { limit: "50", sort_by: "usage" }
  if (search) query.search = search.slice(0, 100)
  const r = await call(fetchFn, key, "GET", "/toolkits", { query })
  if (!r.ok) return r
  if (!isObj(r.data) || !Array.isArray(r.data.items)) return SHAPE
  const out: Toolkit[] = []
  for (const it of r.data.items) {
    if (!isObj(it) || typeof it.slug !== "string" || typeof it.name !== "string") continue
    const meta = isObj(it.meta) ? it.meta : {}
    const logo = typeof meta.logo === "string" && meta.logo.startsWith("https://") ? meta.logo : null
    out.push({ slug: it.slug, name: it.name, logo, description: typeof meta.description === "string" ? meta.description.slice(0, 200) : "" })
  }
  return { ok: true, data: out }
}

export type ComposioTool = { slug: string; name: string; description: string; inputSchema: Record<string, unknown>; version: string; read: boolean }

const WRITE_HINTS = ["createHint", "updateHint", "destructiveHint"]
/** Fail closed: read only when Composio marks it read-only AND nothing marks it as changing anything. */
export const isReadOnlyTags = (tags: unknown): boolean =>
  Array.isArray(tags) && tags.includes("readOnlyHint") && !tags.some((t) => WRITE_HINTS.includes(t))

export async function listToolkitTools(fetchFn: FetchFn, key: string, toolkit: string): Promise<Result<{ name: string; tools: ComposioTool[] }>> {
  const r = await call(fetchFn, key, "GET", "/tools", { query: { toolkit_slug: toolkit, toolkit_versions: "latest", limit: "1000" } })
  if (!r.ok) return r
  if (!isObj(r.data) || !Array.isArray(r.data.items)) return SHAPE
  let name = toolkit
  const tools: ComposioTool[] = []
  for (const it of r.data.items) {
    if (!isObj(it) || typeof it.slug !== "string" || !/^[A-Za-z0-9_.-]{1,128}$/.test(it.slug)) continue
    // Fail closed: a tool that doesn't say it belongs to the toolkit asked for is not this toolkit's.
    if (!isObj(it.toolkit) || it.toolkit.slug !== toolkit) continue
    if (isObj(it.toolkit) && typeof it.toolkit.name === "string") name = it.toolkit.name
    tools.push({
      slug: it.slug,
      name: typeof it.name === "string" ? it.name : it.slug,
      description: typeof it.description === "string" ? it.description.slice(0, 1000) : "",
      inputSchema: isObj(it.input_parameters) ? it.input_parameters : { type: "object" },
      version: typeof it.version === "string" ? it.version : "latest",
      read: isReadOnlyTags(it.tags),
    })
  }
  return { ok: true, data: { name, tools } }
}

export type RemoteAccount = { id: string; toolkit: string }

export async function listConnectedAccounts(fetchFn: FetchFn, key: string, userId: string): Promise<Result<RemoteAccount[]>> {
  const out: RemoteAccount[] = []
  let cursor = ""
  // ponytail: 10 pages of 100; nobody connects 1000 accounts by hand.
  for (let page = 0; page < 10; page++) {
    const query: Record<string, string> = { user_ids: userId, statuses: "ACTIVE", limit: "100" }
    if (cursor) query.cursor = cursor
    const r = await call(fetchFn, key, "GET", "/connected_accounts", { query })
    if (!r.ok) return r
    if (!isObj(r.data) || !Array.isArray(r.data.items)) return SHAPE
    for (const it of r.data.items) {
      if (!isObj(it) || typeof it.id !== "string" || !isObj(it.toolkit) || typeof it.toolkit.slug !== "string") continue
      if (it.status !== undefined && it.status !== "ACTIVE") continue
      out.push({ id: it.id, toolkit: it.toolkit.slug })
    }
    const next = r.data.next_cursor
    if (typeof next !== "string" || !next || next === cursor) break
    cursor = next
  }
  return { ok: true, data: out }
}

/**
 * The sign-in for this toolkit: Composio's own when there is one, else the developer app the person added to their
 * Composio account (X and Threads have no Composio sign-in of their own), else create Composio's.
 */
export async function createConnectLink(fetchFn: FetchFn, key: string, userId: string, toolkit: string): Promise<Result<{ url: string; accountId: string | null }>> {
  const list = await call(fetchFn, key, "GET", "/auth_configs", { query: { toolkit_slug: toolkit } })
  if (!list.ok) return list
  if (!isObj(list.data) || !Array.isArray(list.data.items)) return SHAPE
  const usable = list.data.items.filter(
    (it): it is { id: string; is_composio_managed?: unknown } =>
      isObj(it) && typeof it.id === "string" && it.status !== "DISABLED" && (!isObj(it.toolkit) || it.toolkit.slug === toolkit)
  )
  let authConfigId = (usable.find((it) => it.is_composio_managed === true) ?? usable[0])?.id
  if (!authConfigId) {
    const made = await call(fetchFn, key, "POST", "/auth_configs", { body: { toolkit: { slug: toolkit }, auth_config: { type: "use_composio_managed_auth" } } })
    if (!made.ok) return made
    if (!isObj(made.data) || !isObj(made.data.auth_config) || typeof made.data.auth_config.id !== "string") return SHAPE
    authConfigId = made.data.auth_config.id
  }
  const link = await call(fetchFn, key, "POST", "/connected_accounts/link", { body: { auth_config_id: authConfigId, user_id: userId } })
  if (!link.ok) return link
  if (!isObj(link.data) || typeof link.data.redirect_url !== "string") return SHAPE
  let parsed: URL
  try {
    parsed = new URL(link.data.redirect_url)
  } catch {
    return SHAPE
  }
  // Opened in the user's browser, never fetched here — and only ever an https page.
  if (parsed.protocol !== "https:") return { ok: false, message: "Composio sent a sign-in link that isn't secure, so it wasn't opened." }
  const accountId = typeof link.data.connected_account_id === "string" ? link.data.connected_account_id : null
  return { ok: true, data: { url: parsed.toString(), accountId } }
}

export async function deleteConnectedAccount(fetchFn: FetchFn, key: string, id: string): Promise<Result<null>> {
  // Documented for v3: also revokes the account's upstream credentials (a background job on Composio's side).
  const r = await call(fetchFn, key, "DELETE", `/connected_accounts/${encodeURIComponent(id)}`, { query: { revoke_on_delete: "true" } })
  return r.ok ? { ok: true, data: null } : r
}

/** Runs one tool. A tool's own failure (`successful: false`) is a result, not a transport error. */
export async function executeTool(
  fetchFn: FetchFn,
  key: string,
  input: { slug: string; userId: string; accountId: string; version: string; arguments: Record<string, unknown> }
): Promise<Result<{ successful: boolean; text: string }>> {
  const r = await call(fetchFn, key, "POST", `/tools/execute/${encodeURIComponent(input.slug)}`, {
    body: { connected_account_id: input.accountId, user_id: input.userId, arguments: input.arguments, version: input.version },
  })
  if (!r.ok) return r
  if (!isObj(r.data) || typeof r.data.successful !== "boolean") return SHAPE
  const text = r.data.successful ? JSON.stringify(r.data.data ?? null) : typeof r.data.error === "string" ? r.data.error : "The app said it couldn't do that."
  return { ok: true, data: { successful: r.data.successful, text } }
}
