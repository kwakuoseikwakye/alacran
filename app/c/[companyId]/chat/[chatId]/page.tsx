import path from "node:path"
import { notFound, redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listWaitingReviews } from "@/lib/os/pending-approvals"
import { COMPANY_COMMANDS_DATA_DIR } from "@/lib/company-commands/paths"
import { checkRunLockStatus } from "@/lib/company-commands/run-lock"
import { getCompanyOntologyImpl } from "@/lib/get-company-ontology-impl"
import { AiSetupCard } from "@/components/os/dashboard/ai-setup-card"
import { FirstRunHero } from "@/components/os/dashboard/first-run-hero"
import { AddMemoryCard } from "@/components/os/dashboard/add-memory-card"
import { isEmptyCompany } from "@/lib/adopt-folder-impl"
import { CompanyChat } from "@/components/os/chat/company-chat"
import { ClearUnread } from "@/components/os/chat/clear-unread"
import { MAX_TURN_TEXT, READ_ALL, readRecentTurns } from "@/lib/chat/conversation"
import { chatFilesView } from "@/lib/chat/chat-files"
import { assistantDisplayName } from "@/lib/assistant/basics"
import { listQueuedSends } from "@/lib/chat/send-later"
import { hasOwnCopy } from "@/lib/chat/own-copy"
import { getChatMeta } from "@/lib/chat/meta-actions"
import { listProposals, readMemory } from "@/lib/memory-core/proposals"
import { TURN_ID, chatStarters, chatTips } from "@/lib/chat/thread"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { companyAiStatusImpl } from "@/lib/connect/connect-status-impl"
import { readinessOf } from "@/lib/executor-readiness"
import { greetingFor } from "@/lib/os/dashboard/home-copy"
import { approvalTitle } from "@/lib/os/approval-title"
import { listToolActions } from "@/lib/tools/actions-store"
import { listConnectedToolsCached } from "@/lib/tools/connected"
import { readAssistantSettings } from "@/lib/assistant/settings"
import { actionViews, trayFor } from "@/lib/os/waiting"
import { ChatHeader } from "@/components/os/chat/chat-header"
import { ChatSetupButton } from "@/components/os/chat/chat-setup"
import { OwnCopyBar, OwnCopyButton } from "@/components/os/chat/own-copy"
import { ToolsLine } from "@/components/os/chat/tools-line"
import { WaitingTray } from "@/components/os/chat/waiting-tray"
import { MigrationNotice } from "@/components/os/dashboard/migration-notice"
import { noticeLines, readMigrationNotice } from "@/lib/migrate/notice"
import { readFirstRun } from "@/lib/os/first-run-state"
import { firstRunStage, profileAnsweredFrom, savedRecently, type FirstRunStage } from "@/lib/os/first-run"
import { openingLineFor } from "@/lib/welcome/steps"
import { readVoiceSettingsViewImpl } from "@/lib/voice/settings-impl"
import { readSkillsPanel } from "@/lib/os/skills/panel"
import { SkillsPanel } from "@/components/os/skills/skills-panel"
import { FilesPanel } from "@/components/os/chat/files-panel"
import { FileTabs } from "@/components/os/chat/file-tabs"
import { UsageStrip } from "@/components/os/chat/usage-strip"
import { AiMenuProvider, ChatAgentMenu } from "@/components/os/chat/agent-picker"
import { readAiLimits } from "@/lib/chat/chat-ai-store"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import { percentLeft, type LimitWindow } from "@/lib/chat/ai-limits"

export const dynamic = "force-dynamic"

type Params = { companyId: string; chatId: string }

/**
 * One of the assistant's chats. `new` is an empty chat whose id the page makes
 * on the first send (Ruling 7); a valid id with no file yet is an empty chat
 * too, since it may have been made a moment ago. Anything else (an old bot
 * address's leftover, a typo) opens a new chat rather than a 404.
 *
 * Everything waiting for the owner's OK shows here: a card where it was
 * drafted, and the rest in the "Waiting for your OK" tray above the
 * conversation (open with `?waiting=1`, where the old Approvals page lands).
 *
 * `?skills=1` opens the company's skills beside the chat. The page's shape is
 * the same either way — `<main>` and the chat in it stay first, at the same
 * key — so opening or closing Skills never remounts the chat: a typed draft,
 * a live answer and the scroll position all survive. The list is read only
 * while it is open.
 *
 * `?earlier=1` reads the whole chat. Without it the page reads the newest part, and offers "Show earlier
 * messages" when the chat holds more; the chat merges the older turns in without remounting.
 */
