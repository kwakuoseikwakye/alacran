/**
 * Claude Code's usage limits, read from the `rate_limit_event` lines its own CLI already prints during a
 * stream-json chat answer (`{type:"rate_limit_event", rate_limit_info:{rateLimitType, status, utilization?,
 * resetsAt?}}`). Nothing here asks anyone anything: a reading is only as fresh as the last answer.
 *
 * Pure and isomorphic, so the page, the menu and the store read one shape. Every field is copied only when it
 * is a value this app knows; an unknown window, status or field is dropped, never guessed.
 */
export type LimitType = "five_hour" | "seven_day" | "seven_day_opus" | "seven_day_sonnet"
export type LimitStatus = "allowed" | "allowed_warning" | "rejected"
/** One window, as stored: `at` is when the answer reported it, `resetsAt` an ISO time. */
export type LimitWindow = { type: LimitType; at: string; status?: LimitStatus; utilization?: number; resetsAt?: string }

export const LIMIT_LABEL: Record<LimitType, string> = {
  five_hour: "5-hour limit",
  seven_day: "Weekly limit",
  seven_day_opus: "Weekly Opus",
  seven_day_sonnet: "Weekly Sonnet",
}

export const LIMIT_STATUS_TEXT: Record<LimitStatus, string> = {
  allowed: "Within your limit",
  allowed_warning: "Close to your limit",
  rejected: "Limit reached",
}

const isDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v))

/** A stored window, validated: only known values survive, and one with neither a status nor a utilization is dropped. */
export function limitWindow(raw: unknown): LimitWindow | null {
  const r = raw as Partial<Record<keyof LimitWindow, unknown>> | null
  if (!r || typeof r !== "object" || typeof r.type !== "string" || !Object.hasOwn(LIMIT_LABEL, r.type) || !isDate(r.at)) return null
  const status = typeof r.status === "string" && Object.hasOwn(LIMIT_STATUS_TEXT, r.status) ? (r.status as LimitStatus) : undefined
  const utilization = typeof r.utilization === "number" && Number.isFinite(r.utilization) && r.utilization >= 0 && r.utilization <= 1 ? r.utilization : undefined
  if (status === undefined && utilization === undefined) return null
  return {
    type: r.type as LimitType,
    at: new Date(r.at).toISOString(),
    ...(status ? { status } : {}),
    ...(utilization !== undefined ? { utilization } : {}),
    ...(isDate(r.resetsAt) ? { resetsAt: new Date(r.resetsAt).toISOString() } : {}),
  }
}

/** Epoch seconds, and nothing that would need guessing (milliseconds would land thousands of years out). */
const fromEpochSeconds = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1e11 ? new Date(v * 1000).toISOString() : undefined)

/** The windows one answer reported, read only from `rate_limit_event`s; a window reported twice keeps its last. */
export function windowsFromEvents(events: unknown[], at: Date): LimitWindow[] {
  const byType = new Map<LimitType, LimitWindow>()
  for (const e of events) {
    const o = e as { type?: unknown; rate_limit_info?: Record<string, unknown> } | null
    if (!o || o.type !== "rate_limit_event" || !o.rate_limit_info || typeof o.rate_limit_info !== "object") continue
    const info = o.rate_limit_info
    const w = limitWindow({ type: info.rateLimitType, at: at.toISOString(), status: info.status, utilization: info.utilization, resetsAt: fromEpochSeconds(info.resetsAt) })
    if (w) byType.set(w.type, w)
  }
  return [...byType.values()]
}

/** True once a window's reset has passed: its figure is no longer known. */
export const hasReset = (w: LimitWindow, now: Date) => w.resetsAt !== undefined && Date.parse(w.resetsAt) <= now.getTime()

/**
 * "N% left" for the most-used window, from windows that report a utilization AND a reset still ahead;
 * null when none does. A figure from before a reset is not a known figure.
 */
export function percentLeft(windows: LimitWindow[], now: Date): number | null {
  const known = windows.filter((w) => w.utilization !== undefined && w.resetsAt !== undefined && !hasReset(w, now))
  if (known.length === 0) return null
  return 100 - Math.round(Math.max(...known.map((w) => w.utilization!)) * 100)
}
