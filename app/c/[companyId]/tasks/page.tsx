import path from "node:path"
import { notFound } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { COMPANY_COMMANDS_DATA_DIR } from "@/lib/company-commands/paths"
import { TasksBoard } from "@/components/os/tasks-board"
import { LoopStrip } from "@/components/os/loop-strip"
import { readFirstRun } from "@/lib/os/first-run-state"
import { savedRecently } from "@/lib/os/first-run"
import { listProposals } from "@/lib/memory-core/proposals"
import { listToolActions } from "@/lib/tools/actions-store"
import { listConnectedTools } from "@/lib/tools/connected"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { assistantDisplayName } from "@/lib/assistant/basics"
import { ToolActionCard } from "@/components/os/tool-action-card"
import { SaveCard } from "@/components/os/chat/save-card"

export const dynamic = "force-dynamic"

export default async function TasksPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  const agents = await getEffectiveAgents()
  const agent = agents.find((a) => a.id === companyId)
  if (!agent) notFound()

  // Same read, same filter `app/c/[companyId]/layout.tsx` uses for the subnav's Tasks badge.
  const reviews = (await listPendingReviews(agents)).filter((r) => r.agentId === companyId)
  const firstRun = await readFirstRun(path.join(COMPANY_COMMANDS_DATA_DIR, agent.id))
  // Facts the chat suggested saving (lib/memory-core). Never handed to the board, so never part of "Approve All Safe".
  const facts = await listProposals(agent.id, { status: "pending" })

  // Actions the assistant drafted for a connected tool. Own section, never handed to the board, so never part of "Approve All Safe".
  const actions = (await listToolActions(agent.id)).filter((a) => a.status !== "discarded").reverse()
  const assistantName = actions.length > 0 ? assistantDisplayName(await readPersonaForCompany(agent.rootPath).catch(() => null)) : ""
  const tools = actions.length > 0 ? await listConnectedTools(agent.rootPath).catch(() => []) : []

  return (
    <>
      <header className="dash-topbar a-rise">
        <div>
          <p className="eyebrow">Waiting on you</p>
          <h1>Approvals</h1>
          <p>Everything Alacrán drafts for {agent.name} waits here for your yes. Approve it, ask for changes, or discard it.</p>
          <LoopStrip current="approve" />
        </div>
      </header>
      <div className="dash-content tasks-page">
        {facts.length > 0 && (
          <section aria-labelledby="facts-to-save" className="tasks-facts">
            <h2 id="facts-to-save">Facts to save</h2>
            {facts.map((proposal) => <SaveCard key={proposal.id} companyId={companyId} proposal={proposal} />)}
          </section>
        )}
        {actions.length > 0 && (
          <section aria-labelledby="actions-to-approve" className="tasks-facts">
            <h2 id="actions-to-approve">Actions to approve</h2>
            {actions.map((a) => (
              <ToolActionCard
                key={a.id}
                companyId={companyId}
                action={{
                  id: a.id,
                  summary: a.summary,
                  botName: assistantName,
                  toolLabel: tools.find((t) => t.id === a.toolId)?.label ?? a.toolId,
                  toolName: a.name,
                  arguments: a.arguments,
                  status: a.status,
                  outside: a.outside,
                  result: a.result,
                }}
              />
            ))}
          </section>
        )}
        <TasksBoard
          reviews={reviews}
          companyId={companyId}
          justSaved={savedRecently(firstRun.firstSavedAt)}
          suppressEmpty={facts.length > 0 || actions.length > 0}
        />
      </div>
    </>
  )
}