export default async function ChatPage({
  params,
  searchParams,
}: {
  params: Promise<Params>
  searchParams: Promise<{ draft?: string | string[]; waiting?: string | string[]; skills?: string | string[]; files?: string | string[]; earlier?: string | string[] }>
}) {
  const { companyId, chatId } = await params
  const isNew = chatId === "new"
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  if (!isNew && !TURN_ID.test(chatId)) redirect(`/c/${encodeURIComponent(agent.id)}/chat/new`)
  // A folder the app only opens (external) is never guided and gets no edit links.
  const guided = agent.kind === "command-set"
  const ref = { companyId: agent.id, chatId }
  const dataDir = path.join(COMPANY_COMMANDS_DATA_DIR, agent.id)
  const { draft, waiting, skills, files: filesParam, earlier } = await searchParams
  const all = earlier === "1"

  const ownCopy = !isNew && (await hasOwnCopy(ref))
  const [turns, queued, marks, proposals, companyMemory, persona, executor, ai, voice, reviews, storedActions, tools, settings] = await Promise.all([
    isNew ? Promise.resolve([]) : all ? readRecentTurns(ref, READ_ALL) : readRecentTurns(ref),
    isNew ? Promise.resolve([]) : listQueuedSends(ref),
    // Read here rather than after the page opens, so reactions and pins are on the first paint.
    isNew ? Promise.resolve(undefined) : getChatMeta(agent.id, chatId).then((r) => r.meta),
    listProposals(agent.id),
    readMemory(agent.id),
    readPersonaForCompany(agent.rootPath).catch(() => null),
    resolveAiExecutorForAgent(agent.id),
    companyAiStatusImpl(agent.id),
    // The view, never the full settings: the ElevenLabs key stays in the route.
    readVoiceSettingsViewImpl().catch(() => null),
    // What waits, from the same file reads the sidebar's count makes: no subprocess, no network.
    listWaitingReviews(agent).catch(() => []),
    listToolActions(agent.id),
    // The Composio cache only: a cold cache is the toolkit's slug, never a network call per render.
    listConnectedToolsCached(agent.rootPath).catch(() => []),
    readAssistantSettings(agent.rootPath).catch(() => null),
  ])

  let stage: FirstRunStage = "done"
  let pendingTitle: string | undefined
  let justSaved = false
  let running = false
  let profileAnswered = true
  // A company that started empty is offered its memory instead of the hero, whose steps assume the starter.
  let empty = false
  if (guided) {
    const [firstRun, run, ontology, startedEmpty] = await Promise.all([readFirstRun(dataDir), checkRunLockStatus(dataDir), getCompanyOntologyImpl(agent.id), isEmptyCompany(agent.rootPath)])
    empty = startedEmpty
    running = run.running
    pendingTitle = reviews[0] ? approvalTitle(reviews[0].commandId) : undefined
    profileAnswered = profileAnsweredFrom(ontology)
    stage = firstRunStage({ aiConnected: ai.connected, profileAnswered, pendingCount: reviews.length, running, ...firstRun })
    justSaved = savedRecently(firstRun.firstSavedAt)
  }
  const migration = await readMigrationNotice()
  // The usage Claude Code last printed, for the picker: one app-data file, no subprocess. Claude Code is the only chat
  // agent that reports one; the picker shows it only while Claude Code is the chat's agent.
  const chatAgent = AI_EXECUTORS["claude-code"]
  const limits: LimitWindow[] = guided && chatAgent.chatUsageSource ? await readAiLimits(chatAgent.id) : []

  const name = assistantDisplayName(persona)
  // Where a failure's Switch AI goes without the picker (the profile's AI section).
  const aiHref = guided ? `/c/${encodeURIComponent(agent.id)}/agents#ai` : null
  // The readiness dot is only known for the company's AI, so only when that is the chat's agent too.
  const dot = ai.id === chatAgent.id ? readinessOf(ai) : undefined
  const skillsOpen = skills === "1"
  // One panel beside the chat at a time: Skills wins if an address asks for both.
  const filesOpen = !skillsOpen && filesParam === "1"
  const panel = skillsOpen ? await readSkillsPanel(agent) : null
  // Which chats still exist (a card drafted in a cleared chat stays in the tray, never a link to it), and whether this one holds more.
  const files = await chatFilesView(ref, turns.length, all)
  const tray = trayFor({ reviews, facts: proposals, actions: storedActions }, chatId, turns, files.chats)
  // Each action card this page shows, from the store; a turn's action card shows only from here.
  const actions = actionViews(storedActions, tray, turns, name, tools)
  const companyPath = `/c/${encodeURIComponent(agent.id)}`
  const now = new Date()
  const left = percentLeft(limits, now)
  // The setup card leads an empty chat only: above a conversation it pushed the messages down on every visit (2026-12-11).
  const heroStage = turns.length === 0 && (stage === "describe" || stage === "review" || stage === "first-draft") ? stage : null
  const heroShowing = heroStage !== null || empty
  // Ruling 8: the assistant opens an empty chat by asking what the company file is missing.
  const openingLine = openingLineFor({ commandSet: guided, empty: turns.length === 0, profileAnswered, heroShowing, companyName: agent.name })

  const chatPath = `${companyPath}/chat/${chatId}`
  const earlierHref = files.earlier ? `${chatPath}?earlier=1${skillsOpen ? "&skills=1" : filesOpen ? "&files=1" : ""}` : undefined

  return (
    <div className="chat-split">
      <main className="native-home home-chat-page" aria-labelledby="home-title">
        {/* Files opened from the Files panel, as tabs above the chat. Outside the keyed provider below, and keyed by
            company only, so switching chats keeps them open. Renders nothing until a file is opened. */}
        <FileTabs key={agent.id} companyRoot={agent.rootPath} chatId={chatId} chatName={marks?.title ?? name} />
        {/* Keyed by chat: a new chat's id, which the picker and the chat share, never outlives it. */}
        <AiMenuProvider key={`${agent.id}/${chatId}`} companyId={agent.id} chatId={chatId}>
          <ChatHeader name={marks?.title ?? name} icon={marks?.icon} companyId={agent.id}>
            <OwnCopyButton companyId={agent.id} companyName={agent.name} chatId={chatId} has={ownCopy} />
            <ChatSetupButton companyId={agent.id} chatId={chatId} />
          </ChatHeader>
          {isNew ? null : <OwnCopyBar companyId={agent.id} companyName={agent.name} chatId={chatId} has={ownCopy} stamp={turns.at(-1)?.id ?? ""} />}

          {migration && <MigrationNotice lines={noticeLines(migration)} />}
          {!ai.connected && <AiSetupCard status={ai} />}
          {empty ? (
            <AddMemoryCard companyId={agent.id} companyName={agent.name} />
          ) : heroStage ? (
            <FirstRunHero stage={heroStage} companyId={agent.id} companyName={agent.name} running={running} pendingTitle={pendingTitle} />
          ) : null}

          <WaitingTray companyId={agent.id} tray={tray} actions={actions} open={waiting !== undefined} />
          {waiting !== undefined && tray.count === 0 ? (
            <p className="home-chat-notice" role="status">
              Nothing is waiting for your OK.
            </p>
          ) : null}
          {guided && justSaved && tray.count === 0 ? (
            <p className="home-chat-notice" role="status">
              Saved. Alacrán keeps it in your company&apos;s files.
            </p>
          ) : null}

          {isNew ? null : <ClearUnread key={chatId} companyId={agent.id} chatId={chatId} />}
          <CompanyChat
            key={`${agent.id}/${chatId}`}
            companyId={agent.id}
            assistantName={name}
            chatId={chatId}
            companyName={agent.name}
            greeting={greetingFor(now.getHours())}
            canSave={guided}
            aiHref={aiHref}
            executorId={executor.id}
            nowIso={now.toISOString()}
            initialTurns={turns}
            initialMeta={marks}
            proposals={proposals}
            queued={queued}
            tips={chatStarters(tray.count, chatTips(companyMemory, { canSave: guided, now }))}
            actions={actions}
            // The three elements handed in below carry a key: a server element reaches the client still loading, and
            // React then checks it like a list item ("Each child in a list should have a unique key", 2026-12-21).
            toolsLine={
              <ToolsLine key="tools"
                tools={tools}
                granted={settings?.tools ?? []}
                canUseInChat={executor.enforcesToolScope && executor.supportsMcpToolAllowlist}
                toolsHref={guided ? `${companyPath}/agents#tools` : null}
              />
            }
            skillsHref={skillsOpen ? chatPath : `${chatPath}?skills=1`}
            skillsOpen={skillsOpen}
            filesHref={filesOpen ? chatPath : `${chatPath}?files=1`}
            filesOpen={filesOpen}
            limitsLine={<UsageStrip key="limits" />}
            openingLine={openingLine}
            dictationLocale={persona?.spokenLanguage}
            // Read-aloud and the ElevenLabs speaker had their only switch in Preferences › Voice, removed 2026-12-13:
            // a saved "on" or "ElevenLabs" is ignored rather than left on with no way to turn it off.
            voiceURI={voice?.persona?.voiceURI || undefined}
            replyLanguage={persona?.replyLanguage}
            initialDraft={typeof draft === "string" && draft ? draft.slice(0, MAX_TURN_TEXT) : undefined}
            earlierHref={earlierHref}
            agentMenu={
              // In the message box, beside Send, where the choice applies (2026-12-21).
              aiHref ? (
                <ChatAgentMenu key="agent" companyId={agent.id} chatId={chatId} fallbackLabel={chatAgent.label} ready={dot} limits={limits} left={left} />
              ) : (
                <span key="agent" className="ai-chip-btn">{executor.label}</span>
              )
            }
          />
        </AiMenuProvider>
      </main>
      {panel ? (
        <SkillsPanel
          companyId={agent.id}
          companyRoot={agent.rootPath}
          companyName={agent.name}
          closeHref={chatPath}
          canWrite={guided}
          {...panel}
        />
      ) : filesOpen ? (
        <FilesPanel companyRoot={agent.rootPath} companyName={agent.name} closeHref={chatPath} />
      ) : null}
    </div>
  )
}
