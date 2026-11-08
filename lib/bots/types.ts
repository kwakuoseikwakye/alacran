import type { AiExecutorId } from "@/lib/ai-executors"
import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"

export const DEFAULT_BOT_SLUG = "assistant"
// Mirrors lib/os/departments/rules.ts SLUG_PATTERN; max 40 chars.
export const BOT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const SOUL_MAX_CHARS = 8_000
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
