import { SLUG_PATTERN } from "@/lib/os/departments/rules"
import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"

/**
 * The company's one assistant: small, client-safe pieces. Everything that
 * reads or writes a file lives in settings.ts / mutations.ts.
 */

/** NUL and C0 controls other than tab, newline and carriage return, plus DEL: never part of text a person wrote. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
export const stripControl = (s: string) => s.replace(CONTROL, "")

/** One line, no control characters, bounded. */
export const oneLine = (s: string, max: number) => {
  const flat = s.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

/** A routine id (and any other app-made slug): lowercase words joined by single hyphens, at most 40 chars. */
export const isSlug = (s: unknown): s is string => typeof s === "string" && s.length <= 40 && SLUG_PATTERN.test(s)

/** At most this many of the company's skills are named in a chat prompt. */
export const ASSISTANT_SKILLS_MAX = 30

export const ASSISTANT_COLOR: string = DEPARTMENT_PALETTE[0].hex

/** What the person called their assistant, else "Assistant". */
export const assistantDisplayName = (persona: { assistantName?: string } | null | undefined) => persona?.assistantName?.trim() || "Assistant"

/** Said where the company's AI can't use connected tools in chat (the executor does not enforce a tool scope). */
export const TERMINAL_ONLY_NOTE = "This company’s AI can’t use connected tools in chat yet. Tools work from Terminal only."

/** The chat's tools line, true only where the executor enforces the scope that makes it true. */
export const TOOLS_IN_CHAT_RULE = "It reads freely and asks before it sends or changes anything."

/** The same line once an app reached by a command (Google, Outlook, GitHub, Beeper) is among them: there it is an
 *  instruction to the AI, not something the app can hold it to, so the words say "told". */
export const APPS_IN_CHAT_RULE = "It reads freely, and is told to show you a draft before it sends or changes anything."

/** A skill's "when it gets used": one line, at most this long. */
export const SKILL_DESCRIPTION_MAX = 160
