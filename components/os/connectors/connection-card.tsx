"use client"

import React, { useState } from "react"
import Link from "next/link"
import { Check, Minus } from "lucide-react"
import { BrandLogo } from "@/lib/os/connectors/brand-logos"
import { ASSISTANT_USE_LABEL, connectKeysFor, type AssistantUse, type CatalogEntry } from "@/lib/os/connectors/integrations-catalog"
import { ConnectFlow } from "./connect-flow"
import { MachineSetupModal } from "./machine-setup-modal"
import { McpSetupModal } from "./mcp-setup-modal"
import type { ConnectStatus } from "@/lib/connect/connect-status-impl"
import type { AiExecutorId } from "@/lib/ai-executors"

/** Each AI executor's card slug in the catalog. A total record, so a newly
 *  registered executor fails `tsc` here until its card can open setup: Codex
 *  was once left off a hand-written list and its card had no button at all. */
export const EXECUTOR_SLUGS: Record<AiExecutorId, string> = {
  "claude-code": "claude-code",
  codex: "codex",
  kiro: "kiro",
  kimi: "kimi",
  "google-antigravity": "antigravity",
}

const MACHINE_SLUGS = new Set([...Object.values(EXECUTOR_SLUGS), "google", "outlook", "github", "beeper", "notion"])

export type RowUse = { kind: AssistantUse; switchOnHref?: string }

const ROW_BUTTON =
  "shrink-0 rounded-full border border-os-border px-3 py-1 text-xs text-os-text transition-colors hover:border-os-border-strong hover:bg-os-surface2 cursor-pointer"

/** The assistant-use line: an icon and words, so it never relies on colour. */
function UseLine({ use }: { use: RowUse }) {
  const yes = use.kind !== "not-yet" && use.kind !== "not-in-chat" && use.kind !== "once-connected"
  const Icon = yes ? Check : Minus
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-os-muted">
      <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{ASSISTANT_USE_LABEL[use.kind]}</span>
      {use.kind === "not-yet" && use.switchOnHref ? (
        <Link href={use.switchOnHref} className="shrink-0 text-os-text underline underline-offset-2">
          Switch on
        </Link>
      ) : null}
    </span>
  )
}

/** One row per tool: mark, name, its one-line description, status and how the assistant uses it, one button. */
export function ToolRow({
  slug,
  name,
  description,
  status,
  use,
  action,
  children,
}: {
  slug: string
  name: string
  description: string
  status: React.ReactNode
  use?: RowUse
  action?: React.ReactNode
  children?: React.ReactNode
}) {
  return (
    <li className="border-b border-os-border py-3 last:border-b-0">
      <div className="flex min-w-0 items-center gap-3">
        <BrandLogo slug={slug} name={name} size={28} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-os-text">{name}</div>
          <div className="line-clamp-2 text-xs text-os-muted" title={description}>
            {description}
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-os-muted">
            {status}
            {use ? <UseLine use={use} /> : null}
          </div>
        </div>
        {action}
      </div>
      {children}
    </li>
  )
}

const statusText = (entry: CatalogEntry) =>
  entry.mechanism === "mcp"
    ? entry.connected ? "In your tool pool" : "Not in your pool"
    : entry.connected ? "Connected" : entry.keySaved ? "Key saved" : "Not connected"

export function ConnectionCard({
  entry,
  guidance,
  connectStatus,
  onRecheck,
  onOpenMachineSetup,
  use,
}: {
  entry: CatalogEntry
  guidance?: string
  connectStatus?: ConnectStatus
  onRecheck?: () => Promise<void>
  onOpenMachineSetup?: (slug: string) => void
  use?: RowUse
}) {
  const [modalOpen, setModalOpen] = useState(false)
  const [mcpModalOpen, setMcpModalOpen] = useState(false)

  if (!entry) return null

  const isMachineTool = MACHINE_SLUGS.has(entry.slug)
  const isMcpTool = entry.mechanism === "mcp"

  if (!isMcpTool && !isMachineTool) {
    // An API-key tool: ConnectFlow owns its status, its button and its key form, and lays them
    // into the same row as every other tool (status under the name, button on the right edge).
    return (
      <ConnectFlow
        slug={entry.slug} connected={entry.connected} keySaved={entry.keySaved} keys={connectKeysFor(entry)} guidance={guidance}
        row={({ status, action, form }) => ToolRow({ slug: entry.slug, name: entry.name, description: entry.tagline, status, use, action, children: form })}
      />
    )
  }

  const action = isMcpTool ? (
    <button type="button" onClick={() => setMcpModalOpen(true)} className={ROW_BUTTON}>
      {entry.connected ? "Manage" : "Set up"}
    </button>
  ) : (
    <button
      type="button"
      onClick={() => (onOpenMachineSetup ? onOpenMachineSetup(entry.slug) : setModalOpen(true))}
      className={ROW_BUTTON}
    >
      {entry.connected ? "Manage" : "Set up"}
    </button>
  )

  // ToolRow has no hooks; called directly, its button stays in this card's own tree.
  return ToolRow({
    slug: entry.slug, name: entry.name, description: entry.tagline, status: <span>{statusText(entry)}</span>, use, action,
    children: (
      <>
        {isMcpTool ? <McpSetupModal open={mcpModalOpen} onClose={() => setMcpModalOpen(false)} entry={entry} /> : null}
        {isMachineTool && !onOpenMachineSetup ? (
          <MachineSetupModal
            open={modalOpen}
            onClose={() => setModalOpen(false)}
            slug={entry.slug}
            name={entry.name}
            connectStatus={connectStatus}
            onRecheck={onRecheck}
          />
        ) : null}
      </>
    ),
  })
}
