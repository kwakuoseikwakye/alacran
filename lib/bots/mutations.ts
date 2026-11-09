import fs from "node:fs/promises"
import path from "node:path"
import yaml from "yaml"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import { commitFile, gitCommit, type ExecFileFn } from "@/lib/git-commit-file"
import { defaultExecFile } from "@/lib/default-exec-file"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { isPaletteColor } from "@/lib/os/departments/palette"
import { slugify } from "@/lib/os/departments/rules"
import { contained, dirtyPaths, withFileLock } from "@/lib/os/departments/safety"
import { lockKey } from "@/lib/os/departments/mutations"
import { CANONICAL_SKILLS_DIR, hashSkillDir, hashTree, MIRROR_DIRS, MIRROR_MANIFEST, readGeneratedMirrors, syncAgentSkills, writeTree, type Tree } from "@/lib/skills/sync-agent-skills"
import { LIBRARY_DIR, readUntrusted, SOURCE_FILE } from "@/lib/skills/library"
import { committablePaths } from "@/lib/portable-skills"
import { listBots, readBot } from "./bots"
import { companySkillFile, isSkillName } from "./skills"
import { checkRoutineFields, MAX_ROUTINES, type Routine } from "./routine-def"
import { forgetBotRoutines, forgetRoutineOn, refreshRoutineOn } from "./routines"
import { DEFAULT_BOT_COLOR, DEFAULT_BOT_SLUG, SOUL_MAX_CHARS, checkBotName, isBotSlug, isTemplateId, stripSoulControl } from "./types"

export type BotInput = { name: string; color: string; agent: AiExecutorId | null; soul: string }
type Company = { id: string; rootPath: string; kind: string }
/** `libraryDir`: Alacrán's own skills library (D2), where a switched-on skill the company lacks is copied from. */
/** `dataDir`: app data, where a deleted routine's on-this-computer switch is dropped. */
export type BotWriteDeps = { exec: ExecFileFn; rename: typeof fs.rename; agents: () => Promise<Company[]>; libraryDir?: string; dataDir?: string; now?: () => Date }
export const realBotDeps: BotWriteDeps = { exec: defaultExecFile, rename: fs.rename, agents: getEffectiveAgents }

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** URL segments under /c/:id/bots/ plus every executor id (the chat-scratch folder names). */
export const RESERVED_BOT_SLUGS: ReadonlySet<string> = new Set(["new", "settings", ...Object.keys(AI_EXECUTORS)])

/** Validates whichever fields are present; returns the normalised ones. */
export function validateBotInput(input: Partial<Record<keyof BotInput, unknown>>): { ok: true; value: Partial<BotInput> } | Fail {
  const value: Partial<BotInput> = {}
  // A field whose value is undefined is absent, so `{ name: undefined }` can never clear or rename anything.
  if (input.name !== undefined) {
    const n = checkBotName(typeof input.name === "string" ? input.name : "")
    if (!n.ok) return n
    value.name = n.name
  }
  if (input.color !== undefined) {
    if (!isPaletteColor(input.color)) return fail("Pick one of the colours offered.")
    value.color = input.color.toLowerCase()
  }
  if (input.agent !== undefined) {
    const a = input.agent
    if (a !== null && !(typeof a === "string" && Object.hasOwn(AI_EXECUTORS, a))) return fail("Pick one of the AI agents offered.")
    value.agent = a as AiExecutorId | null
  }
  if (input.soul !== undefined) {
    if (typeof input.soul !== "string") return fail("The instructions must be text.")
    if (stripSoulControl(input.soul) !== input.soul) return fail("The instructions contain characters that can't be saved. Remove them and try again.")
    if (input.soul.length > SOUL_MAX_CHARS) return fail(`Keep the instructions to ${SOUL_MAX_CHARS.toLocaleString("en-US")} characters or fewer.`)
    value.soul = input.soul
  }
  return { ok: true, value }
}

