import { addCompanyPackImpl, listPackState } from "@/lib/add-company-pack"
import type { AiExecutorId } from "@/lib/ai-executors"
import { LIBRARY_DIR, listLibrary } from "@/lib/skills/library"
import { createBotImpl, realBotDeps, setBotSkillImpl, validateBotInput, type BotWriteDeps } from "./mutations"
import { companySkillFile, isSkillName } from "./skills"
import { DEFAULT_PACKS_ROOT, listBotTemplates } from "./templates"
import { oneLine, stripSoulControl } from "./types"

export type FromTemplateDeps = { bot: BotWriteDeps; packsRoot: string; addPack: typeof addCompanyPackImpl }
const realDeps = (): FromTemplateDeps => ({ bot: realBotDeps, packsRoot: DEFAULT_PACKS_ROOT, addPack: addCompanyPackImpl })

type Fail = { ok: false; message: string }
type Created = { ok: true; slug: string; missingSkills: string[]; message?: string; retry?: true }
const fail = (message: string): Fail => ({ ok: false, message })
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function commandSetRoot(companyId: string, deps: BotWriteDeps): Promise<string | Fail> {
  const company = (await deps.agents()).find((a) => a.id === companyId)
  if (!company) return fail(`Company not found: ${companyId}`)
  if (company.kind !== "command-set") return fail("Alacrán doesn't manage this folder, so bots can't be added to it.")
  return company.rootPath
}

/**
 * Switches each skill on in turn. A skill the company doesn't hold is listed, not fatal; a switch that fails
 * leaves the bot as it is and says which, so the person can switch the rest on from the bot's settings.
 */
async function switchOn(companyId: string, root: string, slug: string, skills: string[], deps: BotWriteDeps, history?: string) {
  const missingSkills: string[] = []
  const failed: string[] = []
  let retry = Boolean(history)
  for (const name of skills) {
    if (!(await companySkillFile(root, name))) {
      missingSkills.push(name)
      continue
    }
    const r = await setBotSkillImpl(companyId, slug, name, true, deps)
    if (!r.ok) failed.push(name)
    else if (r.retry) retry = true
  }
  const notes = [
    ...(failed.length ? [`Couldn't switch on ${failed.join(", ")}. Switch them on from the bot's settings.`] : []),
    ...(retry ? ["Saved locally; the history update failed."] : []),
  ]
  return { missingSkills, ...(notes.length ? { message: notes.join(" ") } : {}), ...(retry ? { retry: true as const } : {}) }
}

/**
 * Ruling 4: install the template's pack if the company lacks it, create the bot, switch its skills on. Each step
 * takes the company lock itself, so they run one after another and never nest. Whatever a later step fails on,
 * the earlier ones stay (a pack installed, a whole bot written) and the rest can be retried.
 */
export async function createBotFromTemplateImpl(
  companyId: string,
  templateId: string,
  choices: { name: string; color: string; soul: string; agent: AiExecutorId | null; skills: string[] },
  deps: FromTemplateDeps = realDeps(),
): Promise<Created | Fail> {
  try {
    const root = await commandSetRoot(companyId, deps.bot)
    if (typeof root !== "string") return root
    // Found by id in the bundled list; the id never becomes a path.
    const template = (await listBotTemplates(deps.packsRoot)).find((t) => t.id === templateId)
    if (!template) return fail("That template isn't one Alacrán offers.")
    const v = validateBotInput({ name: choices.name, color: choices.color, agent: choices.agent, soul: choices.soul })
    if (!v.ok) return v
    const skills = Array.isArray(choices.skills) ? [...new Set(choices.skills)] : null
    if (!skills || !skills.every((s) => isSkillName(s) && template.skills.includes(s))) return fail("Pick skills from this template only.")

    const pack = (await listPackState(root, deps.packsRoot)).find((p) => p.id === template.packId)
    if (!pack) return fail("That template's pack is missing from this install.")
    let addedNow = false
    if (!pack.installed) {
      const added = await deps.addPack(companyId, template.packId, deps.packsRoot, deps.bot.exec)
      // Another add may have finished it meanwhile (a second click, a second window): look again before giving up.
      if (!added.ok && !(await listPackState(root, deps.packsRoot)).some((p) => p.id === template.packId && p.installed)) {
        return fail(`Couldn't add the ${pack.label} pack, so no bot was created: ${added.message}`)
      }
      addedNow = added.ok
    }
    // ponytail: "installed" is the pack's stamp, not every file; a partly-installed pack shows up as missingSkills
    // after the bot is made (the person switches them on later). A repair-the-pack step if that turns out common.

    const created = await createBotImpl(companyId, { ...choices, from: template.id }, deps.bot)
    if (!created.ok) return addedNow ? fail(`The ${pack.label} pack was added, but the bot wasn't: ${created.message}`) : created
    return { ok: true, slug: created.slug, ...(await switchOn(companyId, root, created.slug, skills, deps.bot, created.message)) }
  } catch (err) {
    return fail(`Couldn't add the bot: ${errText(err)}`)
  }
}

/** A bot built around one skill from Alacrán's library: short instructions, that skill switched on (copied in once). */
export async function createBotFromImportedSkillImpl(
  companyId: string,
  skillName: string,
  choices: { name: string; color: string; agent: AiExecutorId | null },
  deps: FromTemplateDeps = realDeps(),
): Promise<Created | Fail> {
  try {
    const root = await commandSetRoot(companyId, deps.bot)
    if (typeof root !== "string") return root
    if (!isSkillName(skillName)) return fail("That isn't a skill.")
    const skill = (await listLibrary({ libraryDir: deps.bot.libraryDir ?? LIBRARY_DIR() })).find((s) => s.name === skillName)
    if (!skill) return fail("That skill isn't in Alacrán's library any more.")
    // The description came from a file on this Mac: one plain line, no control characters.
    const what = stripSoulControl(oneLine(skill.description, 200)).replace(/[.\s]+$/, "") || skill.name
    const created = await createBotImpl(companyId, { ...choices, soul: `You help with this: ${what.charAt(0).toLowerCase()}${what.slice(1)}.` }, deps.bot)
    if (!created.ok) return created
    const r = await setBotSkillImpl(companyId, created.slug, skillName, true, deps.bot)
    if (!r.ok) return { ok: true, slug: created.slug, missingSkills: [], message: `The bot was added, but ${r.message}` }
    const retry = Boolean(created.retry || r.retry)
    return { ok: true, slug: created.slug, missingSkills: [], ...(retry ? { message: "Saved locally; the history update failed.", retry: true as const } : {}) }
  } catch (err) {
    return fail(`Couldn't add the bot: ${errText(err)}`)
  }
}
