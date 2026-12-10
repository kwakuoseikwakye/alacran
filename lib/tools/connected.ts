import { readMcpServers, type McpServer } from "@/lib/mcp-servers-config"
import { MCP_PRESETS } from "@/lib/mcp-presets"
import { READ_TOOLS } from "./read-tools"
import { composioConnectedTools } from "@/lib/composio/catalog"

export type ConnectedTool = {
  id: string
  kind: "mcp" | "composio"
  name: string
  label: string
  url?: string
  readTools: string[]
  /** reads: has allowlisted read tools; custom: none can read in chat; none: nothing yet */
  inChat: "reads" | "custom" | "none"
}

export type ConnectedDeps = {
  readServers: (root: string) => Promise<McpServer[]>
  /** Composio toolkits with a connected account. Off (the default) → [] without any network call. */
  composioTools: () => Promise<ConnectedTool[]>
}
const TOOL_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i
const realDeps: ConnectedDeps = { readServers: (root) => readMcpServers(root), composioTools: () => composioConnectedTools() }

/**
 * The same list for a page that renders on every refresh: Composio's tool lists come
 * from the cache only, so a cold cache (or an outage) is never a network call per render.
 * A toolkit not in the cache shows by its slug until the relay or Preferences warms it.
 */
export function listConnectedToolsCached(root: string): Promise<ConnectedTool[]> {
  return listConnectedTools(root, { ...realDeps, composioTools: () => composioConnectedTools({ cacheOnly: true }) })
}

export async function listConnectedTools(root: string, deps: ConnectedDeps = realDeps): Promise<ConnectedTool[]> {
  const servers = await deps.readServers(root).catch(() => [])
  // Excluded: a name outside the grant-id format can't be granted. Our own writer validates names, so only hand-added entries hit this.
  const mcp = servers.filter((s) => TOOL_NAME.test(s.name)).map((s): ConnectedTool => {
    const preset = MCP_PRESETS.find((p) => p.name === s.name && p.url === s.url)
    const readTools = preset ? READ_TOOLS[preset.name] ?? [] : []
    return { id: `mcp:${s.name}`, kind: "mcp", name: s.name, label: preset?.label ?? s.name, url: s.url, readTools, inChat: readTools.length ? "reads" : "custom" }
  })
  return [...mcp, ...(await deps.composioTools().catch(() => []))]
}
