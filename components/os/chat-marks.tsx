"use client"

import { useSyncExternalStore, type ReactNode } from "react"
import type { ChatSignal, ChatSignals } from "@/lib/chat/thread"

/** Soon enough to feel live. The answer is a few file names and an in-memory list, never a command. */
const POLL_MS = 2_500
const NONE: ChatSignals = {}
const NO_CHATS: Record<string, ChatSignal> = {}

// One poll for the page, however many rows and cards show a mark.
let signals = NONE
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()

/** Ask now instead of at the next tick: after something this page did changed a chat's mark. */
export async function refreshChatSignals(): Promise<void> {
  try {
    const res = await fetch("/api/chat-status")
    if (!res.ok) return
    const next = ((await res.json()) as { chats?: ChatSignals }).chats ?? NONE
    if (JSON.stringify(next) === JSON.stringify(signals)) return
    signals = next
    listeners.forEach((changed) => changed())
  } catch {
    // The app is restarting or quitting: the marks stay as they were until it answers.
  }
}

function subscribe(changed: () => void): () => void {
  listeners.add(changed)
  if (listeners.size === 1) {
    // A pane of Side by side is this same page with its sidebar hidden, and a hidden window has nobody to show it to.
    const tick = () => void (document.hidden || document.documentElement.hasAttribute("data-pane") || refreshChatSignals())
    tick()
    timer = setInterval(tick, POLL_MS)
  }
  return () => {
    listeners.delete(changed)
    if (listeners.size === 0) clearInterval(timer)
  }
}

/** This company's chats that are working or asking, by chat id. Nothing on the server: they arrive just after the page. */
export function useChatSignals(companyId: string | null): Record<string, ChatSignal> {
  const all = useSyncExternalStore(subscribe, () => signals, () => NONE)
  return (companyId && all[companyId]) || NO_CHATS
}

const chats = (n: number) => (n === 1 ? "1 chat" : `${n} chats`)
const tally = (of: Record<string, ChatSignal>) => {
  const all = Object.values(of)
  const asking = all.filter((s) => s === "asking").length
  return { asking, working: all.length - asking }
}
const needsYou = (n: number) => `${chats(n)} ${n === 1 ? "needs" : "need"} you`

/** Both counts, for the icon rail's one Chat row. */
export function chatsLabel(of: Record<string, ChatSignal>): string {
  const { asking, working } = tally(of)
  return [asking > 0 ? needsYou(asking) : "", working > 0 ? `${chats(working)} working` : ""].filter(Boolean).join(", ")
}

/** The one thing worth saying about a company right now: what needs the person comes before what is getting on by itself. */
export function companyLine(of: Record<string, ChatSignal>, waiting: number): { signal: ChatSignal; words: string } | null {
  const { asking, working } = tally(of)
  if (asking > 0) return { signal: "asking", words: needsYou(asking) }
  if (waiting > 0) return { signal: "asking", words: `${waiting} waiting for your OK` }
  return working > 0 ? { signal: "working", words: `${chats(working)} working` } : null
}

/** Three moving dots, or one red one. Each is a shape to the eye, so it carries its meaning as text too. */
export function SignalMark({ signal, spoken = true }: { signal: ChatSignal | undefined; /** False where the words are already beside it. */ spoken?: boolean }) {
  if (!signal) return null
  const words = signal === "working" ? "working" : "asking you something"
  return (
    <>
      <span className="chat-signal" data-signal={signal} title={spoken ? (signal === "working" ? "Working" : "Asking you something") : undefined} aria-hidden>
        {signal === "working" ? <><i /><i /><i /></> : null}
      </span>
      {spoken ? <span className="sr-only"> ({words})</span> : null}
    </>
  )
}

/** One chat's mark, or `children` (its unread dot, its date) while it has none. */
export function ChatSignalMark({ companyId, chatId, children }: { companyId: string; chatId: string; children?: ReactNode }) {
  const signal = useChatSignals(companyId)[chatId]
  return signal ? <SignalMark signal={signal} /> : <>{children}</>
}

/** Under a company's name on its card: what is happening there now, or `children` (when it was last used). */
export function CompanyLine({ companyId, waiting, children }: { companyId: string; waiting: number; children: ReactNode }) {
  const line = companyLine(useChatSignals(companyId), waiting)
  return (
    <p className="company-tile-line" data-signal={line?.signal}>
      {line ? <SignalMark signal={line.signal} spoken={false} /> : null}
      <span className="min-w-0 truncate">{line ? line.words : children}</span>
    </p>
  )
}
