"use client"

import { useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { markChatRead } from "@/lib/assistant/actions"
import { refreshChatSignals } from "@/components/os/chat-marks"

/**
 * Opening a chat marks it read, and answers the red dot of a question it ended in. Only this mounted effect clears the marker: a server
 * render, a route prefetch or a hover must never, or merely looking would read it.
 */
export function ClearUnread({ companyId, chatId }: { companyId: string; chatId: string }) {
  const router = useRouter()
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return // Strict Mode runs effects twice in dev
    started.current = true
    void markChatRead(companyId, chatId).then((res) => {
      // So the sidebar's dots go; nothing to do when it was already read.
      if (!res.ok || !res.cleared) return
      router.refresh()
      void refreshChatSignals()
    })
  }, [companyId, chatId, router])
  return null
}
