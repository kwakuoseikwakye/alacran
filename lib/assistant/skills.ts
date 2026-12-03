import { promises as fs } from "node:fs"
import path from "node:path"
import { contained } from "@/lib/os/departments/safety"
import { parseFrontmatter } from "@/lib/skills/parse-frontmatter"
import { ASSISTANT_SKILLS_MAX, oneLine } from "./basics"
import { CANONICAL_SKILLS_DIR, MIRROR_DIRS, SAFE_NAME } from "@/lib/skills/sync-agent-skills"

/** A skill name from a folder listing or a client becomes a path segment: nothing that can climb or hide. */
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

/** A SKILL.md's frontmatter description, one line, quotes taken off. */
async function describe(file: string): Promise<string> {
  const raw = parseFrontmatter(await head(file)).description ?? ""
  const unquoted = /^(["']).*\1$/.test(raw) ? raw.slice(1, -1) : raw
  return oneLine(unquoted, DESCRIPTION_MAX)
}

/**
 * Named skills as the chat prompt names them. Plain bounded file reads, no git: a name with no file
 * in the company is skipped silently, and at most ASSISTANT_SKILLS_MAX are read.
 */
export async function readEnabledSkills(root: string, names: string[]): Promise<EnabledSkill[]> {
  const out: EnabledSkill[] = []
  for (const name of new Set(names)) {
    if (out.length >= ASSISTANT_SKILLS_MAX) break
    try {
      const rel = await companySkillFile(root, name)
      if (!rel) continue
      out.push({ name, description: await describe(path.join(root, ...rel.split("/"))), path: rel })
    } catch {
      // An unreadable skill is left out, never a failed answer.
    }
  }
  return out
}

/**
 * Every skill the company holds in its shared folder (`.agents/skills/<name>/SKILL.md`), alphabetical, as the chat
 * prompt names them. No switch per skill: the assistant knows them all. The mirrors and `.claude/commands` are
 * the agents' own copies or older shapes, never a second list. Never throws.
 */
export async function readCompanySkills(root: string): Promise<EnabledSkill[]> {
  const dir = path.join(root, ...CANONICAL_SKILLS_DIR.split("/"))
  const names = (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
    .filter((d) => d.isDirectory() && isSkillName(d.name))
    .map((d) => d.name)
    .sort()
  const out: EnabledSkill[] = []
  for (const name of names) {
    if (out.length >= ASSISTANT_SKILLS_MAX) break
    const rel = `${CANONICAL_SKILLS_DIR}/${name}/SKILL.md`
    const abs = path.join(root, ...rel.split("/"))
    try {
      if (!(await fs.stat(abs)).isFile() || !(await contained(root, abs))) continue
      out.push({ name, description: await describe(abs), path: rel })
    } catch {
      // No SKILL.md, or unreadable: left out, never a failed answer.
    }
  }
  return out
}
