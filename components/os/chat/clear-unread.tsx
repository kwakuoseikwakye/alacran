"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { markChatRead } from "@/lib/assistant/actions"

/**
 * Opening a chat marks it read. Only this mounted effect clears the marker: a server
 * render, a route prefetch or a hover must never, or merely looking would read it.
 */
export function ClearUnread({ companyId, chatId }: { companyId: string; chatId: string }) {
  const router = useRouter()
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return // Strict Mode runs effects twice in dev
    started.current = true
    void markChatRead(companyId, chatId).then((res) => {
      if (res.ok && res.cleared) router.refresh() // so the sidebar's dot goes; nothing to do when it was already read
    })
  }, [companyId, chatId, router])
  return null
}
