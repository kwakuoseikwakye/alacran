"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { DiffView } from "@/components/diff-view"
import type { ChatCard, LiveAnswer } from "@/lib/chat/thread"
import { CHECKLIST_ITEM_MAX_CHARS, CHECKLIST_MAX_ITEMS, TERMINAL, type ChecklistItem, type TeamRun } from "@/lib/team/types"
import { GateCard } from "./gate-card"
import { PermissionCard, PROTECTED_PATHS } from "./permission-card"
import { TEAM_LABEL } from "./team-toggle"
import { WorkingLine } from "./working-line"

type LiveRun = TeamRun & { live?: LiveAnswer | null }
type DiffRow = { path: string; before: string | null; after: string | null }
type PermissionCardData = Extract<ChatCard, { kind: "permission" }>

export const POLL_MS = 1500
export const FAILED = "That didn't go through, so nothing changed. Try again."

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const isTerminal = (run: TeamRun) => TERMINAL.includes(run.status)
/** Finished, unsettled, and something changed: Approve and Undo apply. */
const settles = (run: TeamRun) => isTerminal(run) && !run.resolution && Object.keys(run.touched).length > 0
/**
 * Still worth asking about: the team is working. Once finished, one more read catches an Auto run saving itself;
 * after that nothing changes until a button does, and every button restarts the asking.
 */
export const keepsPolling = (run: TeamRun, seenFinished: boolean) => !isTerminal(run) || !seenFinished
/** A refusal's words: the runner's `message`, the local-only gate's `error`, or a plain sentence. */
export function refusalText(out: unknown): string {
  const o = out as { message?: unknown; error?: unknown } | null
  return typeof o?.message === "string" ? o.message : typeof o?.error === "string" ? o.error : FAILED
}

function headline(run: TeamRun): string {
  const files = plural(Object.keys(run.touched).length, "file")
  switch (run.status) {
    case "planning": return "The team is planning the work."
    case "awaiting-start": return "Here's the plan. Change any line, then press Start."
    case "building": return "The team is building."
    case "checking": return "The team is checking the work."
    case "waiting": return "The team needs your OK before it goes on."
    case "done": return `Done in ${plural(run.round, "round")} · ${files} changed`
    case "out-of-rounds": return `The team used all ${run.maxRounds} rounds · ${files} changed`
    default: return run.reason ?? "The team stopped."
  }
}

/** Plan, Build (with its round), Check: where the team is. */
function Strip({ run }: { run: TeamRun }) {
  const gate = run.status === "waiting" ? run.pendingGate?.role : undefined
  const at = run.status === "planning" || gate === "plan" ? "plan" : run.status === "checking" || gate === "check" ? "check" : "build"
  return (
    <ol className="team-strip" aria-label="Where the team is">
      <li aria-current={at === "plan" ? "step" : undefined}>{at === "plan" ? "Plan" : "Plan ✓"}</li>
      <li aria-current={at === "build" ? "step" : undefined}>
        Build{at === "plan" ? null : <span className="team-strip-round"> round {run.round} of {run.maxRounds}</span>}
      </li>
      <li aria-current={at === "check" ? "step" : undefined}>Check</li>
    </ol>
  )
}

/** The checklist, each line ticked once a check found it done. */
function Checklist({ run }: { run: TeamRun }) {
  return (
    <ul className="team-checklist">
      {run.checklist.map((item) => {
        const met = run.verdicts.find((v) => v.id === item.id)?.met
        return (
          <li key={item.id} data-met={met === undefined ? undefined : String(met)}>
            <span className="team-tick" aria-hidden>{met ? "✓" : "·"}</span>
            {item.text}
            {met === undefined ? null : <span className="sr-only">{met ? " (done)" : " (not done yet)"}</span>}
          </li>
        )
      })}
    </ul>
  )
}

