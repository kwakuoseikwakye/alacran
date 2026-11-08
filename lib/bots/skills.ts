import { promises as fs } from "node:fs"
import path from "node:path"
import { contained } from "@/lib/os/departments/safety"
import { parseFrontmatter } from "@/lib/skills/parse-frontmatter"
import { BOT_SKILLS_MAX, oneLine } from "./types"
import type { Agent } from "@/lib/adapters/types"
import { genericCommandSetSkillAdapter } from "@/lib/skills/generic-command-set"
import { listLibrary, type LibrarySkill } from "@/lib/skills/library"
import { isAppManagedSkillPath } from "@/lib/vendored-skills"
import { CANONICAL_SKILLS_DIR, MIRROR_DIRS, SAFE_NAME } from "@/lib/skills/sync-agent-skills"

/** A skill name from a bot.yaml or a client becomes a path segment: nothing that can climb or hide. */
export const isSkillName = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 100 && SAFE_NAME.test(s)

const DESCRIPTION_MAX = 200
const HEAD_BYTES = 8_192

export type EnabledSkill = { name: string; description: string; path: string }

/** The places a company holds a skill by name, in the order its agents prefer them (shared folder first). */
const candidates = (name: string) => [...[CANONICAL_SKILLS_DIR, ...MIRROR_DIRS].map((d) => `${d}/${name}/SKILL.md`), `.claude/commands/${name}.md`]

/** The company's own file for a skill (relative to root), or null when it holds none. Never one that leads outside it. */
export async function companySkillFile(root: string, name: string): Promise<string | null> {
  if (!isSkillName(name)) return null
  for (const rel of candidates(name)) {
    const abs = path.join(root, ...rel.split("/"))
    const st = await fs.stat(abs).catch(() => null)
    if (st?.isFile() && (await contained(root, abs))) return rel
  }
  return null
}

async function head(file: string): Promise<string> {
  const fh = await fs.open(file, "r")
  try {
    const buf = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0)
    return buf.subarray(0, bytesRead).toString("utf-8")
  } finally {
    await fh.close()
  }
}

/**
 * The bot's enabled skills as the chat prompt names them. Plain bounded file reads, no git: a name with no file
 * in the company is skipped silently, and at most BOT_SKILLS_MAX are read.
 */
export async function readEnabledSkills(root: string, names: string[]): Promise<EnabledSkill[]> {
  const out: EnabledSkill[] = []
  for (const name of new Set(names)) {
    if (out.length >= BOT_SKILLS_MAX) break
    try {
      const rel = await companySkillFile(root, name)
      if (!rel) continue
      const raw = parseFrontmatter(await head(path.join(root, ...rel.split("/")))).description ?? ""
      const unquoted = /^(["']).*\1$/.test(raw) ? raw.slice(1, -1) : raw
      out.push({ name, description: oneLine(unquoted, DESCRIPTION_MAX), path: rel })
    } catch {
      // An unreadable skill is left out, never a failed answer.
    }
  }
  return out
}

export type SkillChoice = { name: string; description: string; managed?: true; missing?: true }

/**
 * What the Skills tab offers (Ruling 5): the company's own skills, then the library's ones the company lacks.
 * A name the bot lists that neither holds stays visible as missing, so it can still be switched off.
 */
export async function botSkillChoices(
  agent: Agent,
  enabled: string[],
  deps: { listLibrary?: () => Promise<LibrarySkill[]>; isAppManaged?: (root: string, file: string) => Promise<boolean> } = {},
): Promise<{ company: SkillChoice[]; library: SkillChoice[] }> {
  const isAppManaged = deps.isAppManaged ?? isAppManagedSkillPath
  const company: SkillChoice[] = []
  for (const entry of await genericCommandSetSkillAdapter(agent).catch(() => [])) {
    const name = entry.kind === "command" ? path.basename(entry.path, ".md") : path.basename(path.dirname(entry.path))
    if (!isSkillName(name) || company.some((c) => c.name === name)) continue
    const managed = await isAppManaged(agent.rootPath, entry.path).catch(() => false)
    company.push({ name, description: oneLine(entry.description, 200), ...(managed ? { managed: true as const } : {}) })
  }
  const held = new Set(company.map((c) => c.name))
  const library = (await (deps.listLibrary ?? listLibrary)().catch(() => []))
    .filter((s) => !held.has(s.name))
    .map((s) => ({ name: s.name, description: oneLine(s.description, 200) }))
  for (const name of enabled) {
    if (!held.has(name) && !library.some((s) => s.name === name)) company.push({ name: oneLine(name, 100), description: "", missing: true })
  }
  return { company, library }
}
