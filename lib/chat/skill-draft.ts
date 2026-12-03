import { isSkillName } from "@/lib/assistant/skills"
import { oneLine, SKILL_DESCRIPTION_MAX } from "@/lib/assistant/basics"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import type { ChatTurn } from "./thread"

/**
 * "Make a skill from this chat": the draft the assistant writes, checked twice.
 * Once when the answer arrives (parseSkillDraft, then composeSkillDraft in
 * mutations.ts), and again on Approve (storedSkillDraft), because the stored
 * record is what gets written. The draft waits as a pending tool action under
 * an id the model can never produce, so nothing is in the company before the
 * person approves exactly what the card showed.
 */

/** The tool id of a drafted skill: app-only, never matched by the tool-call parser (`^(mcp|composio):`). */
export const SKILL_DRAFT_TOOL = "alacran:skill"
export const MAX_DRAFT_FILES = 6
export const MAX_DRAFT_BYTES = 32_000

export type SkillDraft = { title: string; description: string; files: Record<string, string> }

/** A file in the skill: one optional folder, plain names, Markdown only. */
const FILE_KEY = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}(\/[A-Za-z0-9][A-Za-z0-9 _.-]{0,99})?$/
/**
 * What a card that shows "every file in full" could not show, by Unicode category rather than a list of ranges,
 * because a list misses the next one (tag characters U+E0000-E007F spell out invisible ASCII): controls (Cc, so C0
 * and C1), format characters (Cf: bidi marks, zero-width, word joiners, soft hyphen, tags, BOM), private use (Co),
 * lone surrogates (Cs), line and paragraph separators, and the default-ignorables (variation selectors, Hangul
 * fillers). Tab, LF and CR are let back in.
 */
const HIDDEN = /(?![\t\n\r])[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u
const NESTED_SKILL_MD = (key: string) => key !== "SKILL.md" && /^skill\.md$/i.test(key.split("/").pop() ?? "")

/** The frontmatter the app writes on every skill it makes. JSON-quoted description: nothing typed can break out of it. */
export const skillFrontmatter = (slug: string, description: string) => `---\nname: ${slug}\ndescription: ${JSON.stringify(description)}\n---\n`

const goodText = (s: unknown): s is string => typeof s === "string" && !HIDDEN.test(s)
const goodDescription = (s: unknown): s is string =>
  goodText(s) && !/[\r\n]/.test(s) && s.trim() === s && s.length >= 1 && s.length <= SKILL_DESCRIPTION_MAX

/** The files, when every rule holds: SKILL.md present, at most 6, at most 32,000 bytes, Markdown only, one level, nothing hidden. */
function goodFiles(files: unknown): files is Record<string, string> {
  if (!files || typeof files !== "object" || Array.isArray(files)) return false
  const entries = Object.entries(files as Record<string, unknown>)
  if (entries.length === 0 || entries.length > MAX_DRAFT_FILES || !("SKILL.md" in files)) return false
  let bytes = 0
  const lower = new Set<string>()
  for (const [key, text] of entries) {
    if (!FILE_KEY.test(key) || !/\.md$/i.test(key) || NESTED_SKILL_MD(key) || !goodText(text)) return false
    // Two names one disk treats as one (macOS ignores case), or a file that is also a folder: what lands would differ from the card.
    lower.add(key.toLowerCase())
    bytes += Buffer.byteLength(text, "utf8")
  }
  if (lower.size !== entries.length || entries.some(([key]) => key.includes("/") && lower.has(key.split("/")[0].toLowerCase()))) return false
  return bytes <= MAX_DRAFT_BYTES
}

const cleanJson = (raw: string) => raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim()
const FRONTMATTER = /^---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

/**
 * The body of a `<skill_draft>` block, or null when anything about it is off. The model's own frontmatter on
 * SKILL.md is dropped: the app writes `name` and `description`, so injected text can never add a key such as
 * `allowed-tools`.
 */
export function parseSkillDraft(body: string): SkillDraft | null {
  let o: { name?: unknown; description?: unknown; files?: unknown }
  try {
    o = JSON.parse(cleanJson(body))
  } catch {
    return null
  }
  if (!o || typeof o !== "object" || !goodText(o.name) || !oneLine(o.name, 100)) return null
  const description = typeof o.description === "string" ? o.description.trim() : o.description
  if (!goodDescription(description) || !goodFiles(o.files)) return null
  const skillMd = o.files["SKILL.md"].replace(FRONTMATTER, "")
  if (!skillMd.trim()) return null
  return { title: oneLine(o.name, 100), description, files: { ...o.files, "SKILL.md": skillMd } }
}

/**
 * The stored draft as Approve will write it, or null: every rule again, a real skill name, no credential,
 * and a SKILL.md that starts with exactly the app's own frontmatter.
 */
export function storedSkillDraft(name: unknown, args: Record<string, unknown>): { description: string; files: Record<string, string> } | null {
  if (!isSkillName(name)) return null
  const { description, files } = args
  if (!goodDescription(description) || !goodFiles(files)) return null
  if (!files["SKILL.md"].startsWith(skillFrontmatter(name, description))) return null
  if (looksLikeCredential(description) || Object.values(files).some(looksLikeCredential)) return null
  return { description, files }
}

/** The chat held text from outside the company: an answer that may have read some, or a card the app marked so. */
export function chatHadOutsideText(history: ChatTurn[]): boolean {
  return history.some(
    (t) =>
      t.role === "assistant" &&
      (t.tainted === true ||
        t.cards.some((c) => (c.kind === "job" || c.kind === "action" ? c.outside === true : c.kind === "fact" ? c.proposal.outside === true : false)))
  )
}
