"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import type { ToolActionStatus } from "@/lib/tools/actions-store"
import { approveToolAction, discardToolAction } from "@/lib/tools/approve"
import { DiffView } from "@/components/diff-view"
import { burst } from "@/components/os/motion"

export type ToolActionView = {
  id: string
  summary: string
  assistantName: string
  toolLabel: string
  toolName: string
  arguments: Record<string, unknown>
  status: ToolActionStatus
  outside?: boolean
  result?: string
  /** A skill drafted in chat: every file it would add, in full, from the app's store. */
  files?: { path: string; text: string }[]
}

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v))
const TITLES: Record<ToolActionStatus, string> = { pending: "", running: "Running now", done: "Done", failed: "Didn't finish", discarded: "Not done" }

/**
 * One action the assistant drafted for a connected tool: Approve runs exactly this call once; nothing else does.
 * Every field comes from the app's store, never the model's reply. A settled one stays in the chat as one line.
 */
export function ToolActionCard({ companyId, action }: { companyId: string; action: ToolActionView }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const pending = action.status === "pending"
  const settled = action.status === "done" || action.status === "failed" || action.status === "discarded"

  async function decide(fn: typeof approveToolAction, button?: Element) {
    setBusy(true)
    setMessage(null)
    const result = await fn(companyId, action.id)
    if (result.ok && fn === approveToolAction) void burst(button ?? null)
    setMessage(result.message)
    setBusy(false)
    router.refresh()
  }

  if (settled) {
    return (
      <section className="save-card save-card-settled" data-status={action.status} aria-label={action.summary}>
        <p>
          {TITLES[action.status]}: {action.summary}
        </p>
        {action.result ? (
          <details>
            <summary>What happened</summary>
            <p>{action.result}</p>
          </details>
        ) : null}
        {action.outside ? <p className="save-card-outside">Drafted after reading text from outside the company.</p> : null}
        {message ? <p role="status">{message}</p> : null}
      </section>
    )
  }

  if (action.files) {
    return (
      <section className="save-card" data-status={action.status} aria-label={action.summary}>
        <h3>{action.summary}</h3>
        <p>
          {action.assistantName} drafted this skill from your chat. Every AI your company uses would follow it. Nothing is in your company until you approve it.
        </p>
        {action.outside ? <p className="save-card-outside">Drafted after reading text from outside the company. Check it carefully before approving.</p> : null}
        {action.files.map((file) => (
          <figure key={file.path} className="skill-draft-file">
            <figcaption>{file.path}</figcaption>
            <DiffView oldText="" newText={file.text} />
          </figure>
        ))}
        {action.result ? <p>{action.result}</p> : null}
        {pending ? (
          <div className="save-card-actions">
            <button type="button" className="save-card-keep" disabled={busy} onClick={(e) => decide(approveToolAction, e?.currentTarget)} title="Writes these files into your company and saves them">
              Approve
            </button>
            <button type="button" disabled={busy} onClick={() => decide(discardToolAction)} title="Throws this draft away. Nothing is written">
              Not now
            </button>
          </div>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
      </section>
    )
  }

  return (
    <section className="save-card" data-status={action.status} aria-label={action.summary}>
      <h3>{action.summary}</h3>
      <p>
        {action.assistantName} drafted this for {action.toolLabel} ({action.toolName}). {TITLES[action.status]}
      </p>
      {action.outside ? <p className="save-card-outside">Drafted after reading text from outside the company. Check it carefully before approving.</p> : null}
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
          <button type="button" disabled={busy} onClick={(e) => decide(approveToolAction, e?.currentTarget)}>Approve</button>
          <button type="button" disabled={busy} onClick={() => decide(discardToolAction)}>Discard</button>
        </div>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  )
}
