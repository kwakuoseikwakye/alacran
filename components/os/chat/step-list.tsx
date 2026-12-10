import { DiffView } from "@/components/diff-view"
import { capDetail, type Step } from "@/lib/chat-engine/types"

/** "38s", "2m 05s". */
export function durationLabel(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
}

/** "4 steps · 38s", "1 step · 2s"; the count alone when the times aren't known. */
export function stepsSummary(steps: Step[], startedAt?: string, endedAt?: string): string {
  const count = `${steps.length} ${steps.length === 1 ? "step" : "steps"}`
  const from = Date.parse(startedAt ?? steps[0]?.startedAt ?? "")
  const to = Date.parse(endedAt ?? steps.findLast((s) => s.endedAt)?.endedAt ?? "")
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? `${count} · ${durationLabel(to - from)}` : count
}

const STATUS_WORD: Record<Step["status"], string> = { running: "Working", done: "Done", failed: "Didn't work", denied: "Not allowed" }

/**
 * What the agent did while answering, as plain steps: open while it works, then one collapsed line under the
 * answer. A step's detail (a diff, a command's output) opens under it. Every detail is capped again here, so a
 * stored turn written before the cap still renders without hanging.
 */
export function StepList({ steps, live, startedAt, endedAt }: { steps: Step[]; live: boolean; startedAt?: string; endedAt?: string }) {
  if (steps.length === 0) return null
  return (
    <details className="chat-steps" open={live || undefined}>
      <summary>{live ? `Working · ${steps.length} ${steps.length === 1 ? "step" : "steps"}` : stepsSummary(steps, startedAt, endedAt)}</summary>
      <ol>
        {steps.map((step) => (
          <li key={step.id} className="chat-step" data-status={step.status}>
            <StepRow step={step} />
          </li>
        ))}
      </ol>
    </details>
  )
}

function StepRow({ step }: { step: Step }) {
  const status = <span className="chat-step-status">{STATUS_WORD[step.status]}</span>
  const diff = (step.kind === "edit" || step.kind === "create") && step.detail?.diff ? step.detail.diff : null
  const output = step.kind === "command" && step.detail?.output ? step.detail.output : null
  if (!diff && !output) {
    return (
      <p>
        <span className="chat-step-title">{step.title}</span> {status}
      </p>
    )
  }
  return (
    <details>
      <summary>
        <span className="chat-step-title">{step.title}</span> {status}
      </summary>
      {diff ? <DiffView oldText={capDetail(diff.before)} newText={capDetail(diff.after)} /> : <pre>{capDetail(output!)}</pre>}
    </details>
  )
}
