import path from "node:path"
import Link from "next/link"
import { notFound } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { COMPANY_COMMANDS_DATA_DIR } from "@/lib/company-commands/paths"
import { checkRunLockStatus } from "@/lib/company-commands/run-lock"
import { getCompanyOntologyImpl } from "@/lib/get-company-ontology-impl"
import { AiSetupCard } from "@/components/os/dashboard/ai-setup-card"
import { FirstRunHero } from "@/components/os/dashboard/first-run-hero"
import { CompanyChat } from "@/components/os/chat/company-chat"
import { ClearUnread } from "@/components/os/chat/clear-unread"
import { MAX_TURN_TEXT, readRecentTurns } from "@/lib/chat/conversation"
import { botDisplayName, listBots } from "@/lib/bots/bots"
import { listQueuedSends } from "@/lib/chat/send-later"
import { listProposals, readMemory } from "@/lib/memory-core/proposals"
import { TURN_ID, chatTips } from "@/lib/chat/thread"
import { botExecutor } from "@/lib/chat/answer"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { companyAiStatusImpl } from "@/lib/connect/connect-status-impl"
import { readinessOf } from "@/lib/executor-readiness"
import { greetingFor } from "@/lib/os/dashboard/home-copy"
import { approvalTitle } from "@/lib/os/approval-title"
import { MigrationNotice } from "@/components/os/dashboard/migration-notice"
import { noticeLines, readMigrationNotice } from "@/lib/migrate/notice"
import { readFirstRun } from "@/lib/os/first-run-state"
import { firstRunStage, homeHeadline, profileAnsweredFrom, type FirstRunStage } from "@/lib/os/first-run"
import { openingLineFor } from "@/lib/welcome/steps"
import { readVoiceSettingsViewImpl } from "@/lib/voice/settings-impl"
import { effectiveReadAloud } from "@/lib/voice/read-aloud"

export const dynamic = "force-dynamic"

type Params = { companyId: string; botSlug: string; chatId: string }

/**
 * One bot's chat (Ruling 6). `new` is an empty chat whose id the page makes on
 * the first send (Ruling 7); a valid id with no file yet is an empty chat too,
 * since it may have been made a moment ago.
 */
