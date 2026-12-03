"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { deleteRoutine, runRoutine, saveRoutine, setRoutineOn } from "@/lib/assistant/actions"
import { EVERY_DAY, MAX_ROUTINES, ROUTINE_NAME_MAX, checkRoutineFields, type Routine, type RoutineLastRun } from "@/lib/assistant/routine-def"
import { MAX_MESSAGE_LENGTH } from "@/lib/chat/limits"

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
export const USAGE_NOTE = "Each run uses this company’s AI and counts toward your plan’s usage. Routines are paused by default on every computer."
export const START_NOTE = "Switching one on after its time today means it starts tomorrow; “Run now” runs it today."

export const daysLabel = (days: number[]) => (days.length === 7 ? "Every day" : days.map((d) => DAYS[d]).join(", "))

const OUTCOME_TEXT: Record<RoutineLastRun["outcome"], string> = {
  claimed: "running now",
  done: "done",
  failed: "didn’t finish",
  missed: "missed (Alacrán wasn’t open in time)",
  skipped: "skipped",
}
const STAMP = /^\d{4}-\d{2}-\d{2}$/
const utcDay = (stamp: string) => Date.UTC(+stamp.slice(0, 4), +stamp.slice(5, 7) - 1, +stamp.slice(8, 10))
/** A run's local date stamp as a person says it: "today", "yesterday", else "2 Dec" (with the year when it isn't this one). */
export function runDateText(date: string, today?: string): string {
  if (!STAMP.test(date)) return date
  if (today && STAMP.test(today)) {
    const days = (utcDay(today) - utcDay(date)) / 86_400_000
    if (days === 0) return "today"
    if (days === 1) return "yesterday"
  }
  const year = today?.slice(0, 4) === date.slice(0, 4) ? {} : { year: "numeric" as const }
  // UTC on both sides of the stamp, so server and client render the same words.
  return new Date(utcDay(date)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...year })
}
/** What the routine's row says about its last run, or null when it has never run on this computer. `today`: local date stamp. */
export const lastRunText = (run: RoutineLastRun | undefined, today?: string): string | null => (run ? `Last run ${runDateText(run.date, today)}, ${OUTCOME_TEXT[run.outcome]}.` : null)
/** The off switch's track needs an edge of its own: the primitive's off fill disappears on a card. */
export const SWITCH_OFF_EDGE = "data-[state=unchecked]:border-os-dim"
const chatHref = (companyId: string, chatId: string) => `/c/${encodeURIComponent(companyId)}/chat/${chatId}`

type Draft = { id?: string; name: string; prompt: string; time: string; days: number[] }
type Result = { ok: true } | { ok: false; message: string }

/** Validates on the client for a quick hint; the server checks again. Returns the sentence to show, or null when saved. */
export async function submitRoutine(save: (companyId: string, r: Draft) => Promise<Result>, companyId: string, draft: Draft): Promise<string | null> {
  const checked = checkRoutineFields(draft)
  if (!checked.ok) return checked.message
  const res = await save(companyId, { ...(draft.id ? { id: draft.id } : {}), ...checked.value })
  return res.ok ? null : res.message
}

const BLANK: Draft = { name: "", prompt: "", time: "08:00", days: EVERY_DAY }

