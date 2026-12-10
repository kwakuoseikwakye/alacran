import { notFound } from "next/navigation"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { Building2, ChevronRight, Clock, Cpu, Lock, Plug, Settings2 } from "lucide-react"
import { getEffectiveAgents, getEffectiveAdapters } from "@/lib/get-effective-agents"
import { getAllActivities, mergeAndSortActivities } from "@/lib/get-all-activities"
import { getAgentCardFlags } from "@/lib/agent-card-flags"
import { getAvatars } from "@/lib/avatars-registry"
import { listGoogleAccountEmails } from "@/lib/google-accounts"
import { getCompanyTerminalStatus } from "@/lib/terminal/sessions"
import { AgentCard } from "@/components/agent-card"
import { CompanySetupWizard } from "@/components/company-setup-wizard"
import { CompanyGuideLink } from "@/components/company-guide"
import { AiExecutorPicker } from "@/components/ai-executor-picker"
import { DEFAULT_AI_EXECUTOR_ID, getAiExecutor } from "@/lib/ai-executors"
import { SectionTabs } from "@/components/section-tabs"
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
  const customers = profile.customers.join(", ") || "Not added yet"
  const offerings = profile.offerings.join(", ") || "Not added yet"
  const roles = profile.roles.join(", ") || "Not added yet"
  const complete = [agent.name, profile.customers.length, profile.offerings.length, profile.roles.length].filter(Boolean).length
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

  return (
    <main className="company-info-native">
      <aside className="company-info-index" aria-label="Company information sections">
        <header><h1>Company profile</h1><p>{complete} of 4 essentials added</p></header>
        <SectionTabs className="company-info-section-tabs" items={[
          ...(flags?.showAiExecutorPicker ? [{ id: "ai", label: "Your AI", icon: <Cpu /> }] : []),
          ...(commandSet ? [{ id: "tools", label: "Tools", icon: <Plug /> }, { id: "routines", label: "Routines", icon: <Clock /> }] : []),
          { id: "business", label: "Your business", icon: <Building2 /> },
        ]} />
      </aside>

      <div className="company-info-editor">
        {/* This page shows the profile; the wizard is where it changes. The
            edit button used to live only under Advanced settings, below
            fields that looked editable and weren't. */}
        <header>
          <h2>What Alacrán knows about your business</h2>
          <span>Alacrán reads this before it answers your questions. Keep it current.</span>
          <div className="company-info-actions">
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
            {/* The guide explains the settings at the foot of the page, which only Advanced mode shows. */}
            {flags?.showCompanyGuide ? <AdvancedOnly><CompanyGuideLink /></AdvancedOnly> : null}
          </div>
        </header>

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
              <p>Connected tools the assistant may read with in chat. Anything that sends or changes something waits for your OK.</p>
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

        {/* One tab for the four facts: they are one read-only profile, edited together in the wizard. */}
        <div id="business" className="company-info-business">
          <section><h3>Business name</h3><div className="company-info-value">{agent.name}</div><p>The name people know your business by.</p></section>
          <section><h3>Who you help</h3><div className="company-info-value">{customers}</div><p>The customers and communities your work is for.</p></section>
          <section><h3>What you offer</h3><div className="company-info-value">{offerings}</div><p>Your main products or services.</p></section>
          <section><h3>Team and responsibilities</h3><div className="company-info-value">{roles}</div><p>The people and roles responsible for moving work forward.</p></section>
        </div>
        <section className="company-info-privacy"><Lock /><div><strong>Your files stay on this computer</strong><p>When you ask Alacrán something, the relevant part of this is sent to the AI you&apos;ve connected (Claude, unless you chose another) so it can answer.</p></div></section>

        {/* No tab, and only in Advanced mode: per-company keys, the Google account and inbox it reads, and
            packs have no other home, so this is kept for the people who set them rather than deleted. */}
        <AdvancedOnly>
          <details id="advanced" className="company-info-advanced">
            <summary><span><Settings2 />More settings</span><ChevronRight /></summary>
            {result && flags ? <AgentCard agent={agent} latestActivity={latest} error={result.error} avatarUrl={avatar} availableGoogleAccounts={availableGoogleAccounts} terminalStatus={getCompanyTerminalStatus(agent.id)} layout="panel" {...flags} /> : null}
          </details>
        </AdvancedOnly>
      </div>
    </main>
  )
}