/** `slugify(name)` (or `fallback`), suffixed -2, -3... until free; always within the 40-char slug limit. */
function pickSlug(name: string, fallback: string, free: (slug: string) => boolean): string {
  const base = slugify(name) || fallback
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`
    const slug = `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`
    if (free(slug)) return slug
  }
}

export function pickBotSlug(name: string, taken: ReadonlySet<string>): string {
  return pickSlug(name, "bot", (slug) => !RESERVED_BOT_SLUGS.has(slug) && !taken.has(slug))
}


type NewBot = { name: string; color: string; agent: AiExecutorId | null; skills?: string[]; from?: string; routines?: Routine[]; readAloud?: boolean; tools?: string[] }

function botYaml(b: NewBot): string {
  return yaml.stringify({ name: b.name, color: b.color, ...(b.agent ? { agent: b.agent } : {}), ...(b.from ? { from: b.from } : {}), skills: b.skills ?? [], tools: b.tools ?? [], routines: b.routines ?? [], voice: b.readAloud === undefined ? {} : { readAloud: b.readAloud } })
}

/** The registered company's root, refusing anything Alacrán doesn't manage. */
async function companyRoot(companyId: string, deps: BotWriteDeps): Promise<string | Fail> {
  const company = (await deps.agents()).find((a) => a.id === companyId)
  if (!company) return fail(`Company not found: ${companyId}`)
  if (company.kind !== "command-set") return fail("Alacrán doesn't manage this folder, so its bots can't be changed here.")
  return company.rootPath
}

/** Run `fn` under the company's write lock (shared with departments and add-company-pack); never throws. */
async function locked<T extends { ok: boolean }>(companyId: string, deps: BotWriteDeps, what: string, fn: (root: string) => Promise<T | Fail>): Promise<T | Fail> {
  try {
    const root = await companyRoot(companyId, deps)
    if (typeof root !== "string") return root
    return await withFileLock(lockKey(root), () => fn(root))
  } catch (err) {
    return fail(`Couldn't ${what}: ${errText(err)}`)
  }
}

async function refuseUnsafe(root: string, rels: string[], deps: BotWriteDeps): Promise<Fail | null> {
  // bots/ itself must be a real folder (or not exist yet): never write through a symlink, even one that stays inside.
  const bots = await fs.lstat(path.join(root, "bots")).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null
    throw err
  })
  if (bots && !bots.isDirectory()) return fail("The bots folder isn't a plain folder, so nothing was changed.")
  for (const rel of rels) {
    if (!(await contained(root, path.join(root, rel)))) return fail("That bot's folder points outside this company, so nothing was changed.")
  }
  const dirty = await dirtyPaths(root, rels, deps.exec)
  if (dirty.length) return fail(`${dirty[0].slice(3)} has changes that aren't saved to history yet. Save or discard them first.`)
  return null
}

