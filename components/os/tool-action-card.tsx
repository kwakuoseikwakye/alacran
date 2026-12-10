"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { ToolActionStatus } from "@/lib/tools/actions-store"
import { approveToolAction, discardToolAction } from "@/lib/tools/approve"

export type ToolActionView = {
  id: string
  summary: string
  botName: string
  toolLabel: string
  toolName: string
  arguments: Record<string, unknown>
  status: ToolActionStatus
  outside?: boolean
  result?: string
}

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v))
const TITLES: Record<ToolActionStatus, string> = { pending: "", running: "Running now", done: "Done", failed: "Didn't finish", discarded: "Not done" }

/** One action the assistant drafted for a connected tool: Approve runs exactly this call once; nothing else does. */
export function ToolActionCard({ companyId, action }: { companyId: string; action: ToolActionView }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const pending = action.status === "pending"

  async function decide(fn: typeof approveToolAction) {
    setBusy(true)
    setMessage(null)
    const result = await fn(companyId, action.id)
    setMessage(result.message)
    setBusy(false)
    router.refresh()
  }

  return (
    <section className="save-card" data-status={action.status} aria-label={action.summary}>
      <h3>{action.summary}</h3>
      <p>
        {action.botName} drafted this for {action.toolLabel} ({action.toolName}). {TITLES[action.status]}
      </p>
      {action.outside ? <p>Drafted after reading text from outside the company. Check it carefully before approving.</p> : null}
      <dl>
        {Object.entries(action.arguments).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{show(v)}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>Show exact data</summary>
        <pre>{JSON.stringify(action.arguments, null, 2)}</pre>
      </details>
      {action.result ? <p>{action.result}</p> : null}
      {pending ? (
        <div className="save-card-actions">
          <button type="button" disabled={busy} onClick={() => decide(approveToolAction)}>Approve</button>
          <button type="button" disabled={busy} onClick={() => decide(discardToolAction)}>Discard</button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  )
}
