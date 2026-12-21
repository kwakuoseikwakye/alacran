import { DiffView } from "@/components/diff-view"
import { Thinking } from "@/components/os/thinking"
import { capDetail, type Step } from "@/lib/chat-engine/types"

/** "38s", "2m 05s". */
export function durationLabel(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
}

/**
 * "Worked for 38s" from the answer's saved start and end, or its steps' own; null when neither is known. Never from
 * the question's time: an answer saved at quit or reload is written long after it stopped (a real one read 560m).
 */
export function workedFor(steps: Step[], startedAt?: string, endedAt?: string): string | null {
  const from = Date.parse(startedAt ?? steps[0]?.startedAt ?? "")
  const to = Date.parse(endedAt ?? steps.findLast((s) => s.endedAt)?.endedAt ?? "")
  return Number.isFinite(from) && Number.isFinite(to) && to >= from ? `Worked for ${durationLabel(to - from)}` : null
}

/** "Worked for 38s · 4 steps", "Worked for 2s · 1 step"; the count alone when the times aren't known. */
export function stepsSummary(steps: Step[], startedAt?: string, endedAt?: string): string {
  const top = nestSteps(steps)
  const count = `${top.length} ${top.length === 1 ? "step" : "steps"}`
  const worked = workedFor(steps, startedAt, endedAt)
  return worked ? `${worked} · ${count}` : count
}

/** Top-level steps in order; a step whose `parent` names a step in the list goes under it, an orphan stays top-level. */
export function nestSteps(steps: Step[]): Array<{ step: Step; children: Step[] }> {
  const ids = new Set(steps.map((s) => s.id))
  const kids = new Map<string, Step[]>()
  const top: Step[] = []
  for (const step of steps) {
    if (step.parent && ids.has(step.parent)) kids.set(step.parent, [...(kids.get(step.parent) ?? []), step])
    else top.push(step)
  }
  return top.map((step) => ({ step, children: kids.get(step.id) ?? [] }))
}

/** The one step the live lines describe: the last running top-level step, and for a subagent its last running child. */
export function runningNow(steps: Step[]): { step: Step; child?: Step } | undefined {
  const top = nestSteps(steps).findLast((n) => n.step.status === "running")
  return top && { step: top.step, child: top.step.kind === "agent" ? top.children.findLast((c) => c.status === "running") : undefined }
}

const STATUS_WORD: Record<Step["status"], string> = { running: "Working", done: "Done", failed: "Didn't work", denied: "Not allowed" }

/**
 * Back-to-back steps with the same title and outcome, as one line with a count ("Ran cat LEARNINGS.md ×3"). The
 * group keeps its last step, so the detail it opens is the newest.
 */
export function groupSteps(steps: Step[], hasChildren: (step: Step) => boolean = () => false): Array<{ step: Step; count: number }> {
  const out: Array<{ step: Step; count: number }> = []
  for (const step of steps) {
    const last = out.at(-1)
    // A step with children never merges: its survivor would carry only its own children.
    if (last && !hasChildren(step) && !hasChildren(last.step) && last.step.title === step.title && last.step.status === step.status) out[out.length - 1] = { step, count: last.count + 1 }
    else out.push({ step, count: 1 })
  }
  return out
}

/**
 * What the agent did while answering, folded to one line above the answer. While it works the line is what it is
 * doing now (the running step, else "Writing…"), so the answer doesn't jump as steps arrive; after, "Worked for
 * <time> · <n> steps", and an answer that took no steps still says how long it worked. Opening
 * it lists the steps, and a step's detail (a diff, a command's output) opens under it. Every detail is capped again
 * here, so a stored turn written before the cap still renders without hanging.
 */
export function StepList({ steps, live, startedAt, endedAt }: { steps: Step[]; live: boolean; startedAt?: string; endedAt?: string }) {
  if (steps.length === 0) {
    const worked = live ? null : workedFor(steps, startedAt, endedAt)
    return worked ? <p className="chat-steps chat-worked">{worked}</p> : null
  }
  const now = runningNow(steps)?.step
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
  const nested = nestSteps(steps)
  const kids = new Map(nested.map((n) => [n.step.id, n.children]))
  const has = (s: Step) => (kids.get(s.id)?.length ?? 0) > 0
  return <ol>{rows(groupSteps(nested.map((n) => n.step), has), kids)}</ol>
}

function rows(groups: Array<{ step: Step; count: number }>, kids: Map<string, Step[]>, top = true) {
  return groups.map(({ step, count }) => {
    const children = kids.get(step.id) ?? []
    return (
      <li key={step.id} className="chat-step" data-status={step.status}>
        {children.length > 0 ? (
          <details className="chat-step-group" open={step.status === "running" || undefined}>
            <summary>
              <span className="chat-step-title">{step.title}</span> · {children.length} {children.length === 1 ? "step" : "steps"}{" "}
              <span className="chat-step-status">{STATUS_WORD[step.status]}</span>
            </summary>
            <ol>{rows(groupSteps(children), new Map(), false)}</ol>
          </details>
        ) : (
          <StepRow step={step} count={count} orphan={top && !!step.parent} />
        )}
      </li>
    )
  })
}

function StepRow({ step, count, orphan }: { step: Step; count: number; orphan?: boolean }) {
  // A subagent's step whose parent isn't in the list is shown flat; say whose work it is.
  const status = (
    <>
      {orphan ? <><span className="chat-step-status">(subagent)</span>{" "}</> : null}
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
