"use client"

import { useEffect, useRef, useState } from "react"
import { BrandIcon } from "@/components/brand-icon"
import { TOOL_BRAND } from "@/components/connect-panel"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import type { ThreadEntry } from "@/lib/chat/thread"

/**
 * Two lines drawn between a chat's turns: where the chat changed agents ("Claude Code → Codex"), and where the
 * replies the person hasn't seen yet begin ("New").
 */

/** An AI answer: a saved one that came from an agent, not from the company's own records. */
const agentOf = (entry: ThreadEntry): string | null => (entry.answer && !entry.answer.local ? entry.answer.executorId : null)

/** Each turn whose answer came from a different agent than the AI answer before it: its user turn id → [from, to]. */
export function agentSwitches(thread: ThreadEntry[]): Map<string, [string, string]> {
  const out = new Map<string, [string, string]>()
  let before: string | null = null
  for (const entry of thread) {
    const agent = agentOf(entry)
    if (!agent) continue
    if (before && agent !== before) out.set(entry.user.id, [before, agent])
    before = agent
  }
  return out
}

const known = (id: string) => Object.hasOwn(AI_EXECUTORS, id)
const labelOf = (id: string) => (known(id) ? AI_EXECUTORS[id as AiExecutorId].label : id)

function Agent({ id }: { id: string }) {
  const mark = TOOL_BRAND[id as keyof typeof TOOL_BRAND]
  return (
    <span className="chat-divider-agent">
      {mark ? <BrandIcon id={mark} tone="brand" className="chat-divider-mark" /> : null}
      {labelOf(id)}
    </span>
  )
}

/** "Claude Code → Codex", centred on a rule, above the first answer the new agent wrote. */
export function AgentSwitch({ from, to }: { from: string; to: string }) {
  return (
    <div className="chat-divider chat-agent-switch" role="separator" aria-label={`Switched from ${labelOf(from)} to ${labelOf(to)}`}>
      <Agent id={from} />
      <span aria-hidden>→</span>
      <Agent id={to} />
    </div>
  )
}

/** The first turn whose answer finished after `seenAt`: the "New" line goes above it. Null when nothing is newer. */
export function firstNewTurn(thread: ThreadEntry[], seenAt: string | null): string | null {
  const seen = seenAt ? Date.parse(seenAt) : NaN
  if (!Number.isFinite(seen)) return null
  return thread.find((e) => e.answer && Date.parse(e.answer.at) > seen)?.user.id ?? null
}

/** The newest answer's time, or null for a chat with none. */
export const newestAnswerAt = (thread: ThreadEntry[]): string | null => thread.findLast((e) => e.answer)?.answer?.at ?? null

export const seenKey = (companyId: string, chatId: string) => `alacran:chat-seen:${companyId}/${chatId}`

/**
 * Where the "New" line sits for this visit. On opening, the replies that finished after the newest one the person
 * saw last time are new; the line stays put while they read, and goes once they send. Whatever is on screen counts
 * as seen, so the stored time follows the newest answer while the chat is open.
 *
 * Kept in this window's localStorage (one window, one person): a first visit stores the time and marks nothing, so
 * every old chat doesn't open with everything "new". Read in an effect, never in render (hydration).
 */
export function useNewMarker(companyId: string, chatId: string, thread: ThreadEntry[], sends: number): string | null {
  const [marker, setMarker] = useState<string | null>(null)
  const decided = useRef(false)
  const newest = newestAnswerAt(thread)
  const sendsAtOpen = useRef(sends)

  useEffect(() => {
    if (chatId === "new") return
    const key = seenKey(companyId, chatId)
    if (!decided.current) {
      decided.current = true
      let stored: string | null = null
      try {
        stored = localStorage.getItem(key)
      } catch {}
      setMarker(firstNewTurn(thread, stored))
    }
    if (newest) {
      try {
        localStorage.setItem(key, newest)
      } catch {}
    }
    // `thread` is read only once, on the first run; `newest` is what moves.
  }, [companyId, chatId, newest]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (sends !== sendsAtOpen.current) setMarker(null)
  }, [sends])

  return marker
}

export function NewMarker() {
  return (
    <div className="chat-divider chat-new-marker" role="separator" aria-label="New messages">
      New
    </div>
  )
}
