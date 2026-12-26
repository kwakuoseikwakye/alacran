import { homedir } from "node:os"
import { SettingsPanel } from "@/components/settings-panel"
import { APP_VERSION } from "@/lib/app-version"
import { canAutoUpdate } from "@/lib/updates/can-auto-update"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { readVoiceSettingsViewImpl } from "@/lib/voice/settings-impl"
import { readComposioSettingsViewImpl } from "@/lib/composio/settings-impl"
import { aiExecutorStatusesImpl } from "@/lib/connect/connect-status-impl"
import { listLibrary } from "@/lib/skills/library"
import { DATA_DIR } from "@/lib/data-dir"
import { scriptAccessOn } from "@/lib/scripting/access"
import { canBackUpAgent, isRemovableAgent } from "@/lib/agent-card-flags"

export const dynamic = "force-dynamic"

/** `/Users/ama/.alacran` → `~/.alacran`. Plain words for a person, not a path to type. */
function withTilde(p: string, home: string): string {
  return home && (p === home || p.startsWith(home + "/")) ? `~${p.slice(home.length)}` : p
}

export default async function SettingsPage() {
  // The VIEW, never the settings themselves: it carries `hasElevenLabsKey`, not the key.
  // A secret rendered into the DOM is a secret in every screenshot.
  const voice = await readVoiceSettingsViewImpl()
  // A local file read only: Composio itself is asked nothing until the section is open and on.
  const composio = await readComposioSettingsViewImpl()
  const agents = await getEffectiveAgents()
  // Memoized (lib/exec-memo): a render reuses the last answer; only "Check again" looks afresh.
  // Backup state is NOT read here — that is a git call per company, asked from the client.
  const [aiStatuses, librarySkills, scripts] = await Promise.all([
    aiExecutorStatusesImpl().catch(() => []),
    listLibrary(),
    scriptAccessOn(),
  ])
  const home = homedir()

  return (
    <>
      <header className="dash-topbar a-rise">
        <div>
          <h1>Preferences</h1>
          <p>Choose how Alacrán works on this computer.</p>
        </div>
      </header>
      <div className="dash-content">
        {/* Same platform gate update-banner.tsx uses — see can-auto-update.ts. */}
        <SettingsPanel
          currentVersion={APP_VERSION}
          canAutoUpdate={canAutoUpdate()}
          voice={voice}
          composio={composio}
          aiStatuses={aiStatuses}
          librarySkills={librarySkills}
          scripts={scripts}
          dataDir={DATA_DIR}
          dataDirShown={withTilde(DATA_DIR, home)}
          companyList={agents.map((a) => ({
            id: a.id,
            name: a.name,
            folder: withTilde(a.rootPath, home),
            kind: a.kind,
            // The same predicates AgentCard's flags use.
            removable: isRemovableAgent(a),
            canBackup: canBackUpAgent(a),
          }))}
        />
      </div>
    </>
  )
}
