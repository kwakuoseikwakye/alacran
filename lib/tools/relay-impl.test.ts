import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { clearComposioCache } from "@/lib/composio/catalog"
import type { FetchFn } from "@/lib/composio/client"
import { saveComposioKeyImpl, setComposioEnabledImpl, updateComposioSettings } from "@/lib/composio/settings-impl"
import { capText, handleRelay, NOT_IN_CHAT, RESULT_CAP } from "./relay-impl"
import { checkRelayToken, issueRelayToken, relayUrl } from "./relay-tokens"
import { refuseNonLoopbackHost } from "@/lib/http/local-request"

// The pass needs a real server port; never depend on the developer's own shell.
beforeEach(() => void vi.stubEnv("PORT", "4319"))

const KEY = "ak_SECRET_relay_key_987654"
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const TOOLS = {
  items: [
    { slug: "GMAIL_FETCH_EMAILS", name: "Fetch", description: "Fetch mail", toolkit: { slug: "gmail", name: "Gmail" }, input_parameters: { type: "object", properties: { q: { type: "string" } } }, version: "v1", tags: ["readOnlyHint"] },
    { slug: "GMAIL_SEND_EMAIL", name: "Send", description: "Send", toolkit: { slug: "gmail", name: "Gmail" }, input_parameters: { type: "object" }, version: "v1", tags: ["createHint"] },
  ],
}
const SLACK = { items: [{ slug: "SLACK_LIST_CHANNELS", name: "List", description: "", toolkit: { slug: "slack", name: "Slack" }, input_parameters: {}, version: "v1", tags: ["readOnlyHint"] }] }

let file: string
let executed: Array<{ slug: string; body: unknown }>
let result: unknown
const fetch = vi.fn<FetchFn>(async (input, init = {}) => {
  const url = new URL(input)
  if (url.pathname.endsWith("/tools")) return json(url.searchParams.get("toolkit_slug") === "slack" ? SLACK : TOOLS)
  const m = url.pathname.match(/\/tools\/execute\/(.+)$/)
  if (m) {
    executed.push({ slug: m[1], body: JSON.parse(String(init.body)) })
    return json({ data: result, error: null, successful: true })
  }
  return json({}, 404)
})

beforeEach(async () => {
  file = path.join(mkdtempSync(path.join(tmpdir(), "relay-")), "composio.json")
  clearComposioCache()
  executed = []
  result = { messages: ["hi"] }
  fetch.mockClear()
  await saveComposioKeyImpl(KEY, file)
  await setComposioEnabledImpl(true, file)
  await updateComposioSettings((s) => ({ ...s, accounts: { gmail: [{ id: "ca_1", label: "" }], slack: [{ id: "ca_s", label: "" }] } }), file)
})

/** A real pass for gmail only, naming its one read tool. */
function pass(ttlMs = 60_000) {
  return issueRelayToken({ companyId: "acme", toolkits: ["gmail"], readTools: { gmail: ["GMAIL_FETCH_EMAILS"] }, ttlMs })!
}
const rpc = (method: string, params?: unknown, id: unknown = 1) => ({ jsonrpc: "2.0", id, method, params })
const deps = () => ({ fetch, settingsPath: file })