/** Temp file + rename, so a reader never sees half a file. */
async function replaceFile(file: string, text: string, deps: BotWriteDeps) {
  const tmp = `${file}.${process.pid}.tmp`
  try {
    await fs.writeFile(tmp, text, { encoding: "utf8", flag: "wx" })
    await deps.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

type Committed = { message?: string; retry?: true }
const savedLocally = (err: unknown): Committed => ({ message: `Saved locally; history update failed: ${errText(err)}`, retry: true })

async function commit(root: string, paths: string[], msg: string, deps: BotWriteDeps): Promise<Committed> {
  try {
    await commitFile(root, paths, msg, deps.exec)
    return {}
  } catch (err) {
    return savedLocally(err)
  }
}

/** The Assistant exactly as createBotImpl writes it beside a company's first bot. */
const DEFAULT_ASSISTANT = { name: "Assistant", color: DEFAULT_BOT_COLOR, agent: null, soul: "" }

/** True only when bots/assistant is byte-for-byte what createBotImpl writes, so a retry never sweeps a person's own files in. */
async function isAppWrittenAssistant(root: string): Promise<boolean> {
  const dir = path.join(root, "bots", DEFAULT_BOT_SLUG)
  try {
    if ((await fs.readdir(dir)).sort().join("/") !== "bot.yaml/soul.md") return false
    return (
      (await fs.readFile(path.join(dir, "bot.yaml"), "utf8")) === botYaml(DEFAULT_ASSISTANT) &&
      (await fs.readFile(path.join(dir, "soul.md"), "utf8")) === ""
    )
  } catch {
    return false
  }
}

const onDisk = async (root: string) => (await listBots(root)).filter((b) => !b.implicit)

/** Writes a brand-new bot folder (wx, so an existing file is never overwritten); removes what it wrote on failure. */
async function writeNewBot(root: string, slug: string, bot: NewBot & { soul: string }): Promise<string[]> {
  const dir = path.join(root, "bots", slug)
  if ((await fs.mkdir(dir, { recursive: true })) === undefined && (await fs.readdir(dir)).length) {
    throw new Error(`bots/${slug} already exists`)
  }
  try {
    await fs.writeFile(path.join(dir, "bot.yaml"), botYaml(bot), { flag: "wx" })
    await fs.writeFile(path.join(dir, "soul.md"), bot.soul, { flag: "wx" })
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    throw err
  }
  return [`bots/${slug}/bot.yaml`, `bots/${slug}/soul.md`]
}

export async function createBotImpl(
  companyId: string,
  input: Omit<BotInput, "soul"> & { soul?: string; from?: string },
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true; slug: string } & Committed) | Fail> {
  return locked(companyId, deps, "create the bot", async (root) => {
    const v = validateBotInput({ name: input.name ?? "", color: input.color ?? null, agent: input.agent ?? null, soul: input.soul ?? "" })
    if (!v.ok) return v
    if (input.from !== undefined && !isTemplateId(input.from)) return fail("That template isn't one Alacrán offers.")
    const bot: NewBot & { soul: string } = { ...(v.value as BotInput), from: input.from }
    if (!(await contained(root, path.join(root, "bots")))) return fail("The bots folder points outside this company, so nothing was changed.")
    const existing = await fs.readdir(path.join(root, "bots")).catch(() => [] as string[])
    // A company with no bots on disk shows an implicit Assistant; it is written alongside the first new bot so it doesn't vanish.
    const withAssistant = (await onDisk(root)).length === 0 && !existing.some((e) => e.toLowerCase() === DEFAULT_BOT_SLUG)
    const slug = pickBotSlug(bot.name, new Set([...existing.map((e) => e.toLowerCase()), DEFAULT_BOT_SLUG]))
    const slugs = withAssistant ? [DEFAULT_BOT_SLUG, slug] : [slug]
    const unsafe = await refuseUnsafe(root, slugs.map((s) => `bots/${s}`), deps)
    if (unsafe) return unsafe
    const paths: string[] = []
    try {
      if (withAssistant) paths.push(...(await writeNewBot(root, DEFAULT_BOT_SLUG, DEFAULT_ASSISTANT)))
      paths.push(...(await writeNewBot(root, slug, bot)))
    } catch (err) {
      if (withAssistant && paths.length) await fs.rm(path.join(root, "bots", DEFAULT_BOT_SLUG), { recursive: true, force: true }).catch(() => {})
      return fail(`Couldn't create the bot: ${errText(err)}`)
    }
    return { ok: true as const, slug, ...(await commit(root, paths, `Add bot ${bot.name}`, deps)) }
  })
}

export async function updateBotImpl(
  companyId: string,
  slug: string,
  input: Partial<BotInput>,
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "save the bot", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    const v = validateBotInput(input)
    if (!v.ok) return v
    const patch = v.value
    const rels = { yaml: `bots/${slug}/bot.yaml`, soul: `bots/${slug}/soul.md` }
    const unsafe = await refuseUnsafe(root, [`bots/${slug}`, rels.yaml, rels.soul], deps)
    if (unsafe) return unsafe

    const current = await readBot(root, slug)
    if (!current) {
      // Ruling 4: the implicit Assistant is written to disk the first time the owner edits it.
      const implicit = (await listBots(root)).find((b) => b.implicit && b.slug === slug)
      if (!implicit) return fail("That bot doesn't exist, or its bot.yaml can't be read. Fix it by hand first.")
      const bot = { name: implicit.name, color: implicit.color, agent: implicit.agent, soul: implicit.soul, ...patch }
      const paths = await writeNewBot(root, slug, bot)
      return { ok: true as const, ...(await commit(root, paths, `Update bot ${bot.name}`, deps)) }
    }

    const touched: string[] = []
    if ("name" in patch || "color" in patch || "agent" in patch) {
      const before = await fs.readFile(path.join(root, rels.yaml), "utf8")
      const doc = yaml.parseDocument(before)
      if (doc.errors.length || !yaml.isMap(doc.contents)) return fail("bot.yaml can't be read. Fix it by hand first.")
      if (patch.name !== undefined) doc.set("name", patch.name)
      if (patch.color !== undefined) doc.set("color", patch.color)
      if ("agent" in patch) {
        if (patch.agent) doc.set("agent", patch.agent)
        else doc.delete("agent")
      }
      const next = doc.toString({ lineWidth: 0 })
      if (next !== before) {
        await replaceFile(path.join(root, rels.yaml), next, deps)
        touched.push(rels.yaml)
      }
    }
    if (patch.soul !== undefined) {
      const before = await fs.readFile(path.join(root, rels.soul), "utf8").catch(() => null)
      if (patch.soul !== before) {
        await replaceFile(path.join(root, rels.soul), patch.soul, deps)
        touched.push(rels.soul)
      }
    }
    if (!touched.length) return { ok: true as const }
    return { ok: true as const, ...(await commit(root, touched, `Update bot ${patch.name ?? current.name}`, deps)) }
  })
}

