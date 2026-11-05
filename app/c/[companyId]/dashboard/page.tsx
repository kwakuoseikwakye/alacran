import path from "node:path"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowRight, CheckCircle2, FileText } from "lucide-react"
import { getEffectiveAdapters, getEffectiveAgents } from "@/lib/get-effective-agents"
import { getAllActivities, mergeAndSortActivities } from "@/lib/get-all-activities"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { COMPANY_COMMANDS_DATA_DIR } from "@/lib/company-commands/paths"
import { checkRunLockStatus } from "@/lib/company-commands/run-lock"
import { getCompanyOntologyImpl } from "@/lib/get-company-ontology-impl"
import { AiSetupCard } from "@/components/os/dashboard/ai-setup-card"
import { FirstRunHero } from "@/components/os/dashboard/first-run-hero"
import { SavedNotice } from "@/components/os/dashboard/saved-notice"
import { MemoryCard } from "@/components/os/dashboard/memory-card"
import { PreferencesOffer } from "@/components/os/dashboard/preferences-offer"
import { OfficeCard } from "@/components/os/dashboard/office-card"
import { loadMemoryHealth } from "@/lib/os/memory-health/load"
import type { MemoryHealth } from "@/lib/os/memory-health/types"
import { loadPreferenceOfferFor } from "@/lib/os/preferences/offer-load"
import { listMemoryItems } from "@/lib/os/memory-items"
import { CompanyChat } from "@/components/os/chat/company-chat"
import { readRecentTurns } from "@/lib/chat/conversation"
import { listQueuedSends } from "@/lib/chat/send-later"
import { listProposals, readMemory } from "@/lib/memory-core/proposals"
import { chatTips } from "@/lib/chat/thread"
import { companyAiStatusImpl } from "@/lib/connect/connect-status-impl"
import { AiChip } from "@/components/os/dashboard/ai-chip"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { readinessOf } from "@/lib/executor-readiness"
import { greetingFor, plainActivityTitle } from "@/lib/os/dashboard/home-copy"
import { approvalTitle } from "@/lib/os/approval-title"
import { readFirstRun } from "@/lib/os/first-run-state"
import { attentionRowsShow, firstRunStage, homeFocus, homeHeadline, profileAnsweredFrom, savedRecently, type FirstRunStage } from "@/lib/os/first-run"
import { observeGuide } from "@/lib/guide/observe"
import { GuideHomeRow } from "@/components/os/guide/guide-home-row"

export const dynamic = "force-dynamic"

function formattedDate(): string {
  return new Intl.DateTimeFormat("en", { weekday: "long", month: "long", day: "numeric" }).format(new Date())
}

/** Activity timestamps are Unix seconds (see lib/adapters). */
function activityTime(timestamp: number): string {
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(timestamp * 1000)
}

