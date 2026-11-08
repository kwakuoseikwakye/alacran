"use client"

import { useSyncExternalStore } from "react"
import type { SidebarBot } from "@/lib/os/nav"

/**
 * The open company's bots, for the toolbar. The toolbar sits in the root
 * layout, above the company layout that reads the bots, so the company's
 * <Shell> publishes them here after it mounts. Nothing is read twice.
 *
 * The server never publishes (it happens in an effect), so the server
 * snapshot is the same empty list a hydrating client starts with.
 */
let bots: SidebarBot[] = []
const listeners = new Set<() => void>()

export function setBotNav(next: SidebarBot[]) {
  bots = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => bots

export function useBotNav(): SidebarBot[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