export async function deleteBotImpl(companyId: string, slug: string, deps: BotWriteDeps = realBotDeps): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "remove the bot", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    const rel = `bots/${slug}`
    const st = await fs.lstat(path.join(root, rel)).catch(() => null)
    if (!st?.isDirectory()) return fail("That bot isn't saved in this company, so there is nothing to remove.")
    const unsafe = await refuseUnsafe(root, [rel], deps)
    if (unsafe) return unsafe
    const others = (await onDisk(root)).filter((b) => b.slug !== slug)
    if (!others.length) return fail("This is the last bot, so it can't be removed. Add another bot first.")
    const name = (await readBot(root, slug))?.name ?? slug
    await deps.exec("git", ["-C", root, "rm", "-r", "-q", "--", rel])
    // commitFile's `git add` fails on a pathspec git rm already removed, so commit the staged removal directly.
    const msg = `Remove bot ${name}`
    let result: { ok: true } & Committed
    try {
      await gitCommit(root, ["commit", "-m", msg, "--", rel], deps.exec)
      result = { ok: true as const }
    } catch (err) {
      result = { ok: true as const, ...savedLocally(err) }
    }
    await forgetBotRoutines(companyId, slug, { dataDir: deps.dataDir }).catch(() => {})
    return result
  })
}

/** The paths a library skill's copy into the company touches; the dirty-path refusal uses them. */
const skillCopyPaths = (name: string) => [`${CANONICAL_SKILLS_DIR}/${name}`, ...MIRROR_DIRS.map((d) => `${d}/${name}`)]

/** The library's copy of a skill as it lands in a company: read as untrusted (no links, size caps, credential check). */
async function libraryTree(name: string, deps: BotWriteDeps): Promise<Tree> {
  const tree = await readUntrusted(path.join(deps.libraryDir ?? LIBRARY_DIR(), name))
  // Where it came from on this Mac is the library's business, not the company's history.
  tree.delete(SOURCE_FILE)
  return tree
}

/**
 * Copies a library skill into `.agents/skills/<name>`, then generates the other agents' copies. Returns every
 * path to commit: the skill, and everything the sync wrote or removed (all app-generated copies plus the manifest).
 * Committing only this skill's copies would leave HEAD's manifest describing copies HEAD doesn't hold, which a
 * fresh clone then reads as hand-edited forever.
 */
async function copyLibrarySkill(root: string, name: string, deps: BotWriteDeps): Promise<string[]> {
  const tree = await libraryTree(name, deps)
  const dir = path.join(root, ...CANONICAL_SKILLS_DIR.split("/"))
  const dest = path.join(dir, name)
  await fs.mkdir(dir, { recursive: true })
  // A fresh temp folder beside the destination: nothing in it can be overwritten, and the rename never crosses a disk.
  const tmp = await fs.mkdtemp(path.join(dir, ".add-"))
  try {
    await writeTree(tmp, tree)
    if (await fs.lstat(dest).then(() => true, () => false)) throw new Error(`${CANONICAL_SKILLS_DIR}/${name} already exists`)
    await deps.rename(tmp, dest)
  } catch (err) {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {})
    throw err
  }
  const report = await syncAgentSkills(root)
  // git refuses the whole commit over one ignored path (a repo that ignores .claude/) or a removal it never
  // tracked, so those are left out; the copies on disk are still right.
  return committablePaths(root, [`${CANONICAL_SKILLS_DIR}/${name}`, ...report.written, ...report.removed], deps.exec)
}

/**
 * Undo a copy whose bot.yaml never landed: the skill goes, and the sync takes its generated copies with it. A
 * manifest the copy created and that now records nothing goes too.
 */
async function uncopy(root: string, name: string, manifestBefore: string | null) {
  await fs.rm(path.join(root, ...CANONICAL_SKILLS_DIR.split("/"), name), { recursive: true, force: true })
  await syncAgentSkills(root)
  const manifest = path.join(root, ...MIRROR_MANIFEST.split("/"))
  if (manifestBefore === null && Object.keys(JSON.parse(await fs.readFile(manifest, "utf8")).skills ?? {}).length === 0) await fs.rm(manifest, { force: true })
}

/**
 * Pending changes under the mirror folders that the app made: a copy whose hash still matches the manifest, or a
 * committed copy that is gone and that HEAD's manifest recorded as generated. A person's own folder is neither.
 */
