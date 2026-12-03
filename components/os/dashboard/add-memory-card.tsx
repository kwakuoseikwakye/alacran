"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Sparkles } from "lucide-react"
import { addCompanyMemory } from "@/lib/adopt-folder"

/**
 * Shown in place of the first-run hero for a company that started empty (no AGENTS.md, no CLAUDE.md): the hero's
 * steps assume the starter's commands exist. Driven by what is on disk, so it shows in both modes. Adds only what
 * is missing; the page re-reads on success and the card is gone.
 */
export function AddMemoryCard({ companyId, companyName }: { companyId: string; companyName: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function add() {
    setBusy(true)
    setMessage(null)
    const result = await addCompanyMemory(companyId).catch(() => ({ ok: false as const, message: "That didn't go through, so nothing was added. Try again." }))
    setBusy(false)
    if (result.ok) router.refresh()
    else setMessage(result.message)
  }

  return (
    <section className="home-first-welcome first-run-hero" aria-labelledby="add-memory-title">
      <span className="home-first-welcome-icon">
        <Sparkles aria-hidden />
      </span>
      <div>
        <p>Start here</p>
        <h2 id="add-memory-title">Add company memory</h2>
        <span>{companyName} started empty. This adds folders for its facts, decisions and notes, and starter skills. Nothing you already have is changed.</span>
        {message ? <span role="status">{message}</span> : null}
      </div>
      <button type="button" className="home-first-cta" onClick={add} disabled={busy}>
        {busy ? "Adding…" : "Add company memory"}
      </button>
    </section>
  )
}
