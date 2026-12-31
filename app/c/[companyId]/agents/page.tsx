import { notFound } from "next/navigation"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { ChevronRight, Settings2 } from "lucide-react"
import { getEffectiveAgents, getEffectiveAdapters } from "@/lib/get-effective-agents"
import { getAllActivities, mergeAndSortActivities } from "@/lib/get-all-activities"
import { getAgentCardFlags } from "@/lib/agent-card-flags"
import { getAvatars } from "@/lib/avatars-registry"
import { listGoogleAccountEmails } from "@/lib/google-accounts"
import { getCompanyTerminalStatus } from "@/lib/terminal/sessions"
import { AgentCard } from "@/components/agent-card"
import { CompanySetupWizard } from "@/components/company-setup-wizard"
import { AiExecutorPicker } from "@/components/ai-executor-picker"
import { DEFAULT_AI_EXECUTOR_ID, getAiExecutor } from "@/lib/ai-executors"
import { readProfile } from "@/lib/company-profile"
import { aiExecutorStatusesImpl, companyAiStatusImpl } from "@/lib/connect/connect-status-impl"
import { readinessMap } from "@/lib/executor-readiness"
import { readAssistantSettings } from "@/lib/assistant/settings"
import { isRoutineOn, readRoutineState, routineKey } from "@/lib/assistant/routines"
import { localStamp } from "@/lib/schedules/schedules-impl"
import { listConnectedTools } from "@/lib/tools/connected"
import { ToolsPanel } from "@/components/os/assistant/tools-panel"
import { RoutinesPanel } from "@/components/os/assistant/routines-panel"
import { AdvancedOnly } from "@/components/advanced-only"

export const dynamic = "force-dynamic"

