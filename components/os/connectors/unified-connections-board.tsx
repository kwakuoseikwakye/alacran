"use client"

import React, { useState } from "react"
import Link from "next/link"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/os/dashboard/page-header"
import { SectionHead } from "@/components/os/terminal"
import { ConnectHelp } from "@/components/connect-help"
import { ADMITTED_CHAT_AGENTS } from "@/lib/ai-executors"
import { ConnectionCard, EXECUTOR_SLUGS, ToolRow, type RowUse } from "./connection-card"
import { SocialApps, SocialIntro } from "./social-apps"
import { MachineSetupModal } from "./machine-setup-modal"
import { CompanyServerRow, useCompanyServers, type Offer } from "./company-tools"
import { SOCIAL_APPS, SOCIAL_SLUGS } from "@/lib/composio/social"
import { assistantUse, INTEGRATION_CATEGORIES, type CatalogEntry } from "@/lib/os/connectors/integrations-catalog"
import { recheckAllConnectionsState } from "@/lib/connect/connect-actions"
import type { ConnectStatus } from "@/lib/connect/connect-status-impl"
import type { ConnectedTool } from "@/lib/tools/connected"
import type { AiExecutorId } from "@/lib/ai-executors"

/** The agents a chat can be answered by, as this list names them. */
const CHAT_SLUGS = [...ADMITTED_CHAT_AGENTS].map((id) => EXECUTOR_SLUGS[id])

/** Shown instead of each row's "may your assistant use it" line when no company could be resolved. */
export const NO_COMPANY_USE_LINE =
  "Whether your assistant may use each tool is set per company. Pick a company in the switcher to see it here."

export const CONNECTED_TOOLS_SENTENCE =
  "Apps and accounts Alacrán can reach from this computer. Once connected, your chats can use Google, Outlook, GitHub and Beeper. You switch the others on for each company."

/** Composio's row leads the tools under the AI agents: one key there reaches the apps this page doesn't list. */
export const COMPOSIO_GROUP = "More apps, through Composio"
export const COMPOSIO_TAGLINE = "One key that reaches hundreds more apps, from CRMs to spreadsheets"
const ROW_BUTTON =
  "shrink-0 rounded-full border border-os-border px-3 py-1 text-xs text-os-text transition-colors hover:border-os-border-strong hover:bg-os-surface2 cursor-pointer"

/** One titled group of rows in a single bordered panel. */
function Group({ label, count, about, children }: { label: string; count: number; about?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={label}>
      <SectionHead label={label} count={count} />
      {about}
      <ul className="rounded-xl border border-os-border bg-os-surface px-4">{children}</ul>
    </section>
  )
}

export type BoardCompany = {
  id: string
  name: string
  tools: ConnectedTool[]
  /** Tool ids the assistant may use (definitions/integrations/assistant.yaml). */
  granted: string[]
  executorId: AiExecutorId
}

const matches = (q: string, ...texts: Array<string | undefined>) => !q || texts.some((t) => t?.toLowerCase().includes(q))

/**
 * Connected tools: AI agents in their own group at the top, then Composio, then the open company's own
 * tools, then every other tool grouped by what it's for. One search filters them all. Only useState, so
 * the interaction harness in connection-interactions.test.tsx can drive it.
 */
