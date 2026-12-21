"use client"

import { useContext, useEffect, useRef, useState } from "react"
import { BrandIcon } from "@/components/brand-icon"
import { TOOL_BRAND } from "@/components/connect-panel"
import { getAllAgentUsage } from "@/lib/chat/agent-usage-action"
import type { AgentUsage } from "@/lib/chat/agent-usage"
import { hasReset, type LimitType } from "@/lib/chat/ai-limits"
import { AiMenuContext } from "./agent-picker"

const SHORT: Record<LimitType, string> = { five_hour: "5h", seven_day: "Week", seven_day_opus: "Opus week", seven_day_sonnet: "Sonnet week", thirty_day: "Month" }

export type UsageLine = { agentId: string; label: string; parts: Array<{ label: string; left: number; resetsAt?: string }> }

/**
 * What is left of each window each agent reports, as one line per agent. A window counts only when its figure is
 * still current: a utilization AND a reset still ahead, or (a `live` reading, asked for just now) no reset yet.
 * An agent with no current window is left out, so the line never shows a number it doesn't know.
 */
export function usageLines(agents: AgentUsage[], now: Date): UsageLine[] {
  return agents.flatMap((a) => {
    const parts = a.windows
      .filter((w) => w.utilization !== undefined && (a.live || w.resetsAt !== undefined) && !hasReset(w, now))
      .map((w) => ({ label: SHORT[w.type], left: 100 - Math.round(w.utilization! * 100), ...(w.resetsAt ? { resetsAt: w.resetsAt } : {}) }))
    return parts.length > 0 ? [{ agentId: a.agentId, label: a.label, parts }] : []
  })
}

const resets = (iso: string) => `resets ${new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}`

/**
 * One quiet line under the message box: what is left on every AI agent ready on this computer, so the person can see
 * before they pick. Read when the chat opens and again each time an answer finishes, never on a page render (Antigravity's
 * reading is a CLI call). Nothing known, nothing drawn. "An answer is running" is the busy flag the chat already shares
 * with the picker, so the page can hand this to the chat as a node, like the picker.
 */
export function UsageStrip() {
  const busy = useContext(AiMenuContext)?.busy ?? false
  const [lines, setLines] = useState<UsageLine[]>([])
  const before = useRef<boolean | null>(null)

  useEffect(() => {
    // On mount (no "before" yet) and when an answer finishes (true → false); not when one starts, and not again for
    // Strict Mode's second run, which sees false → false. No cleanup guard: it would drop that first read.
    const was = before.current
    before.current = busy
    if (busy || was === false) return
    void getAllAgentUsage()
      .then((agents) => setLines(usageLines(agents, new Date())))
      .catch(() => {})
  }, [busy])

  if (lines.length === 0) return null
  return (
    <p className="usage-strip" aria-label="What is left on each AI agent">
      {lines.map((line) => {
        const mark = TOOL_BRAND[line.agentId as keyof typeof TOOL_BRAND]
        return (
          <span key={line.agentId} className="usage-strip-agent">
            {mark ? <BrandIcon id={mark} className="usage-strip-mark" /> : null}
            <span className="usage-strip-name">{line.label}</span>
            {line.parts.map((part) => (
              <span key={part.label} className="usage-strip-part" data-low={part.left <= 10 || undefined} title={part.resetsAt ? resets(part.resetsAt) : undefined}>
                {part.label} {part.left}%
              </span>
            ))}
            <span className="usage-strip-left">left</span>
          </span>
        )
      })}
    </p>
  )
}
