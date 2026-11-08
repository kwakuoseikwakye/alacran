import { notFound } from "next/navigation"
import { Shell } from "@/components/os/shell"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { countPendingProposals } from "@/lib/memory-core/proposals"
import { buildCommands } from "@/lib/os/palette-sources"
import { TerminalPersist } from "@/components/terminal-persist"
import { botDisplayName, listBots } from "@/lib/bots/bots"
import { listChats } from "@/lib/chat/conversation"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { SIDEBAR_CHATS, type SidebarBot } from "@/lib/os/nav"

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

  // The sidebar's bots (Ruling 9). The layout sits above [botSlug], so it does
  // not know which bot is open; the sidebar works that out from the URL. Each
  // bot gets its newest eight chats — nine are asked for, which is how "more"
  // is known — so a render opens at most nine files a bot for titles. "All
  // chats" fetches the rest on demand. Plain file reads, no git, no CLI.
  const [botDefs, persona] = await Promise.all([listBots(agent.rootPath), readPersonaForCompany(agent.rootPath).catch(() => null)])
  const bots: SidebarBot[] = await Promise.all(
    botDefs.map(async (bot) => {
      const chats = await listChats(companyId, bot.slug, {}, SIDEBAR_CHATS + 1)
      return { slug: bot.slug, name: botDisplayName(bot, persona), color: bot.color, chats: chats.slice(0, SIDEBAR_CHATS), more: chats.length > SIDEBAR_CHATS }
    })
  )
  // Nothing is ever written to a folder the app only opens.
  const canAddBot = agent.kind !== "external"

  // "agents" in the palette sense (a sub-agent WITHIN a company) has no data
  // source yet — `getEffectiveAgents()` here is the company list, not that.
  // Left empty rather than invented; a later task wires it up once that
  // concept exists.
  const commands = buildCommands({
    companyId,
    companies: agents.map((a) => ({ id: a.id, name: a.name })),
    agents: [],
    bots,
    canAddBot,
  })

  return (
    <>
      <Shell
        companyId={companyId}
        pendingReviews={pendingReviews}
        commands={commands}
        companies={agents.map((a) => ({ id: a.id, name: a.name }))}
        bots={bots}
        canAddBot={canAddBot}
      />
      <TerminalPersist companyId={companyId} companyName={agent.name} />
      {children}
    </>
  )
}