function RoutineForm({ initial, companyId, onDone }: { initial: Draft; companyId: string; onDone: () => void }) {
  const router = useRouter()
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const toggleDay = (d: number) => setDraft((r) => ({ ...r, days: r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d].sort() }))
  return (
    <form
      className="grid gap-3 rounded-md border border-os-border p-3"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const message = await submitRoutine(saveRoutine, companyId, draft)
          setError(message)
          if (!message) {
            router.refresh()
            onDone()
          }
        })
      }}
    >
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Name</span>
        <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={ROUTINE_NAME_MAX} required />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Message</span>
        <span className="text-muted-foreground">What the assistant is asked each time it runs.</span>
        <Textarea value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} rows={4} maxLength={MAX_MESSAGE_LENGTH} required />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Time</span>
        <Input type="time" value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} required className="w-32" />
      </label>
      <fieldset className="grid gap-1 text-sm">
        <legend className="font-medium">Days</legend>
        <div className="flex flex-wrap gap-3">
          {DAYS.map((label, d) => (
            <label key={d} className="flex items-center gap-1">
              <input type="checkbox" checked={draft.days.includes(d)} onChange={() => toggleDay(d)} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save routine"}</Button>
        <Button type="button" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  )
}

type RowError = string | { message: string; chatId: string } | null

export function RoutineRow({ routine, on, startsTomorrow = false, lastRun, today, companyId }: { routine: Routine; on: boolean; startsTomorrow?: boolean; lastRun?: RoutineLastRun; today?: string; companyId: string }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<RowError>(null)
  const [pending, start] = useTransition()
  const act = (fn: () => Promise<Result | { ok: true; chatId: string } | { ok: false; message: string; chatId?: string }>) =>
    start(async () => {
      const res = await fn()
      if (!res.ok) return setError("chatId" in res && res.chatId ? { message: res.message, chatId: res.chatId } : res.message)
      setError(null)
      if ("chatId" in res) router.push(chatHref(companyId, res.chatId))
      else router.refresh()
    })
  if (editing) return <RoutineForm initial={routine} companyId={companyId} onDone={() => setEditing(false)} />
  const last = lastRunText(lastRun, today)
  return (
    <li className="grid gap-2 rounded-md border border-os-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">{routine.name}</p>
          <p className="text-sm text-muted-foreground">{routine.time} · {daysLabel(routine.days)}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={on} disabled={pending} className={SWITCH_OFF_EDGE} onCheckedChange={(next) => act(() => setRoutineOn(companyId, routine.id, next))} aria-label={`On this computer: ${routine.name}`} />
          {on ? "On this computer" : "Paused"}
        </label>
      </div>
      {on && startsTomorrow ? <p className="text-sm text-muted-foreground">Starts tomorrow — use Run now to run it today.</p> : null}
      {last ? (
        <p className="text-sm text-muted-foreground">
          {last}
          {lastRun?.chatId ? <> <Link className="underline" href={chatHref(companyId, lastRun.chatId)}>Open the chat</Link></> : null}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act(() => runRoutine(companyId, routine.id))}>Run now</Button>
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setEditing(true)}>Edit</Button>
        {confirming ? (
          <>
            <span className="self-center">Delete this routine?</span>
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => act(() => deleteRoutine(companyId, routine.id))}>Delete</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setConfirming(false)}>Keep</Button>
          </>
        ) : (
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => setConfirming(true)}>Delete</Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {typeof error === "string" ? error : error.message}
          {typeof error === "object" ? <> <Link className="underline" href={chatHref(companyId, error.chatId)}>Open the chat</Link></> : null}
        </p>
      ) : null}
    </li>
  )
}

/** The assistant's routines. `editable` is false for a folder the app only opens: the list is then plain text. */
export function RoutinesPanel({ companyId, routines, onIds, tomorrowIds = [], lastRuns = {}, today, skipped = 0, editable }: { companyId: string; routines: Routine[]; onIds: string[]; tomorrowIds?: string[]; lastRuns?: Record<string, RoutineLastRun>; today?: string; skipped?: number; editable: boolean }) {
  const [adding, setAdding] = useState(false)
  return (
    <div className="grid gap-4 text-sm">
      {editable ? <p className="text-muted-foreground">{USAGE_NOTE} {START_NOTE}</p> : null}
      {skipped ? <p role="note">{skipped === 1 ? "1 routine couldn’t be read." : `${skipped} routines couldn’t be read.`}</p> : null}
      {routines.length === 0 ? <p>No routines yet.</p> : null}
      {editable ? (
        <ul className="grid gap-2">
          {routines.map((r) => <RoutineRow key={r.id} routine={r} on={onIds.includes(r.id)} startsTomorrow={tomorrowIds.includes(r.id)} lastRun={lastRuns[r.id]} today={today} companyId={companyId} />)}
        </ul>
      ) : (
        <ul className="grid gap-1">{routines.map((r) => <li key={r.id}>{r.name} · {r.time} · {daysLabel(r.days)}</li>)}</ul>
      )}
      {editable ? (
        adding ? (
          <RoutineForm initial={BLANK} companyId={companyId} onDone={() => setAdding(false)} />
        ) : routines.length >= MAX_ROUTINES ? (
          <p className="text-muted-foreground">The assistant can have up to {MAX_ROUTINES} routines.</p>
        ) : (
          <div><Button type="button" onClick={() => setAdding(true)}>Add routine</Button></div>
        )
      ) : null}
    </div>
  )
}
