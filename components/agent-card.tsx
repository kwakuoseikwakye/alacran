import os from "node:os"
import Link from "next/link"
import { FileCheck, Folder, MessageCircle } from "lucide-react"
import { ExecutorGapNote } from "@/components/executor-gap-note"
import { ChatIcon } from "@/components/os/chat/chat-icon"
import { ChatSignalMark, CompanyLine } from "@/components/os/chat-marks"
import type { ChatSummary } from "@/lib/chat/conversation"
import { ago } from "@/lib/os/ago"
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
  /** Tile only: the company's newest chats, what is waiting for the person's OK, and the clock both are read against. */
  chats?: ChatSummary[]
  waiting?: number
  now?: Date
  /** Position in the grid, which drives the staggered entrance animation. */
  index?: number
  /**
   * Which of the two shapes this renders.
   *
   * `"tile"` is the overview grid: who it is, whether it needs you, and where
   * you left off. The whole tile opens the company; a chat's row opens that chat. `"panel"` is the company you
   * have opened — a masthead and banded controls, no card chrome, since the
   * tile already showed you the card and a box inside a box says nothing.
   */
  layout?: "tile" | "panel"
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
  chats = [],
  waiting = 0,
  now = new Date(),
  index = 0,
  layout = "panel",
}: AgentCardProps) {
  // ---------------------------------------------------------------- tile
  if (layout === "tile") {
    const lastUsed = Math.max(latestActivity?.timestamp ?? 0, ...chats.map((c) => Date.parse(c.updatedAt) / 1000))
    const homeDir = os.homedir()
    const displayPath = agent.rootPath.startsWith(homeDir) ? `~${agent.rootPath.slice(homeDir.length)}` : agent.rootPath
    return (
      <div className="bento-card company-tile a-rise" style={{ "--d": `${index * 70}ms` } as React.CSSProperties}>
        <div className="company-tile-head">
          <AgentAvatar imageUrl={avatarUrl ?? null} id={agent.id} name={agent.name} />
          <div className="min-w-0">
            <p className="company-tile-name">{agent.name}</p>
            {/* One line: what needs the person, else what is working, else when it was last used. */}
            <CompanyLine companyId={agent.id} waiting={waiting}>
              {agent.kind !== "command-set" ? KIND_LABEL[agent.kind] : lastUsed > 0 ? `Active ${ago(lastUsed, now)}` : "Not used yet"}
            </CompanyLine>
          </div>
        </div>

        {/* Where they left off: every row is an icon and its words, and only a chat's row is a link. */}
        <div className="company-tile-list">
          {chats.map((chat) => (
            // Not draggable itself, so dragging from a row still moves the card.
            <Link key={chat.chatId} href={`/c/${agent.id}/chat/${chat.chatId}`} prefetch={false} draggable={false} className="company-tile-row">
              {chat.icon ? <ChatIcon id={chat.icon} /> : <MessageCircle aria-hidden strokeWidth={1.8} />}
              <span className="company-tile-words">{chat.title}</span>
              <ChatSignalMark companyId={agent.id} chatId={chat.chatId} />
            </Link>
          ))}
          {error ? (
            <p className="text-destructive">Source unavailable: {error}</p>
          ) : latestActivity ? (
            <p className="company-tile-row" title={`Saved ${ago(latestActivity.timestamp, now)}`}>
              <FileCheck aria-hidden strokeWidth={1.8} />
              <span className="company-tile-words">
                <span className="sr-only">Last saved: </span>
                {latestActivity.title}
              </span>
            </p>
          ) : chats.length === 0 ? (
            <p>No chats yet. Open it to start one.</p>
          ) : null}
          {integrationStatus !== NO_INTEGRATION_STATUS && (
            <p className="company-tile-row">
              <BrandIcon id="notion" tone="brand" />
              <span className="company-tile-words">{integrationStatus}</span>
            </p>
          )}
          <AgentTerminalStatus agentId={agent.id} initialStatus={terminalStatus} layout="row" />
          <AdvancedOnly>
            {/* Cut at the front: the end of a path is the part that tells two companies apart. */}
            <p className="company-tile-row" title={agent.rootPath}>
              <Folder aria-hidden strokeWidth={1.8} />
              <span className="company-tile-words company-tile-path">
                <bdi dir="ltr">{displayPath}</bdi>
              </span>
            </p>
          </AdvancedOnly>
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
