"use client"

import { useEffect, useState } from "react"
import { FolderInput } from "lucide-react"

const KEY = "alacran:migration-1.0-dismissed"

/** One-time "what the update moved" note. Dismissal is a per-viewer convenience, read in an effect so SSR and hydration agree. */
export function MigrationNotice({ lines }: { lines: string[] }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    try {
      if (localStorage.getItem(KEY) !== "1") setShown(true)
    } catch {
      setShown(true)
    }
  }, [])
  if (!shown) return null
  return (
    <section className="home-first-welcome" aria-label="What the update changed">
      <span className="home-first-welcome-icon" aria-hidden>
        <FolderInput />
      </span>
      <div>
        <p>What the update changed</p>
        {lines.map((l, i) => <span key={i}>{l}</span>)}
      </div>
      <button
        type="button"
        className="home-first-dismiss migration-dismiss"
        onClick={() => {
          try { localStorage.setItem(KEY, "1") } catch {}
          setShown(false)
        }}
      >
        Got it, hide this
      </button>
    </section>
  )
}