describe("relay passes", () => {
  it("issue names mcp tools, check finds it, revoke and expiry kill it", () => {
    const p = pass()
    expect(p.tools).toEqual(["mcp__alacran-apps__GMAIL_FETCH_EMAILS"])
    expect(p.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(checkRelayToken(p.token)?.companyId).toBe("acme")
    p.revoke()
    p.revoke()
    expect(checkRelayToken(p.token)).toBeNull()
    const old = issueRelayToken({ companyId: "a", toolkits: [], ttlMs: 10 }, () => 1000)!
    expect(checkRelayToken(old.token, 1009)).not.toBeNull()
    expect(checkRelayToken(old.token, 1010)).toBeNull()
  })
  it("the relay URL is loopback on the server's own port", () => {
    expect(relayUrl("4319")).toBe("http://127.0.0.1:4319/api/tools/relay")
    for (const bad of ["evil.com/", "", "0", "65536", "99999", "3000x"]) expect(relayUrl(bad)).toBeNull()
    expect(relayUrl("65535")).toBe("http://127.0.0.1:65535/api/tools/relay")
  })
})

describe("handleRelay", () => {
  it("401 without a pass, with a wrong one, or with an expired one", async () => {
    expect((await handleRelay(null, rpc("tools/list"), deps())).status).toBe(401)
    expect((await handleRelay("Bearer not-a-real-token-xxxxxxxx", rpc("tools/list"), deps())).status).toBe(401)
    const p = pass()
    p.revoke()
    expect((await handleRelay(`Bearer ${p.token}`, rpc("tools/list"), deps())).status).toBe(401)
    expect(fetch).not.toHaveBeenCalled()
  })
  it("initialize answers, a notification gets 202", async () => {
    const auth = `Bearer ${pass().token}`
    const init = await handleRelay(auth, rpc("initialize", { protocolVersion: "2025-06-18" }), deps())
    expect(init.body).toMatchObject({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } })
    expect(await handleRelay(auth, { jsonrpc: "2.0", method: "notifications/initialized" }, deps())).toEqual({ status: 202, body: null })
  })
  it("tools/list shows only the granted toolkit's read tools, with their schemas", async () => {
    const r = await handleRelay(`Bearer ${pass().token}`, rpc("tools/list"), deps())
    expect(r.body).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: { tools: [{ name: "GMAIL_FETCH_EMAILS", description: "Fetch mail", inputSchema: TOOLS.items[0].input_parameters }] },
    })
    expect(JSON.stringify(r)).not.toContain(KEY)
  })
  it("tools/call runs a granted read tool with the chosen account", async () => {
    const r = await handleRelay(`Bearer ${pass().token}`, rpc("tools/call", { name: "GMAIL_FETCH_EMAILS", arguments: { q: "x" } }), deps())
    expect(r.body).toMatchObject({ result: { content: [{ type: "text", text: '{"messages":["hi"]}' }] } })
    expect(executed).toEqual([{ slug: "GMAIL_FETCH_EMAILS", body: { connected_account_id: "ca_1", user_id: expect.stringMatching(/^alacran_/), arguments: { q: "x" }, version: "v1" } }])
  })
  it("a write tool, or a tool of an ungranted toolkit, is refused and nothing runs", async () => {
    const auth = `Bearer ${pass().token}`
    for (const name of ["GMAIL_SEND_EMAIL", "SLACK_LIST_CHANNELS", "constructor"]) {
      const r = await handleRelay(auth, rpc("tools/call", { name, arguments: {} }), deps())
      expect(r.body).toMatchObject({ error: { message: NOT_IN_CHAT } })
    }
    expect(executed).toEqual([])
  })
  it("a pass for a chat the person is in lists and runs the app's other tools too, and still nothing it doesn't name", async () => {
    const p = issueRelayToken({ companyId: "acme", toolkits: ["gmail"], readTools: { gmail: ["GMAIL_FETCH_EMAILS"] }, actTools: { gmail: ["GMAIL_SEND_EMAIL"] }, ttlMs: 60_000 })!
    // Only the read tool is pre-approved; sending comes to decide() first.
    expect(p.tools).toEqual(["mcp__alacran-apps__GMAIL_FETCH_EMAILS"])
    const listed = (await handleRelay(`Bearer ${p.token}`, rpc("tools/list"), deps())).body as { result: { tools: Array<{ name: string }> } }
    expect(listed.result.tools.map((t) => t.name)).toEqual(["GMAIL_FETCH_EMAILS", "GMAIL_SEND_EMAIL"])
    const r = await handleRelay(`Bearer ${p.token}`, rpc("tools/call", { name: "GMAIL_SEND_EMAIL", arguments: { to: "ama@x.com" } }), deps())
    expect(r.body).toMatchObject({ result: { content: [{ type: "text" }] } })
    expect(executed.map((e) => e.slug)).toEqual(["GMAIL_SEND_EMAIL"])
    expect((await handleRelay(`Bearer ${p.token}`, rpc("tools/call", { name: "SLACK_LIST_CHANNELS", arguments: {} }), deps())).body).toMatchObject({ error: { message: NOT_IN_CHAT } })
    expect(executed).toHaveLength(1)
  })
  it("a pass that somehow named a write tool is still refused at call time", async () => {
    const p = issueRelayToken({ companyId: "a", toolkits: ["gmail"], readTools: { gmail: ["GMAIL_SEND_EMAIL"] }, ttlMs: 60_000 })!
    const r = await handleRelay(`Bearer ${p.token}`, rpc("tools/call", { name: "GMAIL_SEND_EMAIL", arguments: {} }), deps())
    expect(r.body).toMatchObject({ error: { message: NOT_IN_CHAT } })
    expect(executed).toEqual([])
  })
  it("Composio switched off mid-run: nothing listed, nothing run", async () => {
    const auth = `Bearer ${pass().token}`
    await setComposioEnabledImpl(false, file)
    expect((await handleRelay(auth, rpc("tools/list"), deps())).body).toMatchObject({ result: { tools: [] } })
    const r = await handleRelay(auth, rpc("tools/call", { name: "GMAIL_FETCH_EMAILS" }), deps())
    expect(r.body).toMatchObject({ result: { isError: true } })
    expect(fetch).not.toHaveBeenCalled()
  })
  it("results are capped at 50 KB", async () => {
    result = { big: "x".repeat(RESULT_CAP * 2) }
    const r = await handleRelay(`Bearer ${pass().token}`, rpc("tools/call", { name: "GMAIL_FETCH_EMAILS" }), deps())
    const text = (r.body as { result: { content: Array<{ text: string }> } }).result.content[0].text
    expect(Buffer.byteLength(text)).toBeLessThan(RESULT_CAP + 100)
    expect(capText("é".repeat(10), 5)).not.toContain("�")
  })
  it("unknown methods and malformed bodies are errors, not crashes", async () => {
    const auth = `Bearer ${pass().token}`
    expect((await handleRelay(auth, rpc("resources/list"), deps())).body).toMatchObject({ error: { code: -32601 } })
    expect((await handleRelay(auth, [rpc("ping")], deps())).status).toBe(400)
    expect((await handleRelay(auth, undefined, deps())).status).toBe(400)
  })
})

describe("the relay's host gate", () => {
  it("needs no Origin (the CLI sends none) but refuses a non-loopback Host", () => {
    const req = (host: string) => new Request("http://x/api/tools/relay", { method: "POST", headers: { host } })
    expect(refuseNonLoopbackHost(req("127.0.0.1:4319"))).toBeNull()
    expect(refuseNonLoopbackHost(req("evil.com"))?.status).toBe(403)
  })
})

describe("relay pass needs a real port", () => {
  it("issues no pass (and leaves none live) when PORT isn't a valid port", () => {
    for (const port of ["", "abc", "0", "70000", "3000.5"]) {
      expect(issueRelayToken({ companyId: "a", toolkits: ["gmail"], readTools: { gmail: ["GMAIL_FETCH_EMAILS"] }, ttlMs: 60_000 }, Date.now, port)).toBeNull()
    }
    const ok = issueRelayToken({ companyId: "a", toolkits: ["gmail"], readTools: { gmail: ["GMAIL_FETCH_EMAILS"] }, ttlMs: 60_000 }, Date.now, "4319")!
    expect(ok.url).toBe("http://127.0.0.1:4319/api/tools/relay")
    ok.revoke()
  })
})
