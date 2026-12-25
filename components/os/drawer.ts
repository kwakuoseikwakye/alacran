import { useEffect, useState, type RefObject } from "react"

/** The drawer on screen, by name; null when none is. */
let shown: string | null = null

/**
 * Whether the same drawer was already up as this one first drew. Each chat is its own page, so moving to another chat
 * with Files or Skills open makes a new copy of the drawer. That copy is the same drawer going on: it doesn't slide in
 * again (`data-kept`, globals.css) or take the focus from the chat, and it picks up where the last one was.
 */
export function useDrawer(name: string, heading: RefObject<HTMLElement | null>): boolean {
  const [kept] = useState(() => shown === name)
  useEffect(() => {
    shown = name
    if (!kept) heading.current?.focus()
    return () => {
      shown = null
    }
  }, [name, kept, heading])
  return kept
}
