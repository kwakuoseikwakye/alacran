import { readComposioSettingsImpl } from "@/lib/composio/settings-impl"
import { runComposioTool, toolkitTools, type ComposioDeps } from "@/lib/composio/catalog"
import { checkRelayToken, type RelayGrant } from "./relay-tokens"

/**
 * The Composio relay: a minimal MCP server (Streamable HTTP, plain JSON responses) that Claude Code
 * reaches during one chat run. It lists and runs ONLY the tools its bearer pass names, and of those only the read-only
 * ones unless the pass is for a chat the person is in (`act`), where a call that changes something has already been
 * through `decide()`; the Composio key stays in this process and never appears in a response.
 */

export const RESULT_CAP = 50 * 1024
export const NOT_IN_CHAT = "Not allowed in chat — ask for it to be drafted for approval"

export type RelayDeps = ComposioDeps & { check?: (token: string | null) => RelayGrant | null }
export type RelayResponse = { status: number; body: unknown | null }

type Rpc = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }
const rpcError = (id: unknown, code: number, message: string): RelayResponse => ({ status: 200, body: { jsonrpc: "2.0", id: id ?? null, error: { code, message } } })
const rpcResult = (id: unknown, result: unknown): RelayResponse => ({ status: 200, body: { jsonrpc: "2.0", id, result } })

/** Cuts on a UTF-8 byte budget, never mid-character. */
export function capText(text: string, cap: number = RESULT_CAP): string {
  const buf = Buffer.from(text, "utf-8")
  if (buf.length <= cap) return text
  return `${buf.subarray(0, cap).toString("utf-8").replace(/�$/, "")}\n[cut: the result was longer than ${cap / 1024} KB]`
}

export const RELAY_BODY_MAX = 1024 * 1024
export const UNAUTHORIZED: RelayResponse = { status: 401, body: { error: "Unauthorized" } }

/** The run's pass from an `Authorization: Bearer` header, or null. Checked before the body is read. */
export function relayGrant(authorization: string | null, check: (token: string | null) => RelayGrant | null = (t) => checkRelayToken(t)): RelayGrant | null {
  return check(authorization?.match(/^Bearer ([A-Za-z0-9_-]{16,128})$/)?.[1] ?? null)
}

export async function handleRelay(authorization: string | null, raw: unknown, deps: RelayDeps = {}): Promise<RelayResponse> {
  const grant = relayGrant(authorization, deps.check)
  if (!grant) return UNAUTHORIZED

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { status: 400, body: rpcError(null, -32600, "Invalid request").body }
  const msg = raw as Rpc
  const { id, method } = msg
  if (typeof method !== "string") return { status: 400, body: rpcError(id, -32600, "Invalid request").body }
  // A notification (no id) gets no answer body.
  if (id === undefined) return { status: 202, body: null }

  if (method === "initialize") {
    const asked = (msg.params as { protocolVersion?: unknown } | undefined)?.protocolVersion
    return rpcResult(id, {
      protocolVersion: typeof asked === "string" ? asked : "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "alacran-apps", version: "1.0.0" },
    })
  }
  if (method === "ping") return rpcResult(id, {})

  if (method === "tools/list") {
    const s = await readComposioSettingsImpl(deps.settingsPath).catch(() => null)
    if (!s?.enabled || !s.key) return rpcResult(id, { tools: [] })
    const tools: unknown[] = []
    for (const toolkit of grant.toolkits) {
      const r = await toolkitTools(toolkit, s.key, deps).catch(() => null)
      if (!r?.ok) continue
      for (const t of r.tools) {
        if ((t.read || grant.act) && grant.tools.get(t.slug) === toolkit) tools.push({ name: t.slug, description: t.description, inputSchema: t.inputSchema })
      }
    }
    return rpcResult(id, { tools })
  }

  if (method === "tools/call") {
    const p = (msg.params ?? {}) as { name?: unknown; arguments?: unknown }
    const name = typeof p.name === "string" ? p.name : ""
    const toolkit = grant.tools.get(name)
    if (!toolkit) return rpcError(id, -32602, NOT_IN_CHAT)
    const args = p.arguments === undefined ? {} : p.arguments
    if (typeof args !== "object" || args === null || Array.isArray(args)) return rpcError(id, -32602, "Arguments must be an object.")
    const r = await runComposioTool(toolkit, name, args as Record<string, unknown>, { readOnly: !grant.act }, deps).catch(() => ({ ok: false as const, message: "Couldn't reach Composio." }))
    if (!r.ok) return r.message === NOT_IN_CHAT ? rpcError(id, -32602, NOT_IN_CHAT) : rpcResult(id, { content: [{ type: "text", text: r.message }], isError: true })
    return rpcResult(id, { content: [{ type: "text", text: capText(r.text) }], ...(r.successful ? {} : { isError: true }) })
  }

  return rpcError(id, -32601, "Method not found")
}
