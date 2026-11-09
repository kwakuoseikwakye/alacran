import { homedir } from "node:os"
import { SettingsPanel } from "@/components/settings-panel"
import { APP_VERSION } from "@/lib/app-version"
import { canAutoUpdate } from "@/lib/updates/can-auto-update"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { isAssistantCompany } from "@/lib/assistant/gather-all-companies"
import { readVoiceSettingsViewImpl } from "@/lib/voice/settings-impl"
import { aiExecutorStatusesImpl } from "@/lib/connect/connect-status-impl"
import { listLibrary } from "@/lib/skills/library"
import { DATA_DIR } from "@/lib/data-dir"

export const dynamic = "force-dynamic"

/** `/Users/ama/.alacran` → `~/.alacran`. Plain words for a person, not a path to type. */
function withTilde(p: string, home: string): string {
  return home && (p === home || p.startsWith(home + "/")) ? `~${p.slice(home.length)}` : p
}

export default async function SettingsPage() {
  // The VIEW, never the settings themselves: it carries `hasKey`, not the key.
  // A secret rendered into the DOM is a secret in every screenshot.
  const voice = await readVoiceSettingsViewImpl()
  const agents = await getEffectiveAgents()
  // Memoized (lib/exec-memo): a render reuses the last answer; only "Check again" looks afresh.
  // Backup state is NOT read here — that is a git call per company, asked from the client.
  const [aiStatuses, librarySkills] = await Promise.all([
    aiExecutorStatusesImpl().catch(() => []),
    listLibrary(),
  ])
  const home = homedir()

  return (
    <>
      <header className="dash-topbar a-rise">
        <div>
          <h1>Preferences</h1>
          <p>Choose how Alacrán looks, sounds, and works on this computer.</p>
        </div>
      </header>
      <div className="dash-content">
        {/* Same platform gate update-banner.tsx uses — see can-auto-update.ts. */}
        <SettingsPanel
          currentVersion={APP_VERSION}
          canAutoUpdate={canAutoUpdate()}
          voiceProviderId={voice.providerId}
          voiceHasKey={voice.hasKey}
          elevenlabsAgentReady={voice.elevenlabsAgentReady}
          elevenlabsAgentOutdated={voice.elevenlabsAgentOutdated}
          elevenlabsVoiceId={voice.elevenlabsVoiceId}
          persona={voice.persona}
          assistantExecutorId={voice.assistantExecutorId}
          companies={agents.filter(isAssistantCompany).map((a) => ({ id: a.id, name: a.name }))}
          autoDispatchCompanies={voice.autoDispatchCompanies}
          aiStatuses={aiStatuses}
          librarySkills={librarySkills}
          dataDir={DATA_DIR}
          dataDirShown={withTilde(DATA_DIR, home)}
          companyList={agents.map((a) => ({
            id: a.id,
            name: a.name,
            folder: withTilde(a.rootPath, home),
            kind: a.kind,
            // Same rules AgentCard uses (lib/agent-card-flags.ts): the starter built-in isn't registered,
            // and only a command-set company has a history worth backing up.
            removable: a.id !== "ai-company-starter-main",
            canBackup: a.kind === "command-set",
          }))}
        />
      </div>
    </>
  )
}