export default async function ChatPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<{ draft?: string | string[] }> }) {
  const { companyId, botSlug, chatId } = await params
  const isNew = chatId === "new"
  if (!isNew && !TURN_ID.test(chatId)) notFound()
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const bots = await listBots(agent.rootPath)
  const bot = bots.find((b) => b.slug === botSlug)
  if (!bot) notFound()
  // Setup guidance and the update notice belong to the company's front door only (Ruling 8).
  const isFirstBot = bots[0].slug === bot.slug
  // A folder the app only opens (external) is never guided and gets no edit links.
  const guided = agent.kind === "command-set"
  const ref = { companyId: agent.id, botSlug: bot.slug, chatId }
  const dataDir = path.join(COMPANY_COMMANDS_DATA_DIR, agent.id)

  const [turns, queued, proposals, companyMemory, persona, executor, ai, voice] = await Promise.all([
    isNew ? Promise.resolve([]) : readRecentTurns(ref),
    isNew ? Promise.resolve([]) : listQueuedSends(ref),
    listProposals(agent.id),
    readMemory(agent.id),
    readPersonaForCompany(agent.rootPath).catch(() => null),
    botExecutor(agent.id, bot),
    companyAiStatusImpl(agent.id),
    // The view, never the full settings: the ElevenLabs key stays in the route.
    readVoiceSettingsViewImpl().catch(() => null),
  ])

  let stage: FirstRunStage = "done"
  let headline = agent.name
  let pendingTitle: string | undefined
  let running = false
  let profileAnswered = true
  if (isFirstBot && guided) {
    const [allPending, firstRun, run, ontology] = await Promise.all([
      listPendingReviews([agent]),
      readFirstRun(dataDir),
      checkRunLockStatus(dataDir),
      getCompanyOntologyImpl(agent.id),
    ])
    const pending = allPending.filter((review) => review.agentId === agent.id)
    running = run.running
    pendingTitle = pending[0] ? approvalTitle(pending[0].commandId) : undefined
    profileAnswered = profileAnsweredFrom(ontology)
    stage = firstRunStage({ aiConnected: ai.connected, profileAnswered, pendingCount: pending.length, running, ...firstRun })
    // A fact waiting to be saved is waiting on the person like any review.
    headline = homeHeadline(stage, pending.length + proposals.filter((p) => p.status === "pending").length)
  }
  const migration = isFirstBot ? await readMigrationNotice() : null

  const name = botDisplayName(bot, persona)
  const settingsHref = guided ? `/c/${encodeURIComponent(agent.id)}/bots/${bot.slug}/settings` : null
  const aiHref = settingsHref ? `${settingsHref}?tab=ai` : null
  // The readiness dot is only known for the company's default AI.
  const dot = ai.id === executor.id ? readinessOf(ai) : undefined
  const { draft } = await searchParams
  const now = new Date()
  const heroStage = stage === "describe" || stage === "review" || stage === "first-draft" ? stage : null
  const heroShowing = heroStage !== null
  // Ruling 8: the company's first bot opens an empty chat by asking what the company file is missing.
  const openingLine = openingLineFor({ isFirstBot, commandSet: guided, empty: turns.length === 0, profileAnswered, heroShowing, companyName: agent.name })

  return (
    <main className="native-home home-chat-page" aria-labelledby="home-title">
      <header className="home-chat-top">
        {/* The bot's settings open from its name (and its glyph); a folder the app only opens has none to change. */}
        {settingsHref ? (
          <Link className="home-chat-glyph" href={settingsHref} style={{ borderColor: bot.color, color: bot.color }} aria-hidden tabIndex={-1}>
            {(name.trim().charAt(0) || "?").toUpperCase()}
          </Link>
        ) : (
          <span className="home-chat-glyph" style={{ borderColor: bot.color, color: bot.color }} aria-hidden>
            {(name.trim().charAt(0) || "?").toUpperCase()}
          </span>
        )}
        <div>
          <h1 id="home-title">{settingsHref ? <Link href={settingsHref} title={`${name} settings`}>{name}</Link> : name}</h1>
          <p>{headline}</p>
        </div>
        <div className="ai-chip">
        {settingsHref ? (
          <Link className="ai-chip-btn" href={settingsHref}>Bot settings</Link>
        ) : null}
        {aiHref ? (
          <Link className="ai-chip-btn" href={aiHref} title={`Choose which AI ${name} uses`}>
            {dot ? <span className="ai-chip-dot" data-state={dot} aria-hidden /> : null}
            Running on {executor.label}
          </Link>
        ) : (
          <span className="ai-chip-btn">Running on {executor.label}</span>
        )}
        </div>
      </header>

      {migration && <MigrationNotice lines={noticeLines(migration)} />}
      {isFirstBot && !ai.connected && <AiSetupCard status={ai} />}
      {heroStage && (
        <FirstRunHero stage={heroStage} companyId={agent.id} companyName={agent.name} running={running} pendingTitle={pendingTitle} />
      )}

      {isNew ? null : <ClearUnread key={chatId} companyId={agent.id} botSlug={bot.slug} chatId={chatId} />}
      <CompanyChat
        key={`${agent.id}/${bot.slug}/${chatId}`}
        companyId={agent.id}
        botSlug={bot.slug}
        botName={name}
        chatId={chatId}
        companyName={agent.name}
        greeting={greetingFor(now.getHours())}
        canSave={guided}
        aiHref={aiHref}
        executorId={executor.id}
        nowIso={now.toISOString()}
        initialTurns={turns}
        proposals={proposals}
        queued={queued}
        tips={chatTips(companyMemory, { canSave: guided, now })}
        openingLine={openingLine}
        dictationLocale={persona?.spokenLanguage}
        readAloud={voice ? effectiveReadAloud(bot, voice) : false}
        speaker={voice?.speaker ?? "system"}
        voiceURI={voice?.persona?.voiceURI || undefined}
        replyLanguage={persona?.replyLanguage}
        initialDraft={typeof draft === "string" && draft ? draft.slice(0, MAX_TURN_TEXT) : undefined}
      />
    </main>
  )
}
