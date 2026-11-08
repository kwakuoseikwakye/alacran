import { notFound } from "next/navigation"
import { Shell } from "@/components/os/shell"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { countPendingProposals } from "@/lib/memory-core/proposals"
import { buildCommands } from "@/lib/os/palette-sources"
import { TerminalPersist } from "@/components/terminal-persist"

export const dynamic = "force-dynamic"

/**
 * The company-scoped layout. The root layout only knows the active company from
 * a cookie; a `/c/[companyId]` route knows its own id straight off the URL, so
 * this is where the cockpit shell gets a company it can trust. The root
 * layout's `<Shell rootFallback>` steps aside on these routes.
 *
 * The terminal lives here (not in its own page) so it survives navigation
 * between company pages. TerminalPersist keeps the xterm + pty SSE connection
 * alive and shows/hides based on the current route.
 */
export default async function CompanyLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ companyId: string }>
}) {
  const { companyId } = await params
  const agents = await getEffectiveAgents()
  const agent = agents.find((a) => a.id === companyId)
  if (!agent) notFound()

  // Facts the chat suggested saving (lib/memory-core): one file read.
  const pendingReviews =
    (await listPendingReviews(agents)).filter((p) => p.agentId === companyId).length +
    (await countPendingProposals(companyId))

  // "agents" in the palette sense (a sub-agent WITHIN a company) has no data
  // source yet — `getEffectiveAgents()` here is the company list, not that.
  // Left empty rather than invented; a later task wires it up once that
  // concept exists.
  const commands = buildCommands({
    companyId,
    companies: agents.map((a) => ({ id: a.id, name: a.name })),
    agents: [],
  })

  return (
    <>
      <Shell
        companyId={companyId}
        pendingReviews={pendingReviews}
        commands={commands}
        companies={agents.map((a) => ({ id: a.id, name: a.name }))}
      />
      <TerminalPersist companyId={companyId} companyName={agent.name} />
      {children}
    </>
  )
}

