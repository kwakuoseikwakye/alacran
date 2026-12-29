"use client"

import { useEffect, useState } from "react"
import { Terminal } from "lucide-react"
import { TERMINAL_STATUS_CHANGED_EVENT } from "@/lib/terminal-panel-event"
import type { CompanyTerminalStatus } from "@/lib/terminal/sessions"

export type AgentTerminalStatusProps = {
  agentId: string
  initialStatus?: CompanyTerminalStatus
  layout: "row" | "panel" | "spinner"
}

const DEFAULT_STATUS: CompanyTerminalStatus = {
  running: false,
  hasAiAgent: false,
  count: 0,
  labels: [],
}

/**
 * Live indicator shown on the company card when an agent or terminal session is running.
 *
 * Reads server-rendered initialStatus immediately on mount, then listens to
 * TERMINAL_STATUS_CHANGED_EVENT and polls /api/terminal-status every 3s to stay
 * in live sync without requiring page reloads.
 */
export function AgentTerminalStatus({
  agentId,
  initialStatus = DEFAULT_STATUS,
  layout,
}: AgentTerminalStatusProps) {
  const [status, setStatus] = useState<CompanyTerminalStatus>(initialStatus)

  useEffect(() => {
    let cancelled = false

    async function fetchStatus() {
      try {
        const res = await fetch("/api/terminal-status")
        if (!res.ok) return
        const data = (await res.json()) as { statusByAgent?: Record<string, CompanyTerminalStatus> }
        if (!cancelled && data.statusByAgent) {
          const agentStatus = data.statusByAgent[agentId] ?? DEFAULT_STATUS
          setStatus(agentStatus)
        }
      } catch {
        // Network or route errors are ignored — don't crash the card.
      }
    }

    function onStatusChange(e: Event) {
      const detail = (e as CustomEvent<{ agentId?: string }>).detail
      if (!detail?.agentId || detail.agentId === agentId) {
        void fetchStatus()
      }
    }

    window.addEventListener(TERMINAL_STATUS_CHANGED_EVENT, onStatusChange)
    const timer = setInterval(fetchStatus, 3000)

    return () => {
      cancelled = true
      window.removeEventListener(TERMINAL_STATUS_CHANGED_EVENT, onStatusChange)
      clearInterval(timer)
    }
  }, [agentId])

  if (!status.running) return null

  const labelText = status.hasAiAgent ? "Agent running in terminal" : "Terminal active"

  // The sidebar's Terminal item: no words, just a green ring turning.
  if (layout === "spinner") {
    return <span className="terminal-live-spinner" role="status" aria-label={labelText} title={labelText} />
  }

  // A line on the company's card, beside its chats.
  if (layout === "row") {
    return (
      <p className="company-tile-row" data-live>
        <Terminal aria-hidden strokeWidth={1.8} />
        <span className="company-tile-words">{status.count > 1 ? `${labelText} (${status.count} tabs)` : labelText}</span>
      </p>
    )
  }

  // layout === "panel"
  return (
    <span
      className="company-pill flex items-center gap-1.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-300 font-semibold shadow-[0_0_8px_rgba(16,185,129,0.2)]"
      role="status"
      aria-label={labelText}
    >
      <span className="relative flex size-1.5 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
      </span>
      <Terminal className="size-3 shrink-0 text-emerald-400" />
      {labelText}
    </span>
  )
}
