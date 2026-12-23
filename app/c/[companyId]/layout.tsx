import { savedLogos } from "@/lib/avatars-registry"
import { notFound } from "next/navigation"
import { Shell } from "@/components/os/shell"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { countWaitingApprovals } from "@/lib/os/pending-approvals"
import { buildCommands } from "@/lib/os/palette-sources"
import { TerminalPersist } from "@/components/terminal-persist"
import { assistantDisplayName } from "@/lib/assistant/basics"
import { hasArchivedChats, listChats } from "@/lib/chat/conversation"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { SIDEBAR_CHATS, sidebarHead, type SidebarAssistant } from "@/lib/os/nav"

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

  // Everything waiting for the owner's OK: reviews, facts and tool actions. File reads only.
  const pendingReviews = (await countWaitingApprovals(agent)) ?? 0

  // The sidebar's chats: the pinned ones, then the assistant's newest eight — nine are asked for,
  // which is how "more" is known — so a render opens at most nine files,
  // plus one per pinned chat, for titles. "All chats" fetches the rest on demand. Plain file reads, no git, no CLI.
  // Archived chats are left out before the cap; whether any exist is one more readdir, no file opened.
  const [chats, persona, hasArchived, logos] = await Promise.all([
    listChats(companyId, {}, SIDEBAR_CHATS + 1, false, true),
    readPersonaForCompany(agent.rootPath).catch(() => null),
    hasArchivedChats(companyId),
    savedLogos(),
  ])
  const { head, more } = sidebarHead(chats)
  const assistant: SidebarAssistant = { name: assistantDisplayName(persona), chats: head, more, hasArchived }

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
        companies={agents.map((a) => ({ id: a.id, name: a.name, logo: logos[a.id] }))}
        assistant={assistant}
      />
      <TerminalPersist companyId={companyId} companyName={agent.name} />
      {children}
    </>
  )
}

