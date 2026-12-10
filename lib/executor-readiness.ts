import type { ToolStatus } from "@/lib/connect/connect-status-impl"
import { DEFAULT_AI_EXECUTOR_ID } from "@/lib/ai-executors"

/** What a tile says about an AI: one of three words, never the raw detail. */
export type Readiness = "ready" | "needs-sign-in" | "not-installed"

export const READINESS_TEXT: Record<Readiness, string> = {
  ready: "Ready",
  "needs-sign-in": "Needs sign-in",
  "not-installed": "Not installed",
}

/** What a picker says under an AI that isn't set up yet, before the Connected tools link. */
export const NOT_READY_TEXT: Record<Exclude<Readiness, "ready">, string> = {
  "needs-sign-in": "Not signed in yet.",
  "not-installed": "Not installed yet.",
}
export const FINISH_SETUP = "Finish setup in Connected tools"

export function readinessOf(s: ToolStatus): Readiness {
  return s.connected ? "ready" : s.needsSignIn ? "needs-sign-in" : "not-installed"
}

export function readinessMap(list: ToolStatus[]): Record<string, Readiness> {
  return Object.fromEntries(list.map((s) => [s.id, readinessOf(s)]))
}

/**
 * Which AI agents a list shows. Advanced mode shows every one; simple mode shows the default and any
 * that is installed — hidden until real, then always shown (v72), the same as Connected tools.
 */
export function visibleAiStatuses(list: ToolStatus[], advanced: boolean): ToolStatus[] {
  return advanced ? list : list.filter((s) => s.id === DEFAULT_AI_EXECUTOR_ID || readinessOf(s) !== "not-installed")
}
