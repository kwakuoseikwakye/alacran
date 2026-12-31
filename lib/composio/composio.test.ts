import { mkdtempSync } from "node:fs"
import { readFile, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The real defaults (listConnectedTools, the settings page view) read dataPath(), fixed at import.
await vi.hoisted(async () => {
  const fs = await import("node:fs")
  const os = await import("node:os")
  process.env.ALACRAN_DATA_DIR = fs.mkdtempSync(`${os.tmpdir()}/composio-data-`)
})

import { COMPOSIO_BASE, MESSAGES, createConnectLink, isReadOnlyTags, listToolkits, listToolkitTools, executeTool, type FetchFn } from "./client"
import {
  clearComposioCache,
  composioConnectedTools,
  connectComposioToolkitImpl,
  disconnectComposioAccountImpl,
  executeComposioForApproval,
  refreshComposioAccountsImpl,
  runComposioTool,
  searchComposioCatalogImpl,
} from "./catalog"
import {
  chooseComposioAccountImpl,
  labelComposioAccountImpl,
  readComposioSettingsImpl,
  readComposioSettingsViewImpl,
  removeComposioKeyImpl,
  saveComposioKeyImpl,
  setComposioEnabledImpl,
  updateComposioSettings,
} from "./settings-impl"
import { listConnectedTools } from "@/lib/tools/connected"

const KEY = "ak_SECRET_test_key_123456"

type Route = (url: URL, init: RequestInit) => Response | Promise<Response>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

/** A fake Composio: only https://backend.composio.dev, checks the key header on every call. */
function fakeComposio(routes: Record<string, Route>) {
  const calls: Array<{ method: string; url: URL; body: unknown }> = []
  const fetch = vi.fn<FetchFn>(async (input, init = {}) => {
    const url = new URL(input)
    expect(url.origin + url.pathname.slice(0, 7)).toBe("https://backend.composio.dev/api/v3")
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe(KEY)
    const method = init.method ?? "GET"
    calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined })
    const route = routes[`${method} ${url.pathname.replace("/api/v3", "")}`]
    return route ? route(url, init) : json({ error: { message: "nope" } }, 404)
  })
  return { fetch, calls }
}

const TOOLS = {
  items: [
    { slug: "GMAIL_FETCH_EMAILS", name: "Fetch emails", description: "d", toolkit: { slug: "gmail", name: "Gmail" }, input_parameters: { type: "object", properties: { q: { type: "string" } } }, version: "20251027_00", tags: ["readOnlyHint"] },
    { slug: "GMAIL_SEND_EMAIL", name: "Send", description: "d", toolkit: { slug: "gmail", name: "Gmail" }, input_parameters: { type: "object" }, version: "20251027_00", tags: ["createHint"] },
    { slug: "GMAIL_MIXED", name: "Mixed", description: "d", toolkit: { slug: "gmail", name: "Gmail" }, input_parameters: {}, version: "v", tags: ["readOnlyHint", "destructiveHint"] },
  ],
}

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "composio-"))
  file = path.join(dir, "composio.json")
  clearComposioCache()
})
afterEach(() => vi.restoreAllMocks())

async function onWith(accounts: Record<string, Array<{ id: string; label: string }>> = { gmail: [{ id: "ca_1", label: "" }] }) {
  await saveComposioKeyImpl(KEY, file)
  await setComposioEnabledImpl(true, file)
  await updateComposioSettings((s) => ({ ...s, accounts }), file)
}

