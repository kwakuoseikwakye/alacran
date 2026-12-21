"use client"

import { useEffect, useState } from "react"
import { doingOf } from "@/lib/chat-engine/doing"
import type { Step } from "@/lib/chat-engine/types"
import type { Activity } from "@/lib/chat/thread"
import { runningNow, StepItems } from "./step-list"
import { Tip } from "@/components/os/tip"

export const THINKING_PHRASES = ["Thinking it through", "Working it out", "Mulling it over", "Putting it together", "Checking the details", "Getting there"]

const KIND_WORD: Record<Activity, string> = { thinking: "Thinking", step: "Working", writing: "Writing", waiting: "Waiting for you" }
export const elapsedSeconds = (startedAt: string, nowMs: number): number => {
  const from = Date.parse(startedAt)
  return Number.isFinite(from) ? Math.max(0, Math.floor((nowMs - from) / 1000)) : 0
}
/** One phrase per 3 seconds of the answer's life; held on the first under reduced motion. */
export const phraseIndex = (elapsed: number, reduce: boolean): number => (reduce ? 0 : Math.floor(elapsed / 3) % THINKING_PHRASES.length)
export const showTimer = (seconds: number): boolean => seconds >= 3
export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`

const doingLine = ({ step, child }: NonNullable<ReturnType<typeof runningNow>>) => (child ? `${doingOf(step)} — ${doingOf(child)}` : doingOf(step))

/** What the line says: the running step, a rotating phrase, "Writing…", or that it is waiting. */
export function wordsFor(activity: Activity, steps: Step[], phrase: number): string {
  const running = runningNow(steps)
  if (activity === "waiting") return "Waiting for you"
  if (activity === "thinking") return `${THINKING_PHRASES[phrase % THINKING_PHRASES.length]}…`
  return activity === "step" && running ? `${doingLine(running)}…` : "Writing…"
}

/** What a screen reader hears: the running step (so each new one is announced), else the kind word. No phrase, no timer. */
export function announcedFor(activity: Activity, steps: Step[]): string {
  const running = runningNow(steps)
  return activity === "step" && running ? doingLine(running) : KIND_WORD[activity]
}

/** One live line while the bot works: its badge, what it is doing now, and (after 3s) how long. */
export function WorkingLine({ activity, steps, startedAt, glyph, color }: { activity: Activity; steps: Step[]; startedAt: string; glyph: string; color: string }) {
  const [seconds, setSeconds] = useState(0)
  const [open, setOpen] = useState(false)
  // Read in an effect, never in render: a render-time matchMedia is a hydration mismatch.
  const [reduce, setReduce] = useState(true)

  useEffect(() => {
    setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    const tick = () => setSeconds(elapsedSeconds(startedAt, Date.now()))
    tick()
    const clock = setInterval(tick, 1000)
    return () => clearInterval(clock)
  }, [startedAt])

  const words = wordsFor(activity, steps, phraseIndex(seconds, reduce))
  return (
    <div className="working-line" data-activity={activity}>
      <span className="working-badge" style={{ borderColor: color, color }} aria-hidden>
        {glyph}
      </span>
      <span role="status" className="working-status">
        <span className="sr-only">{announcedFor(activity, steps)}</span>
        <span className="working-words" data-shimmer={activity === "waiting" ? undefined : ""} aria-hidden>
          {words}
        </span>
      </span>
      {showTimer(seconds) ? (
        <span className="working-time" aria-hidden>
          {mmss(seconds)}
        </span>
      ) : null}
      {steps.length > 0 ? (
        <Tip text={open ? "Hide the steps" : "Show the steps it has taken so far"}>
          <button type="button" className="working-chevron" aria-expanded={open} aria-label="Show steps" onClick={() => setOpen((o) => !o)}>
            {open ? "▾" : "▸"}
          </button>
        </Tip>
      ) : null}
      {open ? (
        <div className="chat-steps working-steps">
          <StepItems steps={steps} />
        </div>
      ) : null}
    </div>
  )
}