async function pendingGeneratedMirrors(root: string, deps: BotWriteDeps): Promise<string[]> {
  const generated = await readGeneratedMirrors(root)
  let headManifest: Record<string, { mirrors?: Record<string, string> }> = {}
  try {
    headManifest = JSON.parse(await git(root, ["show", `HEAD:${MIRROR_MANIFEST}`], deps))?.skills ?? {}
  } catch {
    // No manifest in HEAD: nothing committed was generated.
  }
  const out: string[] = []
  for (const mirror of MIRROR_DIRS) {
    const status = await git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", `:(literal)${mirror}`], deps).catch(() => "")
    const names = new Set(status.split("\n").filter(Boolean).map((l) => l.slice(3).replace(/^"|"$/g, "")).filter((p) => p.startsWith(`${mirror}/`)).map((p) => p.slice(mirror.length + 1).split("/")[0]))
    for (const name of names) {
      if (!isSkillName(name)) continue
      const rel = `${mirror}/${name}`
      const onDisk = await fs.lstat(path.join(root, ...rel.split("/"))).then(() => true, () => false)
      if (onDisk ? generated.get(mirror)?.has(name) : headManifest[name]?.mirrors?.[mirror] !== undefined) out.push(rel)
    }
  }
  return out
}

/**
 * Switches one skill on or off for a bot (Ruling 5). On: the company's own skill of that name is used as it is;
 * only when it has none is the library's copied in, once. Off: only bot.yaml changes, so another bot using the
 * skill keeps it. One pathspec-scoped commit of exactly what was written.
 */
export async function setBotSkillImpl(
  companyId: string,
  slug: string,
  skillName: string,
  on: boolean,
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, on ? "switch the skill on" : "switch the skill off", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    if (!isSkillName(skillName)) return fail("That isn't a skill.")
    if (typeof on !== "boolean") return fail("Choose on or off.")
    const yamlRel = `bots/${slug}/bot.yaml`
    const current = await readBot(root, slug)
    const implicit = current ? null : (await listBots(root)).find((b) => b.implicit && b.slug === slug)
    const bot = current ?? implicit
    if (!bot) return fail("That bot doesn't exist, or its bot.yaml can't be read. Fix it by hand first.")
    if (bot.skills.includes(skillName) === on) return { ok: true as const }

    const copy = on && !(await companySkillFile(root, skillName))
    if (copy && !(await fs.lstat(path.join(deps.libraryDir ?? LIBRARY_DIR(), skillName)).then((s) => s.isDirectory(), () => false))) {
      return fail("That skill isn't in this company or in Alacrán's library any more.")
    }
    const unsafe = await refuseUnsafe(root, [current ? yamlRel : `bots/${slug}`, ...(copy ? [...skillCopyPaths(skillName), MIRROR_MANIFEST] : [])], deps)
    if (unsafe) return unsafe

    // Parse before copying anything, so an unreadable bot.yaml leaves the company exactly as it was.
    let doc: yaml.Document | null = null
    if (current) {
      const before = await fs.readFile(path.join(root, yamlRel), "utf8")
      doc = yaml.parseDocument(before)
      if (doc.errors.length || !yaml.isMap(doc.contents)) return fail("bot.yaml can't be read. Fix it by hand first.")
    }
    const skills = on ? [...bot.skills, skillName] : bot.skills.filter((s) => s !== skillName)

    const touched: string[] = []
    const manifestBefore = copy ? await fs.readFile(path.join(root, ...MIRROR_MANIFEST.split("/")), "utf8").catch(() => null) : null
    if (copy) {
      try {
        touched.push(...(await copyLibrarySkill(root, skillName, deps)))
      } catch (err) {
        return fail(`Couldn't bring that skill into this company: ${errText(err)}`)
      }
    }
    try {
      if (doc) {
        doc.set("skills", skills)
        await replaceFile(path.join(root, yamlRel), doc.toString({ lineWidth: 0 }), deps)
        touched.push(yamlRel)
      } else {
        // Ruling 4: the implicit Assistant is written to disk the first time the owner changes it.
        touched.push(...(await writeNewBot(root, slug, { ...bot, skills })))
      }
    } catch (err) {
      // No bot names the copy, so nothing is left stranded in the company.
      if (copy) await uncopy(root, skillName, manifestBefore).catch(() => {})
      return fail(`Couldn't save the bot: ${errText(err)}`)
    }
    return { ok: true as const, ...(await commit(root, touched, `${on ? "Switch on" : "Switch off"} skill ${skillName} for bot ${bot.name}`, deps)) }
  })
}

const TOOL_ID = /^(mcp|composio):[a-z0-9][a-z0-9_-]{0,63}$/i

