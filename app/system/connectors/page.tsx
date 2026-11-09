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
import { listConnectedTools } from "@/lib/tools/connected"
import { MCP_PRESETS } from "@/lib/mcp-presets"
import { CompanyTools } from "@/components/os/connectors/company-tools"
import { UnifiedConnectionsBoard } from "@/components/os/connectors/unified-connections-board"

export const dynamic = "force-dynamic"

export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams?: Promise<{
    view?: "all" | "marketplace" | "machine"
    tab?: "all" | "marketplace" | "machine"
  }>
}) {
  const { view, tab } = (await searchParams) ?? {}
  const requestedView = view ?? tab
  const initialViewMode =
    requestedView === "marketplace" || requestedView === "machine" ? requestedView : "all"

  const [connectStatus, statuses, mcpPool] = await Promise.all([
    getConnectStatus(),
    allConnectorStatuses(null),
    readMcpPool(),
  ])

  const agents = await getEffectiveAgents()
  const activeId = resolveActiveCompany(
    (await cookies()).get(ACTIVE_COMPANY_COOKIE)?.value,
    agents.map((a) => a.id)
  )
  const found = agents.find((a) => a.id === activeId)
  const agent = found?.kind === "command-set" ? found : undefined
  const tools = agent ? await listConnectedTools(agent.rootPath) : []
  const offers = [
    ...MCP_PRESETS,
    ...mcpPool
      .filter((p) => !MCP_PRESETS.some((m) => m.name === p.name))
      .map((p) => ({ ...p, label: p.name })),
  ]

  const envLocal = readEnvLocal()
  const catalog = connectionCatalog(statuses, envLocal, mcpPool)

  return (
    <div className="space-y-4">
      <CompanyTools
        key={agent?.id ?? "none"}
        agentId={agent?.id ?? null}
        companyName={agent?.name ?? null}
        initial={tools}
        offers={offers}
      />
      <UnifiedConnectionsBoard
        initialConnectStatus={connectStatus}
        initialCatalog={catalog}
        initialViewMode={initialViewMode}
      />
    </div>
  )
}
