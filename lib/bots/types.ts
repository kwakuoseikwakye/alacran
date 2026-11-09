import type { AiExecutorId } from "@/lib/ai-executors"
import type { Routine } from "./routine-def"
import { MAX_NAME, SLUG_PATTERN } from "@/lib/os/departments/rules"
import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"

export const DEFAULT_BOT_SLUG = "assistant"
// Same shape as departments (rules.ts imports only the pure palette); max 40 chars.
export const BOT_SLUG_PATTERN = SLUG_PATTERN
export const SOUL_MAX_CHARS = 8_000
/** NUL and C0 controls other than tab, newline and carriage return, plus DEL: never part of instructions a person wrote. */
const SOUL_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
export const stripSoulControl = (s: string) => s.replace(SOUL_CONTROL, "")
export const DEFAULT_BOT_COLOR: string = DEPARTMENT_PALETTE[0].hex

/** At most this many of a bot's skills are named in its chat prompt (Ruling 6). */
export const BOT_SKILLS_MAX = 30

/** The name rules, shared by the server and the review step: the trimmed name, or the sentence saying why not. */
export function checkBotName(raw: string): { ok: true; name: string } | { ok: false; message: string } {
  const name = raw.trim()
  if (!name) return { ok: false, message: "Give the bot a name." }
  if (name.length > MAX_NAME) return { ok: false, message: `Keep the name to ${MAX_NAME} characters or fewer.` }
  if (/[/\\]/.test(name)) return { ok: false, message: "The name can't contain a slash." }
  if (name.startsWith(".")) return { ok: false, message: "The name can't start with a dot." }
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, message: "The name must be a single line." }
  return { ok: true, name }
}

/** One line, no control characters, bounded. */
export const oneLine = (s: string, max: number) => {
  const flat = s.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

export type BotDef = {
  slug: string
  name: string
  color: string
  agent: AiExecutorId | null
  skills: string[]
  tools: string[]
  routines: Routine[]
  /** Entries in bot.yaml's `routines:` that couldn't be read (skipped, never thrown). */
  routinesSkipped?: number
  /** Only `readAloud` is read; absent = follow Preferences. */
  voice: { readAloud?: boolean }
  soul: string
  implicit: boolean
  /** bot.yaml names an agent this app no longer offers (`agent` is then null); kept so settings can say so. */
  retiredAgent?: string
  /** The template this bot was made from (`from:` in bot.yaml), only when it has a template id's shape. Text only. */
  from?: string
}

export const isBotSlug = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 40 && BOT_SLUG_PATTERN.test(s)

/** A template id as `listBotTemplates` builds it: `<pack>/<role>`, both slugs. Kept as text only, never as a path. */
export const isTemplateId = (s: unknown): s is string => typeof s === "string" && s.split("/").length === 2 && s.split("/").every(isBotSlug)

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

/**
 * Who the bot is to the person: the Assistant while it still carries the default name (implicit, written by the app or shipped by the
 * template) answers to the name they gave it; a bot renamed to anything else, or any other bot, keeps its own.
 */
export const botDisplayName = (
  bot: { slug: string; name: string; implicit?: boolean },
  persona: { assistantName?: string } | null,
) => ((bot.implicit || (bot.slug === DEFAULT_BOT_SLUG && bot.name === "Assistant")) && persona?.assistantName ? persona.assistantName : bot.name)

/** The instructions of a bot built around one library skill: they name the skill and nothing the skill's file says. */
export const importedSoul = (skillName: string) => `You help using the ${skillName} skill. Keep answers short, and draft rather than act.`

/** `name`, or "name 2", "name 3"... the first no taken name equals (case-insensitive, trimmed). */
export function uniqueName(name: string, taken: string[]): string {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()))
  if (!used.has(name.trim().toLowerCase())) return name
  let n = 2
  while (used.has(`${name.trim()} ${n}`.toLowerCase())) n++
  return `${name.trim()} ${n}`
}