export default async function DashboardPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  const agents = await getEffectiveAgents()
  const agent = agents.find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const dataDir = path.join(COMPANY_COMMANDS_DATA_DIR, agent.id)
  const [allPending, ai, adapters, executor, firstRun, run, ontology, guide] = await Promise.all([
    listPendingReviews([agent]),
    companyAiStatusImpl(agent.id),
    getEffectiveAdapters(),
    resolveAiExecutorForAgent(agent.id),
    readFirstRun(dataDir),
    checkRunLockStatus(dataDir),
    getCompanyOntologyImpl(agent.id),
    // Read-only; a folder the app only opens never has a guide to check.
    agent.kind === "command-set" ? observeGuide(agent) : Promise.resolve(null),
  ])
  const pending = allPending.filter((review) => review.agentId === companyId)
  const first = pending[0]
  // getAllActivities already turns an adapter failure into an empty list, so a
  // broken history file can't take Home down with it.
  const recent = mergeAndSortActivities(await getAllActivities([agent], adapters)).slice(0, 3)

  // What Home leads with is decided from facts on disk (lib/os/first-run.ts),
  // never from a browser flag.
  //
  // A folder the app only opens (an "external" company) is not guided at all:
  // the wizard and the first-draft job are command-set features, and that job
  // writes into the folder before anything is approved — into someone else's
  // project. Same rule as every company feature: off for external unless asked.
  const guided = agent.kind === "command-set"
  const stage: FirstRunStage = guided
    ? firstRunStage({
        aiConnected: ai.connected,
        profileAnswered: profileAnsweredFrom(ontology),
        pendingCount: pending.length,
        running: run.running,
        ...firstRun,
      })
    : "done"
  // A stale guide is one more thing waiting, but only where Home shows its plain rows: while the first-run hero
  // leads, nothing else competes with it. First-run itself still counts command reviews only.
  const guideProposal =
    guide && guide.result.kind === "proposal" && !guide.dismissed && attentionRowsShow(stage) ? guide.result.proposal : null
  // The chat's own reads: four file reads, no subprocess and no AI, so this page stays cheap on every render.
  const [turns, proposals, queued, companyMemory] = await Promise.all([
    readRecentTurns(agent.id),
    listProposals(agent.id),
    listQueuedSends(agent.id),
    readMemory(agent.id),
  ])
  // A fact waiting to be saved is waiting on the person like any review, so it is counted and never "caught up".
  const facts = proposals.filter((p) => p.status === "pending").length
  const attention = pending.length + (guideProposal ? 1 : 0) + facts
  const focus = homeFocus(stage, attention)
  // The memory card is the steady state: it would compete with the hero while
  // that leads, and an external folder has no memory the app manages.
  const showMemory = guided && stage === "done"
  const [memory, health]: [Awaited<ReturnType<typeof listMemoryItems>>, MemoryHealth] = showMemory
    ? await Promise.all([listMemoryItems(agent.rootPath), loadMemoryHealth(agent.rootPath)])
    : [[], { state: "none" }]
  const preferenceOffer = showMemory && executor.enforcesToolScope ? await loadPreferenceOfferFor(agent.id, agent.rootPath) : null

  const now = new Date()

  return (
    <main className="native-home home-chat-page" aria-labelledby="home-title">
      {/* The chat's top bar: whose chat this is, what is waiting, and which AI answers. */}
      <header className="home-chat-top">
        <span className="home-chat-glyph" aria-hidden>
          {(agent.name.trim().charAt(0) || "?").toUpperCase()}
        </span>
        <div>
          <h1 id="home-title">{agent.name}</h1>
          <p>{homeHeadline(stage, attention)}</p>
        </div>
        <AiChip agentId={agent.id} currentExecutorId={executor.id} currentReadiness={readinessOf(ai)} />
      </header>

      {/* Without a working AI nothing else on this page can happen, so it
          leads, in every stage. */}
      {!ai.connected && <AiSetupCard status={ai} />}

      {/* Setup keeps leading above the chat until first run moves into it. */}
      {(stage === "describe" || stage === "review" || stage === "first-draft") && (
        <FirstRunHero
          stage={stage}
          companyId={companyId}
          companyName={agent.name}
          running={run.running}
          pendingTitle={first ? approvalTitle(first.commandId) : undefined}
        />
      )}

      {/* Home IS the chat, for every company in both modes: a stated exception to
          simple mode's default-hidden rule (AGENTS.md). Keyed by company, so one
          company's conversation and draft never show beside another's. */}
      <CompanyChat
        key={companyId}
        companyId={companyId}
        companyName={agent.name}
        greeting={greetingFor(now.getHours())}
        canSave={guided}
        executorId={executor.id}
        nowIso={now.toISOString()}
        initialTurns={turns}
        proposals={proposals}
        queued={queued}
        tips={chatTips(companyMemory, { canSave: guided, now })}
      />

      <section className="home-glance" aria-labelledby="glance-title">
        <h2 id="glance-title" className="home-glance-title">At a glance</h2>

        {stage === "done" && savedRecently(firstRun.firstSavedAt) && <SavedNotice />}

        {focus !== "none" && (focus === "caught-up" || first || facts > 0) && (
          <section className="native-home-focus" aria-label="What needs your attention">
            {focus === "review" && first ? (
              <>
                <FileText aria-hidden />
                <div>
                  <h2>{approvalTitle(first.commandId)}</h2>
                  <p>Alacrán prepared a change for {agent.name}. Read the plain-language preview before deciding.</p>
                </div>
                <Link href={`/c/${companyId}/tasks`}>Review <ArrowRight aria-hidden /></Link>
              </>
            ) : focus === "review" ? (
              <>
                <FileText aria-hidden />
                <div>
                  <h2>{facts === 1 ? "A fact to save" : `${facts} facts to save`}</h2>
                  <p>Alacrán suggested something to save to {agent.name}&apos;s company file. Keep it, change it or discard it.</p>
                </div>
                <Link href={`/c/${companyId}/tasks`}>Review <ArrowRight aria-hidden /></Link>
              </>
            ) : (
              <>
                <CheckCircle2 aria-hidden />
                <div><h2>You&apos;re all caught up</h2><p>Nothing is waiting for your approval.</p></div>
              </>
            )}
          </section>
        )}
        {guideProposal && <GuideHomeRow companyId={companyId} counts={guideProposal.counts} />}

        {showMemory && <MemoryCard companyId={companyId} items={memory} health={health} />}
        {preferenceOffer && <PreferencesOffer companyId={companyId} offer={preferenceOffer} />}

        {/* Who is working right now, for every user. */}
        <OfficeCard companyId={companyId} />

        <section className="native-recent" aria-labelledby="recent-title">
          <div className="native-section-head"><h2 id="recent-title">Recent</h2><span>{formattedDate()}</span></div>
          {recent.length ? recent.map((activity) => (
            <Link key={activity.id} href={`/c/${companyId}/activity`}><span>{plainActivityTitle(activity.title)}</span><small>{activityTime(activity.timestamp)}</small><ArrowRight /></Link>
          )) : <p>Nothing has happened here yet. Ask Alacrán something to get started.</p>}
        </section>
      </section>
    </main>
  )
}