/** The planner's checklist, every line editable before anything is built. */
function PlanEditor({ items, busy, act, note }: { items: ChecklistItem[]; busy: boolean; act: (body: Record<string, unknown>) => void; note: ReactNode }) {
  const [lines, setLines] = useState(() => items.map((i) => i.text))
  return (
    <>
      <ol className="team-plan">
        {lines.map((line, i) => (
          <li key={i}>
            <div className="team-plan-line">
              <input
                value={line}
                maxLength={CHECKLIST_ITEM_MAX_CHARS}
                aria-label={`Line ${i + 1}`}
                onChange={(e) => setLines((ls) => ls.map((l, j) => (j === i ? e.target.value : l)))}
              />
              <button
                type="button"
                aria-label={`Remove line ${i + 1}`}
                title="Remove this line"
                disabled={busy || lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ol>
      {note}
      <div className="save-card-actions">
        <button type="button" disabled={busy || lines.length >= CHECKLIST_MAX_ITEMS} onClick={() => setLines((ls) => [...ls, ""])}>
          Add a line
        </button>
        <button type="button" disabled={busy} onClick={() => act({ action: "cancel" })}>
          Cancel
        </button>
        <button type="button" className="save-card-keep" disabled={busy || !lines.some((l) => l.trim())} onClick={() => act({ action: "start", items: lines })}>
          Start
        </button>
      </div>
    </>
  )
}

export type TeamRunViewProps = {
  run: LiveRun
  diff?: DiffRow[] | null
  notice?: string | null
  busy?: boolean
  act: (body: Record<string, unknown>) => void
  answerPermission: (requestId: string, allow: boolean) => void
}

/** Pure: one team run as a card under the message that started it. */
export function TeamRunView({ run, diff, notice, busy = false, act, answerPermission }: TeamRunViewProps) {
  const settle = settles(run)
  const working = !isTerminal(run) && run.status !== "awaiting-start"
  const unmet = run.checklist.filter((item) => !run.verdicts.find((v) => v.id === item.id)?.met).map((item) => item.text)
  const kept = [...new Set(run.turns.flatMap((t) => t.keptChanges ?? []))]
  const live = run.live
  // While it works: whether the team will touch the person's unsaved files isn't known yet. Once finished, it is.
  const ownTouched = run.dirtyAtStart.filter((p) => p in run.touched)
  const dirty = isTerminal(run) ? (
    settle && ownTouched.length > 0 ? <p className="save-card-because">Approve also saves your own unsaved changes in: {ownTouched.join(", ")}</p> : null
  ) : run.dirtyAtStart.length > 0 ? (
    <p className="save-card-because">
      You have unsaved changes in {plural(run.dirtyAtStart.length, "file")}. If the team changes one of them, Approve saves your changes too.
    </p>
  ) : null
  const needsYou = run.status === "awaiting-start" || run.status === "waiting" || settle || (live?.cards ?? []).some((c) => c.kind === "permission" && c.outcome === "pending")
  return (
    <section className="save-card team-card" data-status={run.resolution ?? run.status} data-needs={needsYou || undefined} aria-label={TEAM_LABEL}>
      <p className="team-card-title">{headline(run)}</p>
      {working ? <Strip run={run} /> : null}
      {run.status === "awaiting-start" ? <PlanEditor items={run.checklist} busy={busy} act={act} note={dirty} /> : null}
      {run.checklist.length > 0 && run.status !== "awaiting-start" && !run.resolution ? <Checklist run={run} /> : null}
      {run.status === "out-of-rounds" && !run.resolution && unmet.length > 0 ? <p className="save-card-because">Not done yet: {unmet.join("; ")}</p> : null}
      {run.status === "awaiting-start" ? null : dirty}
      {live && working ? (
        <div className="team-card-live">
          {live.cards
            .filter((c): c is PermissionCardData => c.kind === "permission")
            .map((card) => (
              <PermissionCard
                key={card.requestId}
                card={card}
                protectedPaths={PROTECTED_PATHS}
                diff={live.steps.find((s) => s.id === card.stepId)?.detail?.diff}
                onAnswer={(allow) => {
                  if (!busy) answerPermission(card.requestId, allow)
                }}
              />
            ))}
          <WorkingLine activity={live.activity} steps={live.steps} startedAt={live.startedAt} glyph="T" color="var(--text-2)" />
        </div>
      ) : null}
      {run.status === "waiting" && run.pendingGate ? <GateCard card={run.pendingGate.card} onSettle={(approve) => {
            if (!busy) act({ action: "gate", approve })
          }} /> : null}
      {kept.length > 0 ? <p className="save-card-because">Left alone because someone else changed them: {kept.join(", ")}</p> : null}
      {run.resolution === "undone" ? (
        <p className="team-card-resolution">{`Undone.${run.leftAlone?.length ? ` Left alone because they changed since: ${run.leftAlone.join(", ")}` : ""}`}</p>
      ) : run.resolution ? (
        <p className="team-card-resolution">Saved.</p>
      ) : null}
      {settle && run.heldBecause ? <p className="save-card-because">{run.heldBecause}</p> : null}
      {settle && diff && diff.length > 0 ? (
        <div className="team-card-diff">
          {diff.map((row) => (
            <details key={row.path}>
              <summary>{row.path}</summary>
              <DiffView oldText={row.before ?? ""} newText={row.after ?? ""} />
            </details>
          ))}
        </div>
      ) : null}
      {notice ? (
        <p className="save-card-message" role="status">
          {notice}
        </p>
      ) : null}
      {working ? (
        <div className="save-card-actions">
          <button type="button" disabled={busy} onClick={() => act({ action: "stop" })}>
            Stop
          </button>
        </div>
      ) : run.status === "out-of-rounds" && !run.resolution ? (
        <div className="save-card-actions">
          {settle ? (
            <button type="button" disabled={busy} onClick={() => act({ action: "undo" })}>
              Undo
            </button>
          ) : null}
          <button type="button" disabled={busy} onClick={() => act({ action: "more" })}>
            Two more rounds
          </button>
          {settle ? (
            <button type="button" className="save-card-keep" disabled={busy} onClick={() => act({ action: "approve" })}>
              Approve what&apos;s done
            </button>
          ) : null}
        </div>
      ) : settle ? (
        <div className="save-card-actions">
          <button type="button" disabled={busy} onClick={() => act({ action: "undo" })}>
            Undo
          </button>
          <button type="button" className="save-card-keep" disabled={busy} onClick={() => act({ action: "approve" })}>
            Approve
          </button>
        </div>
      ) : null}
    </section>
  )
}

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null)
}

/** A team run under the message that started it, kept current by asking the app every 1.5 seconds while it can change. */
/** `onWorking`: told on every read whether this run still holds the company (not finished), for the message box. */
export function TeamRunCard({ companyId, runId, onWorking }: { companyId: string; runId: string; onWorking?: (runId: string, working: boolean) => void }) {
  const [run, setRun] = useState<LiveRun | null>(null)
  const [diff, setDiff] = useState<DiffRow[] | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Bumped after every action: re-read now, and poll again (Two more rounds makes a finished run live).
  const [reread, setReread] = useState(0)
  const base = `/api/team/${encodeURIComponent(companyId)}/${encodeURIComponent(runId)}`

  const working = useRef(onWorking)
  working.current = onWorking
  // ponytail: polling; move to the events stream if it ever shows in a profile.
  useEffect(() => {
    let alive = true
    let seenFinished = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      try {
        const res = await fetch(base)
        const out = (await readJson(res)) as { ok?: boolean; run?: LiveRun } | null
        if (!alive) return
        if (out?.ok && out.run) {
          setRun(out.run)
          working.current?.(runId, !isTerminal(out.run))
          const again = keepsPolling(out.run, seenFinished)
          seenFinished ||= isTerminal(out.run)
          if (!again) return
        } else if (res.status < 500) {
          setNotice(refusalText(out))
          return
        }
      } catch {
        // The app is busy or restarting: ask again.
      }
      if (alive) timer = setTimeout(load, POLL_MS)
    }
    void load()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [base, runId, reread])

  const wantsDiff = run !== null && settles(run)
  useEffect(() => {
    if (!wantsDiff) return
    let alive = true
    void fetch(`${base}?diff=1`)
      .then(readJson)
      .then((out) => {
        const o = out as { ok?: boolean; diff?: DiffRow[] } | null
        if (alive && o?.ok && Array.isArray(o.diff)) setDiff(o.diff)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // Read again after every action: a refused Approve means the files moved under the shown diff.
  }, [base, wantsDiff, reread])

  // Set synchronously: a second click lands before the re-render that disables the buttons.
  const inFlight = useRef(false)
  async function post(url: string, body: object) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setNotice(null)
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      const out = (await readJson(res)) as { ok?: boolean } | null
      if (!res.ok || !out?.ok) setNotice(refusalText(out))
    } catch {
      setNotice(FAILED)
    }
    inFlight.current = false
    setBusy(false)
    setReread((n) => n + 1)
  }

  if (!run) return notice ? <p className="chat-note">{notice}</p> : null
  return (
    <TeamRunView
      run={run}
      diff={diff}
      notice={notice}
      busy={busy}
      act={(body) => void post(base, body)}
      answerPermission={(requestId, allow) => {
        if (run.activeChatId) void post(`/api/chat/${encodeURIComponent(companyId)}/${encodeURIComponent(run.activeChatId)}/permission`, { requestId, allow })
      }}
    />
  )
}
