import os from "node:os"
import { ExecutorGapNote } from "@/components/executor-gap-note"
import { Badge } from "@/components/ui/badge"
import { KIND_LABEL, type Agent, type Activity } from "@/lib/adapters/types"
import { VerifyButton } from "@/components/verify-button"
import { RemoveCompanyButton } from "@/components/remove-company-button"
import { AgentAvatar } from "@/components/agent-avatar"
import { AgentAvatarForm } from "@/components/agent-avatar-form"
import { UpdateSkillsButton } from "@/components/update-skills-button"
import { PortableAgentFileButton } from "@/components/portable-agent-file-button"
import { PortableSkillsButton } from "@/components/portable-skills-button"
import { AddPackButton, type AvailablePack } from "@/components/add-pack-button"
import { BrandIcon } from "@/components/brand-icon"
import { BackupCompanyButton } from "@/components/backup-company-button"
import { CompanyOwnershipSheet } from "@/components/company-ownership-sheet"
import { GoogleAccountsPicker } from "@/components/google-accounts-picker"
import { OpenTerminalButton } from "@/components/open-terminal-button"
import { RefreshOntologyButton } from "@/components/refresh-ontology-button"
import { McpServersSheet } from "@/components/mcp-servers-sheet"
import { CompanyCredentialRow } from "@/components/company-credential-row"
import type { McpServer } from "@/lib/mcp-servers-config"
import type { CredentialRowFlag } from "@/lib/agent-card-flags"
import { CompanyGuide } from "@/components/company-guide"
import { NO_INTEGRATION_STATUS } from "@/lib/get-integration-status"
import { AdvancedOnly } from "@/components/advanced-only"
import { AgentTerminalStatus } from "@/components/agent-terminal-status"
import type { CompanyTerminalStatus } from "@/lib/terminal/sessions"

type AgentCardProps = {
  agent: Agent
  latestActivity: Activity | null
  error: string | null
  showVerifyButton?: boolean
  removable?: boolean
  avatarUrl?: string | null
  showSetupCompanyButton?: boolean
  showEditCompanyButton?: boolean
  showBackupButton?: boolean
  showOwnershipButton?: boolean
  showVisibleRunOption?: boolean
  integrationStatus: string
  /** Set only when this company's vendored skills are behind the app's, or still only where Claude Code reads them. */
  skillsUpdate?: { installedTag: string | null; bundledTag: string; movesLocation?: true }
  showPortableAgentFileButton?: boolean
  showPortableSkillsButton?: boolean
  availablePacks?: AvailablePack[]
  showOpenTerminalButton?: boolean
  showGetStartedButton?: boolean
  showRefreshOntologyButton?: boolean
  showCheckMessagesButton?: boolean
  showVoiceAssistantButton?: boolean
  showGoogleAccountsPicker?: boolean
  showAiExecutorPicker?: boolean
  aiExecutorId?: string
  showMcpButton?: boolean
  showCompanyGuide?: boolean
  hasOntology?: boolean
  mcpServers?: McpServer[]
  mcpPool?: McpServer[]
  googleAccounts?: string[]
  availableGoogleAccounts?: string[]
  credentialRows?: CredentialRowFlag[]
  terminalStatus?: CompanyTerminalStatus
  /** Position in the grid, which drives the staggered entrance animation. */
  index?: number
  /**
   * Which of the two shapes this renders.
   *
   * `"tile"` is the overview grid: identity and status, nothing to press,
   * because the whole tile is what you press. `"panel"` is the company you
   * have opened — a masthead and banded controls, no card chrome, since the
   * tile already showed you the card and a box inside a box says nothing.
   */
  layout?: "tile" | "panel"
}

// Type is secondary metadata, not a colour category. Keeping every badge
// neutral prevents a list of companies from turning into a decorative rainbow.
const KIND_BADGE_CLASS: Record<Agent["kind"], string> = {
  pipeline: "border-border bg-muted/40 text-muted-foreground",
  "command-set": "border-border bg-muted/40 text-muted-foreground",
  "report-log": "border-border bg-muted/40 text-muted-foreground",
  external: "border-border bg-muted/40 text-muted-foreground",
}

