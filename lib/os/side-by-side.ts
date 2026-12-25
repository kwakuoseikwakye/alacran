import { TURN_ID } from "@/lib/chat/thread"

/**
 * Side by side (owner, 2026-12-25): up to four of the company's chats on one screen. Each pane is the real chat page
 * in a frame, so everything a chat does works there and one pane can never disturb another. Closing a pane only
 * stops looking: the answer goes on.
 */
export const MAX_PANES = 4
export const layoutKey = (companyId: string) => `alacran.side-by-side.${companyId}`
/** `key` is the address the frame opened at and never changes, so a pane is never reloaded; `chatId` is what it shows now. */
export type Pane = { key: string; chatId: string }

/** What opens: the chats that were open last time, or the first time the newest one beside a new one. */
export function startLayout(saved: string | null, newest: string | null, newId: () => string): string[] {
  try {
    const ids: unknown = JSON.parse(saved ?? "")
    if (Array.isArray(ids)) return [...new Set(ids.filter((id): id is string => typeof id === "string" && TURN_ID.test(id)))].slice(0, MAX_PANES)
  } catch {
    // Nothing saved, or not readable: start fresh.
  }
  return [...(newest ? [newest] : []), newId()]
}

/** `full` when there is no space for it: nothing is closed to make some. */
export function addPane(panes: Pane[], chatId: string): { panes: Pane[]; full: boolean } {
  if (panes.some((p) => p.chatId === chatId)) return { panes, full: false }
  if (panes.length >= MAX_PANES) return { panes, full: true }
  const key = panes.some((p) => p.key === chatId) ? `${chatId}+` : chatId
  return { panes: [...panes, { key, chatId }], full: false }
}

export const PANE_MESSAGE = "alacran:pane-chat"

/** The chat a pane says it is showing (a deleted chat's pane moves on to a new one), or null for anything else. */
export function paneChatFrom(event: { origin: string; data: unknown }, origin: string): string | null {
  const data = event.data as { type?: unknown; chatId?: unknown } | null
  return event.origin === origin && data?.type === PANE_MESSAGE && typeof data.chatId === "string" && TURN_ID.test(data.chatId) ? data.chatId : null
}

/** Whether this page is a pane. Only in an effect or a handler, never while rendering. */
export const inPane = (): boolean => typeof window !== "undefined" && window.self !== window.top
