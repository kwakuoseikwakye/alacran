"use client"

import { useEffect, useState } from "react"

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
    <section className="home-first-welcome" aria-label="What the update changed" role="status">
      <div>
        <h2>What the update changed</h2>
        {lines.map((l) => <span key={l} style={{ display: "block" }}>{l}</span>)}
        <button
          type="button"
          onClick={() => {
            try { localStorage.setItem(KEY, "1") } catch {}
            setShown(false)
          }}
        >
          Got it
        </button>
      </div>
    </section>
  )
}