export function AgentCard({
  agent,
  latestActivity,
  error,
  showVerifyButton,
  removable,
  avatarUrl,
  showSetupCompanyButton,
  showEditCompanyButton,
  showBackupButton,
  showOwnershipButton,
  integrationStatus,
  skillsUpdate,
  showPortableAgentFileButton,
  showPortableSkillsButton,
  availablePacks,
  showOpenTerminalButton,
  showRefreshOntologyButton,
  showGoogleAccountsPicker,
  showMcpButton,
  showCompanyGuide,
  mcpServers,
  mcpPool,
  googleAccounts,
  availableGoogleAccounts,
  credentialRows,
  terminalStatus,
  index = 0,
  layout = "panel",
}: AgentCardProps) {
  // getIntegrationStatus returns prose; anything other than the "none" sentinel
  // means a real Google account is wired up, so show the product mark.
  const hasIntegration = integrationStatus !== NO_INTEGRATION_STATUS
  // The folder this card is actually about. Shown because a machine with three
  // companies of similar names is otherwise guesswork, and because it fills the
  // space the old `justify-end` layout left empty in the middle of every card.
  const homeDir = os.homedir()
  const displayPath = agent.rootPath.startsWith(homeDir)
    ? `~${agent.rootPath.slice(homeDir.length)}`
    : agent.rootPath

  // ---------------------------------------------------------------- tile
  if (layout === "tile") {
    return (
      <div className="bento-card a-rise" style={{ "--d": `${index * 70}ms` } as React.CSSProperties}>
        {/* min-w-0 on both the row and the text column: without it the name is a
            grid item whose automatic minimum size stops it ever truncating.
            flex-wrap on the row, rather than letting the name column absorb the
            squeeze: the guide icon plus a long badge (e.g. "command-set") can
            add up to more than this card has spare on its own line, and a
            truncated company name is a worse outcome than that cluster
            wrapping to a second line under it. */}
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <AgentAvatar imageUrl={avatarUrl ?? null} id={agent.id} name={agent.name} />
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold leading-tight">{agent.name}</p>
              <AdvancedOnly>
                <p className="truncate font-mono text-xs leading-tight text-muted-foreground" title={agent.rootPath}>
                  {displayPath}
                </p>
              </AdvancedOnly>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <AdvancedOnly>
              <Badge variant="outline" className={KIND_BADGE_CLASS[agent.kind]}>
                {KIND_LABEL[agent.kind]}
              </Badge>
            </AdvancedOnly>
          </div>
        </div>

        <div className="mt-4 space-y-2 text-sm">
          <AgentTerminalStatus agentId={agent.id} initialStatus={terminalStatus} layout="callout" />
          {error && <p className="text-destructive">Source unavailable: {error}</p>}
          {!error && !latestActivity && <p className="text-muted-foreground">No activity recorded yet.</p>}
          {!error && latestActivity && (
            <>
              <p className="flex items-center gap-2 font-medium">
                {/* One colour, because every adapter hardcodes status "done"
                    (lib/adapters/*). Make this conditional if one ever reports
                    something else. */}
                <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                <span className="min-w-0 truncate">{latestActivity.title}</span>
              </p>
              <p className="pl-3.5 text-xs text-muted-foreground">
                {new Date(latestActivity.timestamp * 1000).toLocaleString()} · {latestActivity.status}
              </p>
            </>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {hasIntegration ? (
              <BrandIcon id="gmail" tone="brand" className="size-3.5" />
            ) : (
              <span className="inline-block size-1.5 rounded-full bg-border" aria-hidden="true" />
            )}
            <span className="truncate">{integrationStatus}</span>
          </p>
        </div>
      </div>
    )
  }

  // --------------------------------------------------------------- panel
  const external = agent.kind === "external"
  const own = (key: string) => credentialRows?.find((r) => r.credentialKey === key)
  const notion = own("NOTION_API_KEY")
  const notionRow = notion && (
    <Setting title="Notion" about="Which Notion workspace this company reads: the one set up on this computer, or its own.">
      <CompanyCredentialRow agentId={agent.id} label="Notion" credentialKey="NOTION_API_KEY" source={notion.source} />
    </Setting>
  )

  return (
    <div className="company-panel-body a-rise">
      {/* Only the guide stays up here, behind its own "?", so it explains only buttons below. */}
      {showCompanyGuide && (
        <CompanyGuide
          companyName={agent.name}
          showOpenTerminalButton={showOpenTerminalButton}
          showGetStartedButton={false}
          showRefreshOntologyButton={showRefreshOntologyButton}
          showCheckMessagesButton={false}
          showSetupCompanyButton={showSetupCompanyButton}
          showEditCompanyButton={showEditCompanyButton}
          showBackupButton={showBackupButton}
          showOwnershipButton={showOwnershipButton}
          showGoogleAccountsPicker={showGoogleAccountsPicker}
          showMcpButton={showMcpButton}
          showSkillsUpdateButton={Boolean(skillsUpdate)}
          showPortableAgentFileButton={Boolean(showPortableAgentFileButton)}
          showAddPackButton={Boolean(availablePacks?.length)}
          removable={removable}
        />
      )}

      <Group title="Company">
        <Setting title="Logo" about="Shown beside the company's name in this app. PNG, JPEG, WebP or SVG.">
          <AgentAvatarForm agentId={agent.id} currentUrl={avatarUrl ?? null} companyName={agent.name} />
        </Setting>
        {showRefreshOntologyButton && (
          <Setting
            title="Refresh company info"
            about={
              <>
                Compares what&apos;s written about this company with what has happened since, and shows you what to change.
                <ExecutorGapNote agentId={agent.id} need="outside-text" />
              </>
            }
          >
            <RefreshOntologyButton agentId={agent.id} />
          </Setting>
        )}
        {showVerifyButton && (
          <Setting title="Check the folder" about="Looks for the files this company should have, and tells you what is missing.">
            <VerifyButton />
          </Setting>
        )}
        {showBackupButton && (
          <Setting title="Backup" about="A private copy on GitHub, so you can bring this company back on another computer.">
            <BackupCompanyButton agentId={agent.id} companyName={agent.name} />
          </Setting>
        )}
        {showOwnershipButton && (
          <Setting title="View ownership" about="Where this company's files live, and what leaves this computer.">
            <CompanyOwnershipSheet agentId={agent.id} companyName={agent.name} />
          </Setting>
        )}
        {/* An `external` folder has exactly one action (v66), so it is not
            advanced-gated — gating it would leave that company with none. */}
        {showOpenTerminalButton && external && (
          <Setting title="Terminal" about="Opens a window in this folder, where you talk to your AI in plain English.">
            <OpenTerminalButton agentId={agent.id} />
          </Setting>
        )}
      </Group>

      {Boolean(availablePacks?.length || skillsUpdate || showPortableAgentFileButton || showPortableSkillsButton) && (
        <Group title="Skills and commands">
          {Boolean(availablePacks?.length) && (
            <Setting title="Add a starter pack" about="Ready-made commands and skills for one kind of work. It only adds; nothing you have changes.">
              <AddPackButton agentId={agent.id} companyName={agent.name} availablePacks={availablePacks ?? []} />
            </Setting>
          )}
          {skillsUpdate && (
            <Setting
              title="Update skills"
              about={
                skillsUpdate.movesLocation
                  ? "Moves the ready-made skills to the folder every AI reads. Your own work is untouched."
                  : "Newer versions of the ready-made skills are here. Your own work is untouched."
              }
            >
              <UpdateSkillsButton
                agentId={agent.id}
                companyName={agent.name}
                installedTag={skillsUpdate.installedTag}
                bundledTag={skillsUpdate.bundledTag}
                movesLocation={skillsUpdate.movesLocation === true}
              />
            </Setting>
          )}
          {showPortableAgentFileButton && (
            <Setting title="Let any AI read this company" about="Moves what is written about this company into the one file every AI reads.">
              <PortableAgentFileButton agentId={agent.id} companyName={agent.name} />
            </Setting>
          )}
          {showPortableSkillsButton && (
            <Setting title="Let any AI run these commands" about="Moves this company's commands to a shared folder, so Codex, Kiro, Kimi and Antigravity can run them too.">
              <PortableSkillsButton agentId={agent.id} companyName={agent.name} label="Move them" />
            </Setting>
          )}
        </Group>
      )}

      {(showGoogleAccountsPicker || showMcpButton || credentialRows || (showOpenTerminalButton && !external)) && (
        <Group title="Accounts and tools">
          {showGoogleAccountsPicker && (
            <Setting title="Google accounts" about="The accounts this company reads mail from. Tick none to use this computer's usual one.">
              <GoogleAccountsPicker agentId={agent.id} currentAccounts={googleAccounts ?? []} availableAccounts={availableGoogleAccounts ?? []} />
            </Setting>
          )}
          {/* A company already using its own key keeps the one control that can change it back, in simple mode too.
              A key nobody has set is new surface, so it starts behind Advanced. */}
          {notion?.source === "company" ? notionRow : <AdvancedOnly>{notionRow}</AdvancedOnly>}
          {/* Nothing in the app reads a company's own Stripe or Slack key, so setting one is no longer offered. One saved
              earlier keeps its row, because this is the only place to remove it. */}
          {credentialRows
            ?.filter((r) => r.credentialKey !== "NOTION_API_KEY" && r.source === "company")
            .map((r) => (
              <Setting key={r.credentialKey} title={`${r.label} key`} about="Saved in this company's folder. Alacrán doesn't use it, so you can remove it here.">
                <CompanyCredentialRow agentId={agent.id} label={r.label} credentialKey={r.credentialKey} source={r.source} removeOnly />
              </Setting>
            ))}
          {showMcpButton && (
            <AdvancedOnly>
              <Setting title="Connect tools" about="Which of this computer's tools this company's AI may use.">
                <McpServersSheet agentId={agent.id} companyName={agent.name} pool={mcpPool ?? []} currentServers={mcpServers ?? []} />
              </Setting>
            </AdvancedOnly>
          )}
          {showOpenTerminalButton && !external && (
            <AdvancedOnly>
              <Setting
                title="Terminal"
                about={
                  <>
                    Opens a window in this company&apos;s folder, where you talk to your AI in plain English.
                    <ExecutorGapNote agentId={agent.id} need="opening-message" />
                  </>
                }
              >
                <OpenTerminalButton agentId={agent.id} />
              </Setting>
            </AdvancedOnly>
          )}
        </Group>
      )}

      {removable && (
        <Group title="Remove">
          <Setting title="Remove this company" about="Takes it out of the app. Its folder and everything in it stay on your computer.">
            <RemoveCompanyButton id={agent.id} name={agent.name} />
          </Setting>
        </Group>
      )}
    </div>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="company-settings-group">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

/** One setting, in the shape Preferences uses: what it is and what it does on the left, its one control on the right. */
function Setting({ title, about, children }: { title: string; about: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="native-setting-row">
      <div className="min-w-0">
        <p>{title}</p>
        <div className="company-setting-about">{about}</div>
      </div>
      <div className="company-setting-control">{children}</div>
    </div>
  )
}
