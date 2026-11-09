import { readFile, readdir } from "node:fs/promises"
import path from "node:path"
import { parse } from "yaml"
import { COMPANY_STARTER_PACKS } from "@/lib/company-starter-packs"
import { isPaletteColor } from "@/lib/os/departments/palette"
import { packSkillsSource } from "@/lib/vendored-skills"
import { SOUL_MAX_CHARS, isBotSlug, oneLine, stripSoulControl } from "./types"

export type BotTemplate = {
  id: string
  packId: string
  category: string
  name: string
  color: string
  purpose: string
  tryLine: string
  skills: string[]
  soul: string
}

export const DEFAULT_PACKS_ROOT = path.join(process.cwd(), "templates", "packs")

/** Skill names a pack provides once installed: its commands become skills of the same name, plus its own skill folders. */
async function packSkillNames(packsRoot: string, dirName: string): Promise<Set<string>> {
  const names = new Set<string>()
  const commands = await readdir(path.join(packsRoot, dirName, ".claude", "commands")).catch(() => [] as string[])
  for (const f of commands) if (f.endsWith(".md")) names.add(f.slice(0, -3))
  const { dir } = await packSkillsSource(packsRoot, dirName)
  const dirs = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const d of dirs) if (d.isDirectory()) names.add(d.name)
  return names
}

async function readTemplate(
  packsRoot: string,
  pack: { id: string; dirName: string; category: string },
  role: string,
  available: Set<string>,
): Promise<BotTemplate | null> {
  if (!isBotSlug(role)) return null
  const dir = path.join(packsRoot, pack.dirName, "bots", role)
  const raw = parse(await readFile(path.join(dir, "bot.yaml"), "utf-8"))
  const soul = stripSoulControl(await readFile(path.join(dir, "soul.md"), "utf-8")).trim()
  if (!raw || typeof raw !== "object" || soul.length === 0 || soul.length > SOUL_MAX_CHARS) return null
  const name = typeof raw.name === "string" ? oneLine(raw.name, 60) : ""
  const t = raw.template
  const purpose = typeof t?.purpose === "string" ? oneLine(t.purpose, 200) : ""
  const tryLine = typeof t?.try === "string" ? oneLine(t.try, 200) : ""
  if (!name || !purpose || !tryLine || !isPaletteColor(raw.color)) return null
  if (!Array.isArray(raw.skills) || !raw.skills.every((s: unknown) => typeof s === "string" && available.has(s))) return null
  return {
    id: `${pack.id}/${role}`,
    packId: pack.id,
    category: pack.category,
    name,
    color: raw.color.toLowerCase(),
    purpose,
    tryLine,
    skills: raw.skills,
    soul,
  }
}

/** The bundled ready-made bots, one folder per role under `<pack>/bots/`. An invalid template is skipped, never thrown. */
export async function listBotTemplates(packsRoot: string = DEFAULT_PACKS_ROOT): Promise<BotTemplate[]> {
  const out: BotTemplate[] = []
  for (const pack of COMPANY_STARTER_PACKS) {
    if (!pack.dirName) continue
    const p = { id: pack.id, dirName: pack.dirName, category: pack.category }
    const roles = await readdir(path.join(packsRoot, pack.dirName, "bots")).catch(() => [] as string[])
    if (roles.length === 0) continue
    const available = await packSkillNames(packsRoot, pack.dirName).catch(() => new Set<string>())
    for (const role of roles.sort()) {
      const t = await readTemplate(packsRoot, p, role, available).catch(() => null)
      if (t) out.push(t)
    }
  }
  return out
}
