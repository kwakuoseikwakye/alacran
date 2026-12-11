"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

const REFRESH_INTERVAL_MS = 15_000

export function AutoRefresh() {
  const router = useRouter()

  useEffect(() => {
    // A hidden window has nobody to show fresh state to: every refresh is a full server render.
    const id = setInterval(() => document.hidden || router.refresh(), REFRESH_INTERVAL_MS)
    return () => clearInterval(id)
  }, [router])

  return null
}
