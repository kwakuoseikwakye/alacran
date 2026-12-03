import { getConnectStatus } from "@/lib/connect/connect-actions"
import { allConnectorStatuses } from "@/lib/os/connectors/statuses"
import { readEnvLocal } from "@/lib/os/connectors/creds"
import {
  connectionCatalog,
} from "@/lib/os/connectors/integrations-catalog"
import { readMcpPool } from "@/lib/mcp-pool"
import { cookies } from "next/headers"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { ACTIVE_COMPANY_COOKIE, resolveActiveCompany } from "@/lib/os/active-company"
import { listConnectedToolsCached } from "@/lib/tools/connected"
import { readAssistantSettings } from "@/lib/assistant/settings"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { readComposioSettingsViewImpl } from "@/lib/composio/settings-impl"
import { MCP_PRESETS } from "@/lib/mcp-presets"
import { UnifiedConnectionsBoard } from "@/components/os/connectors/unified-connections-board"

export const dynamic = "force-dynamic"

/** Connected tools. A stale `?view=` or `?tab=` from an old link is ignored, never a 404. */
export default async function ConnectionsPage() {
  const [connectStatus, statuses, mcpPool, composio] = await Promise.all([
    getConnectStatus(),
    allConnectorStatuses(null),
    readMcpPool(),
    readComposioSettingsViewImpl().catch(() => ({ enabled: false })),
  ])

  const agents = await getEffectiveAgents()
  const activeId = resolveActiveCompany(
    (await cookies()).get(ACTIVE_COMPANY_COOKIE)?.value,
    agents.map((a) => a.id)
  )
  const found = agents.find((a) => a.id === activeId)
  const agent = found?.kind === "command-set" ? found : undefined
  // The cached list: Composio tool names come from the cache only, so this page
  // never makes a network call per render (it re-renders every 15 seconds).
  const [tools, settings, executor] = agent
    ? await Promise.all([
        listConnectedToolsCached(agent.rootPath),
        readAssistantSettings(agent.rootPath),
        resolveAiExecutorForAgent(agent.id),
      ])
    : [[], null, null]
  const offers = [
    ...MCP_PRESETS,
    ...mcpPool
      .filter((p) => !MCP_PRESETS.some((m) => m.name === p.name))
      .map((p) => ({ ...p, label: p.name })),
  ]

  const envLocal = readEnvLocal()
  const catalog = connectionCatalog(statuses, envLocal, mcpPool)

  return (
    <UnifiedConnectionsBoard
      key={agent?.id ?? "none"}
      initialConnectStatus={connectStatus}
      initialCatalog={catalog}
      company={agent && executor ? { id: agent.id, name: agent.name, tools, granted: settings?.tools ?? [], executorId: executor.id } : null}
      offers={offers}
      composioEnabled={composio.enabled}
    />
  )
}
