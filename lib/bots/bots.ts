import { promises as fs } from "node:fs"
import path from "node:path"
import { parse } from "yaml"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import { isPaletteColor } from "@/lib/os/departments/palette"
import {
  DEFAULT_BOT_COLOR,
  DEFAULT_BOT_SLUG,
  SOUL_MAX_CHARS,
  implicitAssistant,
  stripSoulControl,
  isBotSlug,
  isTemplateId,
  type BotDef,
} from "./types"
import { parseRoutines } from "./routine-def"

export * from "./types"

export type BotDeps = {
  readdir?: (p: string) => Promise<string[]>
  readFile?: (p: string) => Promise<string>
  realpath?: (p: string) => Promise<string>
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

export async function readBot(rootPath: string, slug: string, deps: BotDeps = {}): Promise<BotDef | null> {
  if (!isBotSlug(slug)) return null
  const readFile = deps.readFile ?? ((p) => fs.readFile(p, "utf8"))
  const realpath = deps.realpath ?? fs.realpath
  try {
    const base = await realpath(path.join(rootPath, "bots"))
    const rootReal = await realpath(rootPath)
    const within = (p: string, b: string) => p.startsWith(b + path.sep)
    if (!within(base, rootReal)) return null
    const dir = await realpath(path.join(rootPath, "bots", slug))
    if (!within(dir, base)) return null
    // Each file is realpathed too: a symlinked soul.md must never reach a prompt.
    const safeRead = async (name: string) => {
      const f = await realpath(path.join(dir, name))
      if (!within(f, base)) throw new Error("escapes bots/")
      return readFile(f)
    }
    const raw = parse(await safeRead("bot.yaml"))
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
    // Hand-edited names reach a prompt's identity line: no control characters, one line, 40 chars.
    const cleanName = typeof raw.name === "string" ? stripSoulControl(raw.name).replace(/\s+/g, " ").trim().slice(0, 40).trim() : ""
    const name = cleanName || slug
    const agent = typeof raw.agent === "string" && Object.hasOwn(AI_EXECUTORS, raw.agent) ? (raw.agent as BotDef["agent"]) : null
    const retired = typeof raw.agent === "string" && !agent ? stripSoulControl(raw.agent).trim().slice(0, 40) : ""
    const ra = raw.voice && typeof raw.voice === "object" && !Array.isArray(raw.voice) ? raw.voice.readAloud : undefined
    const voice: BotDef["voice"] = typeof ra === "boolean" ? { readAloud: ra } : {}
    const soul = await safeRead("soul.md").catch(() => "")
    const { routines, skipped } = parseRoutines(raw.routines)
    return {
      slug,
      name,
      color: isPaletteColor(raw.color) ? raw.color.toLowerCase() : DEFAULT_BOT_COLOR,
      agent,
      skills: strings(raw.skills),
      tools: strings(raw.tools),
      routines,
      ...(skipped ? { routinesSkipped: skipped } : {}),
      voice,
      soul: stripSoulControl(soul).slice(0, SOUL_MAX_CHARS),
      implicit: false,
      ...(retired ? { retiredAgent: retired } : {}),
      ...(isTemplateId(raw.from) ? { from: raw.from } : {}),
    }
  } catch {
    return null
  }
}

export async function listBots(rootPath: string, deps: BotDeps = {}): Promise<BotDef[]> {
  const readdir = deps.readdir ?? fs.readdir
  let names: string[] = []
  try {
    names = await readdir(path.join(rootPath, "bots"))
  } catch {
    /* no bots/ folder */
  }
  const bots = (await Promise.all(names.filter(isBotSlug).map((n) => readBot(rootPath, n, deps)))).filter(
    (b): b is BotDef => b !== null,
  )
  if (bots.length === 0) return [implicitAssistant()]
  return bots.sort(
    (a, b) =>
      Number(b.slug === DEFAULT_BOT_SLUG) - Number(a.slug === DEFAULT_BOT_SLUG) || a.name.localeCompare(b.name),
  )
}
