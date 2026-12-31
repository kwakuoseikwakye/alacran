import { randomUUID } from "node:crypto"
import { chmod, mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { ConnectedTool } from "./connected"
import { isReadTool } from "./read-tools"
import { RELAY_SERVER } from "./relay-tokens"

/** What a chat run gets from the assistant's grants: the servers to load and the exact tool names to allow. */
export type ChatToolPlan = {
  servers: Array<{ name: string; url: string }>
  /** `mcp__<server>__<tool>`, read tools only: the ones allowed without asking. */
  mcpTools: string[]
  /** Granted tools that can read in this chat, for the prompt. */
  reads: Array<{ label: string; names: string[] }>
  /** Every usable grant (read or not), for the prompt's write instruction. */
  grants: Array<{ id: string; label: string }>
  relay: { url: string; token: string } | null
  revoke: () => void
}

/**
 * lib/tools/relay-tokens.ts supplies the real one. `readTools`: each toolkit's read-only tool slugs. `actTools`: its
 * others, given only where the person is in the chat. The returned `tools` are the read ones.
 */
export type RelayIssuer = (
  input: { companyId: string; toolkits: string[]; readTools?: Record<string, string[]>; actTools?: Record<string, string[]>; ttlMs: number },
  now?: () => number,
  port?: string
) => { url: string; token: string; tools: string[]; revoke: () => void } | null

export const NO_TOOLS: ChatToolPlan = { servers: [], mcpTools: [], reads: [], grants: [], relay: null, revoke: () => {} }


/**
 * Fail closed: only a grant that is also a connected tool counts (a stale grant is ignored), and only
 * allowlisted read tools are ever named. `act`: the person is in the chat, so every granted app is loaded whole and
 * its other tools go through `decide()`. Without it a custom server (no read tools) is granted but never loaded.
 */
export function planChatTools(
  input: { companyId: string; granted: string[]; connected: ConnectedTool[]; ttlMs: number; act?: boolean },
  issueRelayToken: RelayIssuer | null = null
): ChatToolPlan {
  const usable = input.connected.filter((t) => input.granted.includes(t.id))
  if (usable.length === 0) return NO_TOOLS
  const plan: ChatToolPlan = { ...NO_TOOLS, servers: [], mcpTools: [], reads: [], grants: usable.map((t) => ({ id: t.id, label: t.label })) }
  for (const t of usable) {
    if (t.kind !== "mcp" || !t.url) continue
    const names = t.readTools.filter((n) => isReadTool(t.id, n))
    if (names.length === 0 && !input.act) continue
    plan.servers.push({ name: t.name, url: t.url })
    if (names.length === 0) continue
    plan.mcpTools.push(...names.map((n) => `mcp__${t.name}__${n}`))
    plan.reads.push({ label: t.label, names })
  }
  const toolkits = usable.filter((t) => t.kind === "composio")
  if (toolkits.length > 0 && issueRelayToken) {
    const actTools = input.act ? Object.fromEntries(toolkits.map((t) => [t.name, t.actTools ?? []])) : {}
    const issued = issueRelayToken({ companyId: input.companyId, toolkits: toolkits.map((t) => t.name), readTools: Object.fromEntries(toolkits.map((t) => [t.name, t.readTools])), ...(input.act ? { actTools } : {}), ttlMs: input.ttlMs })
    const usable = issued !== null && (issued.tools.length > 0 || Object.values(actTools).some((slugs) => slugs.length > 0))
    if (issued && !usable) issued.revoke() // a pass nobody can use is not left live
    if (issued && usable) {
      plan.relay = { url: issued.url, token: issued.token }
      let revoked = false
      plan.revoke = () => {
        if (revoked) return
        revoked = true
        issued.revoke()
      }
      plan.mcpTools.push(...issued.tools)
      if (issued.tools.length > 0) plan.reads.push({ label: "Connected apps", names: issued.tools.map((n) => n.replace(`mcp__${RELAY_SERVER}__`, "")) })
    }
  }
  return plan
}

/** Writes this run's MCP config (0600, unique name). `cleanup` never throws and may be called twice. */
export async function writeRunMcpConfig(plan: ChatToolPlan, dir: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const mcpServers: Record<string, unknown> = {}
  for (const s of plan.servers) mcpServers[s.name] = { type: "http", url: s.url }
  if (plan.relay) mcpServers[RELAY_SERVER] = { type: "http", url: plan.relay.url, headers: { Authorization: `Bearer ${plan.relay.token}` } }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const file = path.join(dir, `${randomUUID()}.mcp.json`)
  const cleanup = async () => {
    await rm(file, { force: true }).catch(() => {})
  }
  try {
    await writeFile(file, JSON.stringify({ mcpServers }), { mode: 0o600 })
    await chmod(file, 0o600)
  } catch (err) {
    await cleanup()
    throw err
  }
  return { path: file, cleanup }
}