export default async function AgentsPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  const allAgents = await getEffectiveAgents()
  const agent = allAgents.find((entry) => entry.id === companyId)
  if (!agent) notFound()

  const [adapters, avatars, availableGoogleAccounts, source] = await Promise.all([
    getEffectiveAdapters().catch(() => ({})),
    getAvatars().catch(() => []),
    listGoogleAccountEmails().catch(() => []),
    readFile(path.join(agent.rootPath, "definitions", "ontology", "company.yaml"), "utf8").catch(() => ""),
  ])
  const result = (await getAllActivities([agent], adapters).catch(() => []))[0]
  const latest = result ? mergeAndSortActivities([result])[0] ?? null : null
  const flags = result
    ? await getAgentCardFlags(agent).catch(() => null)
    : null
  const readiness = flags?.showAiExecutorPicker
    ? readinessMap(await aiExecutorStatusesImpl().catch(() => []))
    : undefined
  // Unknown counts as ready: a wrong "connect your AI" is worse than a run that reports its own failure.
  const aiReady = (await companyAiStatusImpl(agent.id).catch(() => null))?.connected ?? true
  const profile = readProfile(source)
  const facts = [
    { label: "Business name", value: agent.name },
    { label: "Who you help", value: profile.customers.join(", ") },
    { label: "What you offer", value: profile.offerings.join(", ") },
    { label: "Team and responsibilities", value: profile.roles.join(", ") },
  ]
  const avatar = avatars.find((item) => item.agentId === agent.id)?.imageUrl ?? null

  // The assistant's tools and routines: definitions/integrations/assistant.yaml, plus this computer's on-switches.
  // Plain file reads (listConnectedTools reads config files), no CLI. Only a company Alacrán manages has them.
  const commandSet = agent.kind === "command-set"
  const [settings, tools, routineState] = commandSet
    ? await Promise.all([readAssistantSettings(agent.rootPath), listConnectedTools(agent.rootPath).catch(() => []), readRoutineState()])
    : [null, [], null]
  const executor = getAiExecutor(flags?.aiExecutorId ?? DEFAULT_AI_EXECUTOR_ID)
  const today = localStamp(new Date()).date
  const onIds = settings && routineState ? settings.routines.filter((r) => isRoutineOn(routineState, agent.id, r.id)).map((r) => r.id) : []
  const tomorrowIds = onIds.filter((id) => {
    const on = routineState?.on[routineKey(agent.id, id) ?? ""]
    return typeof on === "object" && on.skipDate === today
  })
  const lastRuns = Object.fromEntries(
    (settings?.routines ?? []).flatMap((r) => {
      const run = routineState?.lastRun[routineKey(agent.id, r.id) ?? ""]
      return run ? [[r.id, run]] : []
    })
  )

  // One column, in the order a person reads it (owner, 2026-12-14): the business, then the AI that works on it,
  // then what that AI may use and do on its own. The section index, the guide link, the privacy note and the
  // "N of 4" counter went: one short page needs none of them.
  return (
    <main className="company-info-native">
      <div className="company-info-editor">
        <header>
          <div>
            <h2>Company profile</h2>
            <span>What Alacrán knows about your business. It reads this before it answers.</span>
          </div>
          {flags && (flags.showSetupCompanyButton || flags.showEditCompanyButton) ? (
            <div className="company-info-edit">
              <CompanySetupWizard
                agentId={agent.id}
                companyName={agent.name}
                mode={flags.showSetupCompanyButton ? undefined : "edit"}
                showVisibleRunOption={flags.showVisibleRunOption}
                aiReady={aiReady}
              />
            </div>
          ) : null}
        </header>

        <section id="business" className="company-info-business">
          <h3>Your business</h3>
          <dl>
            {facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd className={f.value ? undefined : "company-info-empty"}>{f.value || "Not added yet"}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* This company's jobs and new Terminal sessions run on this AI. The chat
            chooses its own agent and model in its header (lib/chat-engine/selection.ts). */}
        {flags?.showAiExecutorPicker ? (
          <section id="ai" className="company-info-ai">
            <h3>Your AI</h3>
            <AiExecutorPicker agentId={agent.id} currentExecutorId={flags.aiExecutorId ?? DEFAULT_AI_EXECUTOR_ID} readiness={readiness} />
            <p>Pick the AI that runs this company&apos;s jobs and starts in its Terminal, using your own account. The chat chooses its model at the top of each chat.</p>
          </section>
        ) : null}

        {settings ? (
          <>
            <section id="tools" className="company-info-assistant">
              <h3>What your assistant may use</h3>
              <p>Connected tools the assistant may use in chat, to read and to do what you ask. At Ask you get a card first. Routines only read.</p>
              <ToolsPanel
                companyId={agent.id}
                tools={tools}
                granted={settings.tools}
                canUseInChat={executor.enforcesToolScope && executor.supportsMcpToolAllowlist}
                editable
              />
            </section>
            <section id="routines" className="company-info-assistant">
              <h3>Routines</h3>
              <p>Messages the assistant sends itself on a schedule. Each runs as a new chat.</p>
              <RoutinesPanel
                companyId={agent.id}
                routines={settings.routines}
                onIds={onIds}
                tomorrowIds={tomorrowIds}
                lastRuns={lastRuns}
                today={today}
                skipped={settings.routinesSkipped}
                editable
              />
            </section>
          </>
        ) : null}

        {/* No tab, and only in Advanced mode: per-company keys, the Google account and inbox it reads, and
            packs have no other home, so this is kept for the people who set them rather than deleted. */}
        <AdvancedOnly>
          <details id="advanced" className="company-info-advanced">
            <summary><span><Settings2 />More settings</span><ChevronRight /></summary>
            {/* Not the four that live elsewhere (owner, 2026-12-14: "redundant"): Backup is in Preferences, Connect tools
                is Connected tools, the Terminal is in the sidebar, and the guide only explained those. An external
                folder keeps Open in Terminal: it is that company's one action. */}
            {result && flags ? (
              <AgentCard
                agent={agent}
                latestActivity={latest}
                error={result.error}
                avatarUrl={avatar}
                availableGoogleAccounts={availableGoogleAccounts}
                terminalStatus={getCompanyTerminalStatus(agent.id)}
                layout="panel"
                {...flags}
                showCompanyGuide={false}
                showBackupButton={false}
                showMcpButton={false}
                showOpenTerminalButton={flags.showOpenTerminalButton && agent.kind === "external"}
              />
            ) : null}
          </details>
        </AdvancedOnly>
      </div>
    </main>
  )
}