export function UnifiedConnectionsBoard({
  initialConnectStatus,
  initialCatalog,
  company = null,
  offers = [],
  composioEnabled = false,
  composioApps = [],
}: {
  initialConnectStatus: ConnectStatus
  initialCatalog: CatalogEntry[]
  company?: BoardCompany | null
  offers?: Offer[]
  composioEnabled?: boolean
  /** The apps with an account in Composio, by Composio's name. */
  composioApps?: string[]
}) {
  const [connectStatus, setConnectStatus] = useState<ConnectStatus>(initialConnectStatus)
  const [catalog, setCatalog] = useState<CatalogEntry[]>(initialCatalog)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const [query, setQuery] = useState("")
  // Rows move between sections after a check. Keep the dialog here so that
  // regrouping cannot close it or discard its feedback.
  const [activeMachineSlug, setActiveMachineSlug] = useState<string | null>(null)
  const [openServer, setOpenServer] = useState<string | null>(null)
  const servers = useCompanyServers(company?.id ?? null, company?.tools ?? [])

  async function handleRecheck() {
    setPending(true)
    setError(false)
    try {
      const refreshed = await recheckAllConnectionsState()
      setConnectStatus(refreshed.connectStatus)
      setCatalog(refreshed.catalog)
    } catch (cause) {
      setError(true)
      throw cause
    } finally {
      setPending(false)
    }
  }

  const q = query.trim().toLowerCase()
  const byId = new Map(catalog.map((c) => [c.slug, c]))
  const activeMachineTool = activeMachineSlug ? byId.get(activeMachineSlug) : undefined
  const executorSlug = company ? EXECUTOR_SLUGS[company.executorId] ?? null : null
  const rowUse = (id: string, connected = false): RowUse | undefined =>
    company ? { kind: assistantUse(id, company.granted, executorSlug, CHAT_SLUGS, connected), switchOnHref: `/c/${company.id}/agents#tools` } : undefined

  const labelOf = (name: string) =>
    company?.tools.find((t) => t.kind === "mcp" && t.name === name)?.label ?? offers.find((o) => o.name === name)?.label ?? name
  const serverRows = servers.servers.filter((s) => matches(q, s.name, labelOf(s.name)))
  const composioRows = (company?.tools ?? []).filter((t) => t.kind === "composio" && !SOCIAL_SLUGS.has(t.name) && matches(q, t.name, t.label))

  const serverNames = new Set(servers.servers.map((s) => s.name.toLowerCase()))
  // A catalog MCP entry the company already added by name is not repeated.
  const shown = catalog.filter((c) => matches(q, c.name, c.tagline) && !(c.mechanism === "mcp" && serverNames.has(c.slug.toLowerCase())))
  const groups = INTEGRATION_CATEGORIES.map((label) => ({ label, rows: shown.filter((c) => c.category === label) })).filter((g) => g.rows.length > 0)
  const [agents, others] = groups[0]?.label === "AI agents" ? [groups[0], groups.slice(1)] : [null, groups]
  const showComposio = matches(q, "Composio", COMPOSIO_TAGLINE)
  const social = SOCIAL_APPS.filter((a) => matches(q, a.name, a.about, a.slug, "social media"))
  const nothing = q && !showComposio && social.length + groups.length + serverRows.length + composioRows.length === 0

  const card = (entry: CatalogEntry) => (
    <ConnectionCard
      key={entry.slug}
      entry={entry}
      connectStatus={connectStatus}
      onRecheck={handleRecheck}
      onOpenMachineSetup={setActiveMachineSlug}
      use={rowUse(entry.slug, entry.connected)}
    />
  )

  return (
    <div className="dash-content connected-tools space-y-6 pb-12">
      <PageHeader
        title="Apps"
        subtext={CONNECTED_TOOLS_SENTENCE}
        right={
          <div className="flex items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => { await handleRecheck().catch(() => {}) }}
              disabled={pending}
              className="h-8 border-os-border bg-os-surface text-xs text-os-text hover:border-os-border-strong hover:bg-os-surface2 cursor-pointer"
            >
              <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} />
              {pending ? "Checking…" : "Re-check"}
            </Button>
            <ConnectHelp />
          </div>
        }
      />

      <input
        type="search"
        aria-label="Search tools"
        placeholder="Search tools"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full rounded-lg border border-os-border bg-transparent px-3 py-2 text-sm"
      />

      {company ? null : <p className="text-xs text-os-muted">{NO_COMPANY_USE_LINE}</p>}

      {error && (
        <div className="rounded-lg border border-os-err/40 bg-os-err/10 px-4 py-2 text-xs text-os-err">
          Failed to re-check connections. Please click Re-check to retry.
        </div>
      )}
      {servers.message && (
        <p role="status" className={servers.failed ? "text-destructive text-xs" : "text-os-muted text-xs"}>
          {servers.message}
        </p>
      )}
      {nothing && <p className="text-sm text-os-muted">No tools match “{query.trim()}”.</p>}

      {agents && (
        <Group label={agents.label} count={agents.rows.length}>
          {agents.rows.map(card)}
        </Group>
      )}

      {(showComposio || composioRows.length > 0) && (
        <Group label={COMPOSIO_GROUP} count={(showComposio ? 1 : 0) + composioRows.length}>
          {showComposio && (
            <ToolRow
              slug="composio"
              name="Composio"
              description={COMPOSIO_TAGLINE}
              status={<span>{composioEnabled ? "On" : "Off"}</span>}
              action={<Link href="/system/settings#tools" className={ROW_BUTTON}>{composioEnabled ? "Manage" : "Set up"}</Link>}
            />
          )}
          {composioRows.map((t) => (
            <ToolRow
              key={t.id}
              slug={t.name}
              name={t.label}
              description="An app this company reaches through Composio"
              status={<span>Connected</span>}
              use={rowUse(t.id)}
              action={<Link href="/system/settings#tools" className={ROW_BUTTON}>Manage</Link>}
            />
          ))}
        </Group>
      )}

      {social.length > 0 && (
        <Group label="Social media" count={social.length} about={<SocialIntro enabled={composioEnabled} />}>
          <SocialApps apps={social} enabled={composioEnabled} connected={composioApps} use={(slug) => rowUse(`composio:${slug}`)} />
        </Group>
      )}

      {serverRows.length > 0 && (
        <Group label={`Added to ${company?.name ?? "this company"}`} count={serverRows.length}>
          {serverRows.map((s) => (
            <ToolRow
              key={`mcp:${s.name}`}
              slug={s.name}
              name={labelOf(s.name)}
              description={s.url}
              status={<span>Added by its web address</span>}
              use={rowUse(`mcp:${s.name}`)}
              action={
                <button type="button" aria-expanded={openServer === s.name} onClick={() => setOpenServer(openServer === s.name ? null : s.name)} className={ROW_BUTTON}>
                  Manage
                </button>
              }
            >
              {openServer === s.name ? <CompanyServerRow server={s} company={servers} /> : null}
            </ToolRow>
          ))}
        </Group>
      )}

      {others.map((g) => (
        <Group key={g.label} label={g.label} count={g.rows.length}>
          {g.rows.map(card)}
        </Group>
      ))}

      {activeMachineTool && (
        <MachineSetupModal
          key={activeMachineTool.slug}
          open
          onClose={() => setActiveMachineSlug(null)}
          slug={activeMachineTool.slug}
          name={activeMachineTool.name}
          connectStatus={connectStatus}
          onRecheck={handleRecheck}
        />
      )}
    </div>
  )
}
