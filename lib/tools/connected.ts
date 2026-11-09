import { readMcpServers, type McpServer } from "@/lib/mcp-servers-config"
import { MCP_PRESETS } from "@/lib/mcp-presets"
import { READ_TOOLS } from "./read-tools"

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
  /** H5 wires Composio; until then there are none. */
  composioTools: () => Promise<ConnectedTool[]>
}
const realDeps: ConnectedDeps = { readServers: (root) => readMcpServers(root), composioTools: async () => [] }

export async function listConnectedTools(root: string, deps: ConnectedDeps = realDeps): Promise<ConnectedTool[]> {
  const servers = await deps.readServers(root).catch(() => [])
  const mcp = servers.map((s): ConnectedTool => {
    const preset = MCP_PRESETS.find((p) => p.name === s.name && p.url === s.url)
    const readTools = preset ? READ_TOOLS[preset.name] ?? [] : []
    return { id: `mcp:${s.name}`, kind: "mcp", name: s.name, label: preset?.label ?? s.name, url: s.url, readTools, inChat: readTools.length ? "reads" : "custom" }
  })
  return [...mcp, ...(await deps.composioTools().catch(() => []))]
}