describe("settings", () => {
  it("is off by default, stores the key 0600, and the view carries hasKey only", async () => {
    expect(await readComposioSettingsViewImpl(file)).toEqual({ enabled: false, hasKey: false, accounts: {}, chosen: {} })
    expect((await setComposioEnabledImpl(true, file)).ok).toBe(false)
    await onWith()
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    const s = await readComposioSettingsImpl(file)
    expect(s.userId).toMatch(/^alacran_[0-9a-f-]{36}$/)
    const view = await readComposioSettingsViewImpl(file)
    expect(view).toMatchObject({ enabled: true, hasKey: true })
    expect(JSON.stringify(view)).not.toContain(KEY)
  })
  it("refuses a malformed key, and removing it switches off and forgets accounts", async () => {
    expect(await saveComposioKeyImpl("short", file)).toEqual({ ok: false, message: "That doesn't look like a Composio key." })
    await onWith()
    await removeComposioKeyImpl(file)
    expect(await readComposioSettingsViewImpl(file)).toEqual({ enabled: false, hasKey: false, accounts: {}, chosen: {} })
    expect(await readFile(file, "utf-8")).not.toContain(KEY)
  })
})

describe("off means no network at all", () => {
  it("with a key saved but switched off, nothing calls fetch", async () => {
    await saveComposioKeyImpl(KEY, file)
    await updateComposioSettings((s) => ({ ...s, accounts: { gmail: [{ id: "ca_1", label: "" }] } }), file)
    const fetch = vi.fn<FetchFn>()
    const deps = { fetch, settingsPath: file }
    expect(await composioConnectedTools(deps)).toEqual([])
    expect((await searchComposioCatalogImpl("", deps)).ok).toBe(false)
    expect((await connectComposioToolkitImpl("gmail", deps)).ok).toBe(false)
    expect((await refreshComposioAccountsImpl(deps)).ok).toBe(false)
    expect((await disconnectComposioAccountImpl("gmail", "ca_1", deps)).ok).toBe(false)
    expect((await executeComposioForApproval("gmail", "GMAIL_SEND_EMAIL", {}, deps)).ok).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
  it("the real defaults (listConnectedTools and the Preferences view) read no network on a fresh install", async () => {
    const spy = vi.spyOn(globalThis, "fetch")
    expect(await listConnectedTools("/nowhere", { readServers: async () => [], composioTools: () => composioConnectedTools() })).toEqual([])
    expect(await listConnectedTools("/nowhere")).toEqual([])
    expect((await readComposioSettingsViewImpl()).enabled).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe("client", () => {
  it("keeps 401, 403, 429, other, network, timeout and garbage distinct, and never echoes the key", async () => {
    const cases: Array<[FetchFn, string]> = [
      [async () => json({ error: { message: `bad key ${KEY}` } }, 401), MESSAGES[401]],
      [async () => json({}, 403), MESSAGES[403]],
      [async () => json({}, 429), MESSAGES[429]],
      [async () => json({}, 500), "Composio couldn't do that right now (error 500)."],
      [async () => { throw new TypeError("fetch failed") }, MESSAGES.network],
      [async () => { throw new DOMException("timed out", "TimeoutError") }, MESSAGES.timeout],
      [async () => new Response("<html>not json", { status: 200 }), MESSAGES.shape],
      [async () => json({ items: "nope" }), MESSAGES.shape],
    ]
    const seen = new Set<string>()
    for (const [fetch, message] of cases) {
      const r = await listToolkits(fetch, KEY, "")
      expect(r).toEqual({ ok: false, message })
      expect(JSON.stringify(r)).not.toContain(KEY)
      seen.add(message)
    }
    expect(seen.size).toBe(7) // both bad shapes share one
  })
  it("only ever calls the v3 base, with the key in x-api-key", async () => {
    expect(COMPOSIO_BASE).toBe("https://backend.composio.dev/api/v3")
    const { fetch } = fakeComposio({ "GET /toolkits": () => json({ items: [{ slug: "gmail", name: "Gmail", meta: { logo: "http://x/l.png", description: "Mail" } }] }) })
    const r = await listToolkits(fetch, KEY, "gm")
    expect(r).toEqual({ ok: true, data: [{ slug: "gmail", name: "Gmail", logo: null, description: "Mail" }] })
    expect(String(fetch.mock.calls[0][0])).not.toContain(KEY)
  })
  it("read-only means readOnlyHint and no write hint", () => {
    expect(isReadOnlyTags(["readOnlyHint"])).toBe(true)
    expect(isReadOnlyTags(["readOnlyHint", "destructiveHint"])).toBe(false)
    expect(isReadOnlyTags(["readOnlyHint", "updateHint"])).toBe(false)
    expect(isReadOnlyTags(["important"])).toBe(false)
    expect(isReadOnlyTags(undefined)).toBe(false)
  })
  it("a sign-in link that isn't https is refused; an existing managed auth config is reused", async () => {
    const link = (redirect_url: string) =>
      fakeComposio({
        "GET /auth_configs": () => json({ items: [{ id: "ac_1", toolkit: { slug: "gmail" } }] }),
        "POST /connected_accounts/link": () => json({ redirect_url, connected_account_id: "ca_9" }),
      })
    const bad = link("http://connect.composio.dev/x")
    expect((await createConnectLink(bad.fetch, KEY, "alacran_u", "gmail")).ok).toBe(false)
    expect((await createConnectLink(link("javascript:alert(1)").fetch, KEY, "u", "gmail")).ok).toBe(false)
    const good = link("https://connect.composio.dev/link/abc")
    expect(await createConnectLink(good.fetch, KEY, "alacran_u", "gmail")).toEqual({ ok: true, data: { url: "https://connect.composio.dev/link/abc", accountId: "ca_9" } })
    expect(good.calls[1].body).toEqual({ auth_config_id: "ac_1", user_id: "alacran_u" })
  })
  it("creates a Composio-managed auth config when there is none", async () => {
    const { fetch, calls } = fakeComposio({
      "GET /auth_configs": () => json({ items: [] }),
      "POST /auth_configs": () => json({ toolkit: { slug: "gmail" }, auth_config: { id: "ac_new" } }, 201),
      "POST /connected_accounts/link": () => json({ redirect_url: "https://c.example/x" }, 201),
    })
    expect((await createConnectLink(fetch, KEY, "u", "gmail")).ok).toBe(true)
    expect(calls[1].body).toEqual({ toolkit: { slug: "gmail" }, auth_config: { type: "use_composio_managed_auth" } })
    expect(calls[2].body).toMatchObject({ auth_config_id: "ac_new" })
  })
  it("uses the developer app the person added when Composio has no sign-in of its own, and prefers Composio's when it does", async () => {
    const run = async (items: unknown[]) => {
      const { fetch, calls } = fakeComposio({ "GET /auth_configs": () => json({ items }), "POST /connected_accounts/link": () => json({ redirect_url: "https://c.example/x" }, 201) })
      expect((await createConnectLink(fetch, KEY, "u", "twitter")).ok).toBe(true)
      return (calls[1].body as { auth_config_id: string }).auth_config_id
    }
    const own = { id: "ac_own", is_composio_managed: false, toolkit: { slug: "twitter" } }
    expect(await run([{ ...own, id: "ac_off", status: "DISABLED" }, own])).toBe("ac_own")
    expect(await run([own, { id: "ac_theirs", is_composio_managed: true, toolkit: { slug: "twitter" } }])).toBe("ac_theirs")
  })
  it("a tool's own failure is a result, with the account and version sent", async () => {
    const { fetch, calls } = fakeComposio({ "POST /tools/execute/GMAIL_FETCH_EMAILS": () => json({ data: {}, error: "no access", successful: false }) })
    const r = await executeTool(fetch, KEY, { slug: "GMAIL_FETCH_EMAILS", userId: "u", accountId: "ca_1", version: "v1", arguments: { q: "x" } })
    expect(r).toEqual({ ok: true, data: { successful: false, text: "no access" } })
    expect(calls[0].body).toEqual({ connected_account_id: "ca_1", user_id: "u", arguments: { q: "x" }, version: "v1" })
  })
})

describe("tool lists fail closed", () => {
  it("a tool that doesn't name the requested toolkit is dropped", async () => {
    const { fetch } = fakeComposio({
      "GET /tools": () =>
        json({ items: [TOOLS.items[0], { ...TOOLS.items[0], slug: "OTHER_READ", toolkit: { slug: "slack" } }, { ...TOOLS.items[0], slug: "NO_KIT", toolkit: undefined }] }),
    })
    const r = await listToolkitTools(fetch, KEY, "gmail")
    expect(r.ok && r.data.tools.map((t) => t.slug)).toEqual(["GMAIL_FETCH_EMAILS"])
  })
})

describe("account labels and choice", () => {
  it("refuse a bad app name or an unknown account and write nothing", async () => {
    await onWith({ gmail: [{ id: "ca_1", label: "" }] })
    const before = await readFile(file, "utf-8")
    for (const [slug, id] of [["../x", "ca_1"], ["gmail", "ca_nope"], ["slack", "ca_1"]]) {
      expect((await labelComposioAccountImpl(slug, id, "Work", file)).ok).toBe(false)
      expect((await chooseComposioAccountImpl(slug, id, file)).ok).toBe(false)
    }
    expect(await readFile(file, "utf-8")).toBe(before)
    expect(await labelComposioAccountImpl("gmail", "ca_1", "Work\u0007", file)).toEqual({ ok: true })
    expect((await readComposioSettingsImpl(file)).accounts.gmail).toEqual([{ id: "ca_1", label: "Work" }])
  })
})

describe("catalog when on", () => {
  it("lists a toolkit with an account as a connected tool, its read tools apart from the ones that change something, caching the list", async () => {
    await onWith()
    const { fetch } = fakeComposio({ "GET /tools": () => json(TOOLS) })
    const deps = { fetch, settingsPath: file }
    const tools = await composioConnectedTools(deps)
    expect(tools).toEqual([{ id: "composio:gmail", kind: "composio", name: "gmail", label: "Gmail", readTools: ["GMAIL_FETCH_EMAILS"], actTools: ["GMAIL_SEND_EMAIL", "GMAIL_MIXED"] }])
    await composioConnectedTools(deps)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get("toolkit_versions")).toBe("latest")
  })
  // AC19: Connected tools renders on every refresh, so it reads the cache only.
  it("cacheOnly never fetches on a cold cache (the slug stands in), and reads a warm one", async () => {
    await onWith()
    const { fetch } = fakeComposio({ "GET /tools": () => json(TOOLS) })
    const cold = await composioConnectedTools({ fetch, settingsPath: file, cacheOnly: true })
    expect(fetch).not.toHaveBeenCalled()
    expect(cold).toEqual([{ id: "composio:gmail", kind: "composio", name: "gmail", label: "gmail", readTools: [], actTools: [] }])
    await composioConnectedTools({ fetch, settingsPath: file })
    expect(fetch).toHaveBeenCalledTimes(1)
    const warm = await composioConnectedTools({ fetch, settingsPath: file, cacheOnly: true })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(warm[0].label).toBe("Gmail")
  })
  it("a failed tool list fails soft: the app shows, with nothing it can read", async () => {
    await onWith()
    const tools = await composioConnectedTools({ fetch: async () => { throw new Error("down") }, settingsPath: file })
    expect(tools).toEqual([{ id: "composio:gmail", kind: "composio", name: "gmail", label: "gmail", readTools: [], actTools: [] }])
  })
  it("approval runs with the chosen account; >1 and none chosen is refused in plain words", async () => {
    await onWith({ gmail: [{ id: "ca_1", label: "" }, { id: "ca_2", label: "work" }] })
    const { fetch, calls } = fakeComposio({
      "GET /tools": () => json(TOOLS),
      "POST /tools/execute/GMAIL_SEND_EMAIL": () => json({ data: { id: "m1" }, error: null, successful: true }),
    })
    const deps = { fetch, settingsPath: file }
    expect(await executeComposioForApproval("gmail", "GMAIL_SEND_EMAIL", { to: "a" }, deps)).toEqual({ ok: false, message: "Choose which account to use in Preferences › Connected tools." })
    await updateComposioSettings((s) => ({ ...s, chosen: { gmail: "ca_2" } }), file)
    expect(await executeComposioForApproval("gmail", "GMAIL_SEND_EMAIL", { to: "a" }, deps)).toEqual({ ok: true, result: '{"id":"m1"}' })
    expect(calls.at(-1)!.body).toMatchObject({ connected_account_id: "ca_2", arguments: { to: "a" }, version: "20251027_00" })
    expect((await executeComposioForApproval("gmail", "NOT_A_TOOL", {}, deps)).ok).toBe(false)
  })
  it("readOnly refuses a write tool before calling it", async () => {
    await onWith()
    const { fetch, calls } = fakeComposio({ "GET /tools": () => json(TOOLS) })
    const r = await runComposioTool("gmail", "GMAIL_SEND_EMAIL", {}, { readOnly: true }, { fetch, settingsPath: file })
    expect(r.ok).toBe(false)
    expect(calls.every((c) => !c.url.pathname.includes("execute"))).toBe(true)
  })
  it("refresh keeps local labels; disconnect deletes remotely and removes the local label and choice", async () => {
    await onWith({ gmail: [{ id: "ca_1", label: "Personal" }] })
    const { fetch, calls } = fakeComposio({
      "GET /connected_accounts": () => json({ items: [{ id: "ca_1", status: "ACTIVE", toolkit: { slug: "gmail" } }, { id: "ca_2", status: "ACTIVE", toolkit: { slug: "gmail" } }], next_cursor: null }),
      "DELETE /connected_accounts/ca_1": () => json({ success: true }),
    })
    const deps = { fetch, settingsPath: file }
    const r = await refreshComposioAccountsImpl(deps)
    expect(r).toEqual({ ok: true, accounts: { gmail: [{ id: "ca_1", label: "Personal" }, { id: "ca_2", label: "" }] } })
    expect(calls[0].url.searchParams.get("user_ids")).toMatch(/^alacran_/)
    await updateComposioSettings((s) => ({ ...s, chosen: { gmail: "ca_1" } }), file)
    expect(await disconnectComposioAccountImpl("gmail", "ca_1", deps)).toEqual({ ok: true })
    const del = calls.find((c) => c.method === "DELETE")!
    expect(del.url.searchParams.get("revoke_on_delete")).toBe("true")
    const s = await readComposioSettingsImpl(file)
    expect(s.accounts.gmail).toEqual([{ id: "ca_2", label: "" }])
    expect(s.chosen).toEqual({})
  })
  it("errors from every action never contain the key", async () => {
    await onWith()
    const fetch: FetchFn = async () => json({ error: { message: KEY } }, 401)
    const deps = { fetch, settingsPath: file }
    const results = [
      await searchComposioCatalogImpl("", deps),
      await connectComposioToolkitImpl("gmail", deps),
      await refreshComposioAccountsImpl(deps),
      await disconnectComposioAccountImpl("gmail", "ca_1", deps),
      await executeComposioForApproval("gmail", "GMAIL_SEND_EMAIL", {}, deps),
      await composioConnectedTools(deps),
    ]
    for (const r of results) expect(JSON.stringify(r)).not.toContain(KEY)
    expect(results[0]).toEqual({ ok: false, message: MESSAGES[401] })
  })
})

describe("a hand-edited settings file", () => {
  it("drops anything malformed and stays off", async () => {
    await writeFile(file, JSON.stringify({ enabled: true, key: "bad key with spaces", accounts: { "../x": [{ id: "a", label: "" }] } }))
    expect(await readComposioSettingsViewImpl(file)).toEqual({ enabled: false, hasKey: false, accounts: {}, chosen: {} })
  })
})
