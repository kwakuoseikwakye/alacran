import { readdir, readFile, realpath } from "node:fs/promises"
import path from "node:path"
import { isCompanyKeyFile } from "@/lib/chat-engine/policy"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { readCompanyEntries } from "@/lib/skills/company-inventory"
import type { SkillEntry } from "@/lib/skills/types"

/**
 * `@file` and `/command` in the chat box, the same on every AI. Claude Code knows both from its own terminal; Codex and
 * Google Antigravity know neither, so the app does the work before any of them sees the message: a `/name` is written
 * out as that command's or skill's own instructions, and the `@` files are named in a short list. The saved message
 * keeps what the person typed.
 */

export type SlashItem = { name: string; kind: "command" | "skill"; description: string }
export type ChatSuggestions = { files: string[]; commands: SlashItem[] }

/** Never offered: the same four the Files panel hides. */
const HIDDEN = new Set([".git", "node_modules", ".next", ".DS_Store"])
/** The `@` list stops here; past it a name typed in full still works, it just isn't offered. */
export const MAX_FILES = 5000
/** A command or skill longer than this is pointed at, not written out. */
export const MAX_INLINE = 32_000

/** A file the chat may point at: the chat's own file tools are refused key files and text from outside the company. */
export const offerable = (rel: string): boolean => !isCompanyKeyFile(rel) && !OUTSIDE_TEXT_DIRS.some((d) => rel.startsWith(d))

/** Every file the chat can offer after `@`, relative to the company, shallow folders first. Never follows a link. */
export async function companyFiles(root: string): Promise<string[]> {
  const out: string[] = []
  let folders = [""]
  while (folders.length > 0 && out.length < MAX_FILES) {
    const next: string[] = []
    for (const rel of folders) {
      const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (HIDDEN.has(e.name)) continue
        const r = rel ? `${rel}/${e.name}` : e.name
        if (e.isDirectory()) next.push(r)
        else if (e.isFile() && offerable(r) && out.length < MAX_FILES) out.push(r)
      }
    }
    folders = next
  }
  return out
}

/** What `/name` calls an entry: a command's file name, a skill's folder name (as in Claude Code). */
const slug = (e: SkillEntry) => (e.kind === "command" ? path.basename(e.path, ".md") : path.basename(path.dirname(e.path)))

/** The company's commands and skills for the `/` list, one per name, A to Z. */
export async function slashItems(root: string): Promise<SlashItem[]> {
  const seen = new Set<string>()
  return (await readCompanyEntries(root)).flatMap((e) => {
    const name = slug(e)
    if (seen.has(name)) return []
    seen.add(name)
    return [{ name, kind: e.kind, description: e.description.replace(/\s+/g, " ").trim() }]
  }).sort((a, b) => a.name.localeCompare(b.name))
}

/** `/digest this week` → digest and "this week". Only at the very start of the message, as in every terminal AI. */
export function parseSlash(text: string): { name: string; rest: string } | null {
  const m = /^\/(\w[\w.-]*)(?:\s+([\s\S]*))?$/.exec(text.trim())
  return m ? { name: m[1], rest: (m[2] ?? "").trim() } : null
}

/** Each `@path` in the text, once. An `@` inside a word (an email address) is not one, one after a bracket or quote is; trailing punctuation is dropped. */
export function mentionedPaths(text: string): string[] {
  const out = new Set<string>()
  for (const m of text.matchAll(/(?:^|[\s(["'])@([^\s@]+)/g)) {
    const p = m[1].replace(/[),.;:!?'"\]]+$/, "")
    if (p) out.add(p)
  }
  return [...out]
}

/** The mentioned paths that are real and inside the company (links resolved), and that the chat's tools may read. */
async function pointedAt(text: string, root: string): Promise<string[]> {
  const mentioned = mentionedPaths(text)
  const realRoot = mentioned.length > 0 ? await realpath(root).catch(() => null) : null
  if (!realRoot) return []
  const out: string[] = []
  for (const p of mentioned) {
    const real = await realpath(path.resolve(realRoot, p)).catch(() => null)
    if (!real || !real.startsWith(realRoot + path.sep)) continue
    if (offerable(path.relative(realRoot, real).split(path.sep).join("/"))) out.push(p)
  }
  return out
}

function slashMessage(entry: SkillEntry, name: string, rest: string, raw: string, root: string): string {
  const rel = path.relative(root, entry.path).split(path.sep).join("/")
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim()
  const what =
    entry.kind === "command"
      ? `The person ran the /${name} command (${rel}).`
      : `The person asked for the ${name} skill (${rel}; its other files are in that folder).`
  const added = rest && !body.includes("$ARGUMENTS") ? `\n\nWhat they wrote after it: ${rest}` : ""
  if (body.length > MAX_INLINE) return `${what} Read that file first and do what it says.${added}`
  return `${what} Its instructions follow; do what they say.${added}\n\n${body.replaceAll("$ARGUMENTS", rest)}`
}

/**
 * What the AI is sent for `text`. `slash` is true when a `/name` was written out, so the app's own quick answers
 * (status questions) stay out of the way. Unknown names and unreadable files leave the text as typed.
 */
export async function expandMentions(text: string, root: string): Promise<{ message: string; slash: boolean }> {
  let message = text
  let slash = false
  const asked = parseSlash(text)
  if (asked) {
    const entry = (await readCompanyEntries(root)).find((e) => slug(e) === asked.name)
    const raw = entry ? await readFile(entry.path, "utf8").catch(() => null) : null
    if (entry && raw !== null) {
      message = slashMessage(entry, asked.name, asked.rest, raw, root)
      slash = true
    }
  }
  const files = await pointedAt(text, root)
  if (files.length > 0) {
    message += `\n\nThe person pointed at these with @ (paths from the company folder). Read them before you answer:\n${files.map((f) => `- ${f}`).join("\n")}`
  }
  return { message, slash }
}
