import { DiffView } from "@/components/diff-view"
import { Thinking } from "@/components/os/thinking"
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
 * Back-to-back steps with the same title and outcome, as one line with a count ("Ran cat LEARNINGS.md ×3"). The
 * group keeps its last step, so the detail it opens is the newest.
 */
export function groupSteps(steps: Step[]): Array<{ step: Step; count: number }> {
  const out: Array<{ step: Step; count: number }> = []
  for (const step of steps) {
    const last = out.at(-1)
    if (last && last.step.title === step.title && last.step.status === step.status) out[out.length - 1] = { step, count: last.count + 1 }
    else out.push({ step, count: 1 })
  }
  return out
}

/**
 * What the agent did while answering, folded to one line. While it works the line is what it is doing now (the
 * running step, else "Writing…"), so the answer doesn't jump as steps arrive; after, "<n> steps · <time>". Opening
 * it lists the steps, and a step's detail (a diff, a command's output) opens under it. Every detail is capped again
 * here, so a stored turn written before the cap still renders without hanging.
 */
export function StepList({ steps, live, startedAt, endedAt }: { steps: Step[]; live: boolean; startedAt?: string; endedAt?: string }) {
  if (steps.length === 0) return null
  const now = steps.findLast((s) => s.status === "running")
  return (
    <details className="chat-steps" data-live={live || undefined}>
      <summary>
        {live ? (
          <>
            <Thinking label="Working" />
            <span className="chat-steps-now">{now ? now.title : "Writing…"}</span>
          </>
        ) : (
          stepsSummary(steps, startedAt, endedAt)
        )}
      </summary>
      <StepItems steps={steps} />
    </details>
  )
}

/** The step lines themselves, for the folded list and for the working line's chevron. */
export function StepItems({ steps }: { steps: Step[] }) {
  return (
    <ol>
      {groupSteps(steps).map(({ step, count }) => (
        <li key={step.id} className="chat-step" data-status={step.status}>
          <StepRow step={step} count={count} />
        </li>
      ))}
    </ol>
  )
}

function StepRow({ step, count }: { step: Step; count: number }) {
  const status = (
    <>
      {count > 1 ? <span className="chat-step-count">×{count}</span> : null} <span className="chat-step-status">{STATUS_WORD[step.status]}</span>
    </>
  )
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
