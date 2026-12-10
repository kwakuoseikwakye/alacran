"use client"

import { useSyncExternalStore } from "react"
import type { SidebarAssistant } from "@/lib/os/nav"

/**
 * The open company's assistant and its newest chats, for the toolbar. The
 * toolbar sits in the root layout, above the company layout that reads them,
 * so the company's <Shell> publishes them here after it mounts. Nothing is
 * read twice.
 *
 * The server never publishes (it happens in an effect), so the server
 * snapshot is the same empty value a hydrating client starts with.
 */
let assistant: SidebarAssistant | null = null
const listeners = new Set<() => void>()

export function setAssistantNav(next: SidebarAssistant | null) {
  assistant = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => assistant

export function useAssistantNav(): SidebarAssistant | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