/** Switches one connected tool (`mcp:<name>` / `composio:<slug>`) on or off for a bot. Only bot.yaml changes. */
export async function setBotToolImpl(
  companyId: string,
  slug: string,
  toolId: string,
  on: boolean,
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, on ? "give the bot the tool" : "take the tool away", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    if (typeof on !== "boolean") return fail("Choose on or off.")
    // Removing is harmless, so a hand-edited grant that doesn't match the id format can still be taken away.
    if (typeof toolId !== "string" || !(on ? TOOL_ID.test(toolId) : toolId.length > 0 && toolId.length <= 200)) return fail("That isn't a tool.")
    const yamlRel = `bots/${slug}/bot.yaml`
    const current = await readBot(root, slug)
    const bot = current ?? (await listBots(root)).find((b) => b.implicit && b.slug === slug)
    if (!bot) return fail("That bot doesn't exist, or its bot.yaml can't be read. Fix it by hand first.")
    if (bot.tools.includes(toolId) === on) return { ok: true as const }
    const unsafe = await refuseUnsafe(root, [current ? yamlRel : `bots/${slug}`], deps)
    if (unsafe) return unsafe
    const tools = on ? [...bot.tools, toolId] : bot.tools.filter((t) => t !== toolId)

    let touched: string[]
    try {
      if (current) {
        const doc = yaml.parseDocument(await fs.readFile(path.join(root, yamlRel), "utf8"))
        if (doc.errors.length || !yaml.isMap(doc.contents)) return fail("bot.yaml can't be read. Fix it by hand first.")
        doc.set("tools", tools)
        await replaceFile(path.join(root, yamlRel), doc.toString({ lineWidth: 0 }), deps)
        touched = [yamlRel]
      } else {
        touched = await writeNewBot(root, slug, { ...bot, tools })
      }
    } catch (err) {
      return fail(`Couldn't save the bot: ${errText(err)}`)
    }
    return { ok: true as const, ...(await commit(root, touched, `${on ? "Give" : "Take away"} tool ${toolId} ${on ? "to" : "from"} bot ${bot.name}`, deps)) }
  })
}

/**
 * Sets a bot's own read-aloud choice: true/false, or null to follow Preferences (the key is deleted). Only bot.yaml
 * changes, in one pathspec-scoped commit; other `voice:` keys and everything else in the file are kept.
 */
export async function setBotReadAloudImpl(
  companyId: string,
  slug: string,
  value: boolean | null,
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "save the voice choice", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    if (value !== null && typeof value !== "boolean") return fail("Choose one of the options offered.")
    const yamlRel = `bots/${slug}/bot.yaml`
    const current = await readBot(root, slug)
    const bot = current ?? (await listBots(root)).find((b) => b.implicit && b.slug === slug)
    if (!bot) return fail("That bot doesn't exist, or its bot.yaml can't be read. Fix it by hand first.")
    if (current && current.voice.readAloud === (value ?? undefined)) return { ok: true as const }
    const unsafe = await refuseUnsafe(root, [current ? yamlRel : `bots/${slug}`], deps)
    if (unsafe) return unsafe

    let touched: string[]
    if (current) {
      const doc = yaml.parseDocument(await fs.readFile(path.join(root, yamlRel), "utf8"))
      if (doc.errors.length || !yaml.isMap(doc.contents)) return fail("bot.yaml can't be read. Fix it by hand first.")
      // A hand-edited `voice:` that isn't a map is replaced only when setting; clearing leaves it alone.
      if (value === null) {
        if (yaml.isMap(doc.get("voice", true))) doc.deleteIn(["voice", "readAloud"])
      } else {
        if (!yaml.isMap(doc.get("voice", true))) doc.set("voice", doc.createNode({}))
        doc.setIn(["voice", "readAloud"], value)
      }
      await replaceFile(path.join(root, yamlRel), doc.toString({ lineWidth: 0 }), deps)
      touched = [yamlRel]
    } else {
      // Ruling 4 (Phase C): the implicit Assistant is written to disk the first time the owner changes it.
      if (value === null) return { ok: true as const }
      touched = await writeNewBot(root, slug, { ...bot, readAloud: value })
    }
    return { ok: true as const, ...(await commit(root, touched, `Set read-aloud for bot ${bot.name}`, deps)) }
  })
}

/** bot.yaml parsed for an edit, plus its `routines:` list node (created when absent). */
function routinesNode(before: string): { doc: yaml.Document; seq: yaml.YAMLSeq } | Fail {
  const doc = yaml.parseDocument(before)
  if (doc.errors.length || !yaml.isMap(doc.contents)) return fail("bot.yaml can't be read. Fix it by hand first.")
  const node = doc.get("routines", true)
  if (node === undefined || (yaml.isScalar(node) && node.value === null)) doc.set("routines", doc.createNode([]))
  else if (!yaml.isSeq(node)) return fail("bot.yaml's routines isn't a list. Fix it by hand first.")
  return { doc, seq: doc.get("routines", true) as yaml.YAMLSeq }
}
const entryId = (item: unknown) => (yaml.isMap(item) ? item.get("id") : undefined)

