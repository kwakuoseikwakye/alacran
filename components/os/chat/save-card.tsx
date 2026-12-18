"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { ProposalStatus, ProposalView } from "@/lib/memory-core/proposals"
import { discardMemoryProposal, keepMemoryProposal } from "@/lib/memory-core/actions"
import { burst } from "@/components/os/motion"

export type CardMode = "view" | "editing" | "decided"

/**
 * An open editor stays open across the page's 15-second refresh while the
 * proposal is still waiting; only a real decision (here or in the tray)
 * closes it (AC18).
 */
export function cardMode(local: "view" | "editing", status: ProposalStatus): CardMode {
  return status === "pending" ? local : "decided"
}

/**
 * "Save to your company file?" — the one card for a waiting fact, in the chat
 * and in the tray alike. Both call the same core, so a decision in one shows
 * in the other on the next view.
 */
export function SaveCard({ companyId, proposal }: { companyId: string; proposal: ProposalView }) {
  const router = useRouter()
  const [local, setLocal] = useState<"view" | "editing">("view")
  const [edits, setEdits] = useState<string[]>(() => proposal.changes.map((c) => c.now))
  const [decided, setDecided] = useState<{ status: ProposalStatus; values?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const status = proposal.status !== "pending" ? proposal.status : (decided?.status ?? "pending")
  const mode = cardMode(local, status)

  async function keep(button?: Element) {
    setBusy(true)
    setMessage(null)
    const edited = mode === "editing" ? edits : undefined
    const result = await keepMemoryProposal(companyId, proposal.id, edited)
    setBusy(false)
    if (result.ok) {
      void burst(button ?? null)
      setDecided({ status: "kept", values: edited })
      router.refresh()
    } else {
      setMessage(result.message)
    }
  }

  async function discard() {
    setBusy(true)
    setMessage(null)
    const result = await discardMemoryProposal(companyId, proposal.id)
    setBusy(false)
    if (result.ok) {
      setDecided({ status: "discarded" })
      router.refresh()
    } else {
      setMessage(result.message)
    }
  }

  const title = status === "kept" ? "Saved to your company file" : status === "discarded" ? "Not saved" : "Save to your company file?"
  if (mode === "decided") {
    // A settled card stays in the chat as a one-line record.
    const labels = proposal.changes.map((c) => c.label).join(", ")
    return (
      <section className="save-card save-card-settled" data-status={status} aria-label={title}>
        <p>
          {title} · {labels}
        </p>
        {proposal.outside ? <p className="save-card-outside">From a message someone sent.</p> : null}
      </section>
    )
  }

  const because = proposal.because || (proposal.quote ? "what you just said" : proposal.outside ? "a message someone sent" : "what Alacrán read in your files")

  return (
    <section className="save-card" data-status={status} aria-label={title}>
      <h3>{title}</h3>
      <dl>
        {proposal.changes.map((change, i) => (
          <div key={i}>
            <dt>{change.label}</dt>
            <dd>
              <s>{change.wasText}</s>
              {mode === "editing" ? (
                <input
                  value={edits[i] ?? ""}
                  aria-label={`New wording for ${change.label}`}
                  onChange={(e) => setEdits((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
                />
              ) : (
                <span>{decided?.values?.[i] ?? change.now}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="save-card-because">Because: {because}</p>
      {proposal.quote ? <p className="save-card-quote">You said: “{proposal.quote}”</p> : null}
      {proposal.outside ? <p className="save-card-outside">This may have come from a message someone sent, not from you.</p> : null}
      <div className="save-card-actions">
        <button type="button" className="save-card-keep" onClick={(e) => keep(e?.currentTarget)} disabled={busy}>
          Keep
        </button>
        <button type="button" onClick={() => setLocal(mode === "editing" ? "view" : "editing")} disabled={busy}>
          {mode === "editing" ? "Don't change" : "Change"}
        </button>
        <button type="button" onClick={discard} disabled={busy}>
          Discard
        </button>
      </div>
      {message ? <p className="save-card-message">{message}</p> : null}
    </section>
  )
}
