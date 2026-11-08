import type { AiExecutorId } from "@/lib/ai-executors"
import { SLUG_PATTERN } from "@/lib/os/departments/rules"
import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"

export const DEFAULT_BOT_SLUG = "assistant"
// Same shape as departments (rules.ts imports only the pure palette); max 40 chars.
export const BOT_SLUG_PATTERN = SLUG_PATTERN
export const SOUL_MAX_CHARS = 8_000
/** NUL and C0 controls other than tab, newline and carriage return, plus DEL: never part of instructions a person wrote. */
const SOUL_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
export const stripSoulControl = (s: string) => s.replace(SOUL_CONTROL, "")
export const DEFAULT_BOT_COLOR: string = DEPARTMENT_PALETTE[0].hex

export type BotDef = {
  slug: string
  name: string
  color: string
  agent: AiExecutorId | null
  skills: string[]
  tools: string[]
  routines: unknown[]
  voice: Record<string, unknown>
  soul: string
  implicit: boolean
  /** bot.yaml names an agent this app no longer offers (`agent` is then null); kept so settings can say so. */
  retiredAgent?: string
}

export const isBotSlug = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 40 && BOT_SLUG_PATTERN.test(s)

export function implicitAssistant(): BotDef {
  return {
    slug: DEFAULT_BOT_SLUG,
    name: "Assistant",
    color: DEFAULT_BOT_COLOR,
    agent: null,
    skills: [],
    tools: [],
    routines: [],
    voice: {},
    soul: "",
    implicit: true,
  }
}

/** Who the bot is to the person: the implicit Assistant answers to the name they gave it, any other bot to its own. */
export const botDisplayName = (bot: { name: string; implicit?: boolean }, persona: { assistantName?: string } | null) =>
  bot.implicit && persona?.assistantName ? persona.assistantName : bot.name