/**
 * Adds a routine (no `id`: one is made from the name) or edits one by `id`. Only bot.yaml changes, in one
 * pathspec-scoped commit; other keys, comments and an edited entry's own extra keys are kept. Whether it runs
 * is a separate, per-computer choice (routines.ts), so a saved routine starts paused.
 */
export async function saveRoutineImpl(
  companyId: string,
  slug: string,
  input: unknown,
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true; id: string } & Committed) | Fail> {
  return locked(companyId, deps, "save the routine", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    const v = checkRoutineFields(input)
    if (!v.ok) return v
    const editId = (input as { id?: unknown }).id
    if (editId !== undefined && !isBotSlug(editId)) return fail("That isn't a routine.")
    const yamlRel = `bots/${slug}/bot.yaml`
    const current = await readBot(root, slug)
    const bot = current ?? (await listBots(root)).find((b) => b.implicit && b.slug === slug)
    if (!bot) return fail("That bot doesn't exist, or its bot.yaml can't be read. Fix it by hand first.")
    const unsafe = await refuseUnsafe(root, [current ? yamlRel : `bots/${slug}`], deps)
    if (unsafe) return unsafe

    const parsed = current ? routinesNode(await fs.readFile(path.join(root, yamlRel), "utf8")) : null
    if (parsed && "ok" in parsed) return parsed
    const ids = parsed ? parsed.seq.items.map(entryId) : []
    let id: string
    if (editId !== undefined) {
      const n = ids.filter((x) => x === editId).length
      if (n === 0) return fail("That routine doesn't exist any more.")
      if (n > 1) return fail("Two routines in bot.yaml share this id. Fix it by hand first.")
      id = editId
    } else {
      // Raw entries, not just readable ones: hand-edited invalid entries must not let the file grow past the cap.
      if (Math.max(bot.routines.length, ids.length) >= MAX_ROUTINES) return fail(`A bot can have at most ${MAX_ROUTINES} routines.`)
      id = pickSlug(v.value.name, "routine", (s) => !ids.includes(s))
      // A new routine always starts paused: drop any stale switch (deleted-and-recreated bot, hand-edited yaml) first, fail closed.
      try {
        await forgetRoutineOn(companyId, slug, id, { dataDir: deps.dataDir })
      } catch {
        return fail("Couldn't prepare the routine on this computer. Try again.")
      }
    }
    const routine: Routine = { id, ...v.value }

    let touched: string[]
    if (parsed) {
      const { doc, seq } = parsed
      if (editId !== undefined) {
        const item = seq.items.find((it) => entryId(it) === id) as yaml.YAMLMap
        // An edit that leaves out `days` keeps the stored ones; checkRoutineFields only defaults them for an add.
        const fields = (input as { days?: unknown }).days === undefined ? (["name", "prompt", "time"] as const) : (["name", "prompt", "time", "days"] as const)
        for (const k of fields) item.set(k, doc.createNode(routine[k]))
      } else {
        seq.add(doc.createNode(routine))
      }
      await replaceFile(path.join(root, yamlRel), doc.toString({ lineWidth: 0 }), deps)
      touched = [yamlRel]
    } else {
      // Ruling 4 (Phase C): the implicit Assistant is written to disk the first time the owner changes it.
      touched = await writeNewBot(root, slug, { ...bot, routines: [routine] })
    }
    const msg = `${editId !== undefined ? "Update" : "Add"} routine ${routine.name} for bot ${bot.name}`
    const committed = await commit(root, touched, msg, deps)
    // Retimed while ON here: a time that has already passed today waits for tomorrow, best-effort like delete's forget.
    if (editId !== undefined && bot.routines.find((r) => r.id === id)?.time !== routine.time) {
      await refreshRoutineOn(companyId, slug, id, routine.time, { dataDir: deps.dataDir, now: deps.now }).catch(() => {})
    }
    return { ok: true as const, id, ...committed }
  })
}

/** Removes a routine from bot.yaml (one commit), then drops its on-this-computer switch, best-effort. */
export async function deleteRoutineImpl(companyId: string, slug: string, id: string, deps: BotWriteDeps = realBotDeps): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "remove the routine", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    if (!isBotSlug(id)) return fail("That isn't a routine.")
    const yamlRel = `bots/${slug}/bot.yaml`
    const current = await readBot(root, slug)
    if (!current) return fail("That routine doesn't exist any more.")
    const unsafe = await refuseUnsafe(root, [yamlRel], deps)
    if (unsafe) return unsafe
    const parsed = routinesNode(await fs.readFile(path.join(root, yamlRel), "utf8"))
    if ("ok" in parsed) return parsed
    // Every entry with this id goes: a duplicated id is unreadable past its first entry anyway.
    const kept = parsed.seq.items.filter((it) => entryId(it) !== id)
    if (kept.length === parsed.seq.items.length) return fail("That routine doesn't exist any more.")
    parsed.seq.items = kept
    await replaceFile(path.join(root, yamlRel), parsed.doc.toString({ lineWidth: 0 }), deps)
    const name = current.routines.find((r) => r.id === id)?.name ?? id
    const committed = await commit(root, [yamlRel], `Remove routine ${name} from bot ${current.name}`, deps)
    await forgetRoutineOn(companyId, slug, id, { dataDir: deps.dataDir }).catch(() => {})
    return { ok: true as const, ...committed }
  })
}

async function git(root: string, args: string[], deps: BotWriteDeps): Promise<string> {
  return (await deps.exec("git", ["-C", root, ...args])).stdout
}

/** The bot's name as last committed, for a "Remove bot" message after the folder is gone. */
async function committedName(root: string, slug: string, deps: BotWriteDeps): Promise<string> {
  try {
    const name = yaml.parse(await git(root, ["show", `HEAD:bots/${slug}/bot.yaml`], deps))?.name
    return typeof name === "string" && name.trim() ? name.trim() : slug
  } catch {
    return slug
  }
}

/**
 * Commit whatever is pending for exactly bots/<slug>: an add, an edit, or a staged removal left behind by a
 * "Saved locally" result. Anything else in the repo is never swept in. Nothing pending is a no-op.
 */
export async function retryBotCommitImpl(companyId: string, slug: string, deps: BotWriteDeps = realBotDeps): Promise<{ ok: true } | Fail> {
  return locked(companyId, deps, "save to history", async (root) => {
    if (!isBotSlug(slug)) return fail("That isn't a bot.")
    const rels = [`bots/${slug}`]
    // The first bot in a company is written beside the Assistant in one commit; a retry finishes both — but only
    // an Assistant that is exactly what the app wrote, never a person's own uncommitted one.
    const assistantNew =
      slug !== DEFAULT_BOT_SLUG &&
      (await isAppWrittenAssistant(root)) &&
      !(await git(root, ["ls-tree", "HEAD", "--", `bots/${DEFAULT_BOT_SLUG}`], deps).catch(() => "")).trim() &&
      (await git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", `bots/${DEFAULT_BOT_SLUG}`], deps)).trim() !== ""
    if (assistantNew) rels.unshift(`bots/${DEFAULT_BOT_SLUG}`)
    // A switch-on whose commit failed also left a library skill's copy and the sync's work uncommitted. Only a
    // folder that is byte-for-byte the library's copy counts as the app's: a person's own uncommitted skill is never swept in.
    const copied: string[] = []
    for (const name of ((await readBot(root, slug))?.skills ?? []).filter(isSkillName)) {
      const rel = `${CANONICAL_SKILLS_DIR}/${name}`
      if ((await git(root, ["ls-tree", "HEAD", "--", `:(literal)${rel}`], deps).catch(() => "")).trim()) continue
      const here = await hashSkillDir(path.join(root, ...rel.split("/")))
      const lib = await libraryTree(name, deps).then(hashTree, () => null)
      if (here !== null && here === lib) copied.push(rel)
    }
    if (copied.length) rels.unshift(...(await committablePaths(root, [...copied, ...(await pendingGeneratedMirrors(root, deps)), MIRROR_MANIFEST], deps.exec)))
    for (const rel of rels) {
      if (!(await contained(root, path.join(root, rel)))) return fail("That bot's folder points outside this company, so nothing was changed.")
    }
    const specs = rels.map((r) => `:(literal)${r}`)
    const pending = await git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", ...specs], deps)
    if (!pending.trim()) return { ok: true as const }

    const st = await fs.lstat(path.join(root, rels[rels.length - 1])).catch(() => null)
    const inHead = (await git(root, ["ls-tree", "HEAD", "--", `bots/${slug}`], deps).catch(() => "")).trim() !== ""
    // Stage only paths git can still see: after `git rm`, a pathspec matching nothing makes `git add` fail.
    for (const rel of rels) {
      const spec = `:(literal)${rel}`
      const onDisk = await fs.lstat(path.join(root, rel)).then(() => true, () => false)
      if (onDisk || (await git(root, ["ls-files", "--", spec], deps)).trim()) await git(root, ["add", "-A", "--", spec], deps)
    }
    const msg = !st ? `Remove bot ${await committedName(root, slug, deps)}` : `${inHead ? "Update" : "Add"} bot ${(await readBot(root, slug))?.name ?? slug}`
    try {
      await gitCommit(root, ["commit", "-m", msg, "--", ...specs], deps.exec)
      return { ok: true as const }
    } catch (err) {
      return fail(`History update failed again: ${errText(err)}`)
    }
  })
}
