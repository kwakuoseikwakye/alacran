import fs from "node:fs/promises"
import path from "node:path"
import yaml from "yaml"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import { commitFile, gitCommit, type ExecFileFn } from "@/lib/git-commit-file"
import { defaultExecFile } from "@/lib/default-exec-file"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { isPaletteColor } from "@/lib/os/departments/palette"
import { MAX_NAME, slugify } from "@/lib/os/departments/rules"
import { contained, dirtyPaths, withFileLock } from "@/lib/os/departments/safety"
import { lockKey } from "@/lib/os/departments/mutations"
import { listBots, readBot } from "./bots"
import { DEFAULT_BOT_COLOR, DEFAULT_BOT_SLUG, SOUL_MAX_CHARS, isBotSlug, stripSoulControl } from "./types"

export type BotInput = { name: string; color: string; agent: AiExecutorId | null; soul: string }
type Company = { id: string; rootPath: string; kind: string }
export type BotWriteDeps = { exec: ExecFileFn; rename: typeof fs.rename; agents: () => Promise<Company[]> }
export const realBotDeps: BotWriteDeps = { exec: defaultExecFile, rename: fs.rename, agents: getEffectiveAgents }

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** URL segments under /c/:id/bots/ plus every executor id (the chat-scratch folder names). */
export const RESERVED_BOT_SLUGS: ReadonlySet<string> = new Set(["new", "settings", ...Object.keys(AI_EXECUTORS)])

const CONTROL = /[\u0000-\u001f\u007f]/

/** Validates whichever fields are present; returns the normalised ones. */
function validate(input: Partial<Record<keyof BotInput, unknown>>): { ok: true; value: Partial<BotInput> } | Fail {
  const value: Partial<BotInput> = {}
  // A field whose value is undefined is absent, so `{ name: undefined }` can never clear or rename anything.
  if (input.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : ""
    if (!name) return fail("Give the bot a name.")
    if (name.length > MAX_NAME) return fail(`Keep the name to ${MAX_NAME} characters or fewer.`)
    if (/[/\\]/.test(name)) return fail("The name can't contain a slash.")
    if (name.startsWith(".")) return fail("The name can't start with a dot.")
    if (CONTROL.test(name)) return fail("The name must be a single line.")
    value.name = name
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

export function pickBotSlug(name: string, taken: ReadonlySet<string>): string {
  const base = slugify(name) || "bot"
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "" : `-${n}`
    const slug = `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`
    if (!RESERVED_BOT_SLUGS.has(slug) && !taken.has(slug)) return slug
  }
}

function botYaml(b: { name: string; color: string; agent: AiExecutorId | null }): string {
  return yaml.stringify({ name: b.name, color: b.color, ...(b.agent ? { agent: b.agent } : {}), skills: [], tools: [], routines: [], voice: {} })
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

const onDisk = async (root: string) => (await listBots(root)).filter((b) => !b.implicit)

/** Writes a brand-new bot folder (wx, so an existing file is never overwritten); removes what it wrote on failure. */
async function writeNewBot(root: string, slug: string, bot: { name: string; color: string; agent: AiExecutorId | null; soul: string }): Promise<string[]> {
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
  input: Omit<BotInput, "soul"> & { soul?: string },
  deps: BotWriteDeps = realBotDeps,
): Promise<({ ok: true; slug: string } & Committed) | Fail> {
  return locked(companyId, deps, "create the bot", async (root) => {
    const v = validate({ name: input.name ?? "", color: input.color ?? null, agent: input.agent ?? null, soul: input.soul ?? "" })
    if (!v.ok) return v
    const bot = v.value as BotInput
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
      if (withAssistant) paths.push(...(await writeNewBot(root, DEFAULT_BOT_SLUG, { name: "Assistant", color: DEFAULT_BOT_COLOR, agent: null, soul: "" })))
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
    const v = validate(input)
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
    try {
      await gitCommit(root, ["commit", "-m", msg, "--", rel], deps.exec)
      return { ok: true as const }
    } catch (err) {
      return { ok: true as const, ...savedLocally(err) }
    }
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
    // The first bot in a company is written beside the Assistant in one commit; a retry finishes both.
    const assistantNew =
      slug !== DEFAULT_BOT_SLUG &&
      !(await git(root, ["ls-tree", "HEAD", "--", `bots/${DEFAULT_BOT_SLUG}`], deps).catch(() => "")).trim() &&
      (await git(root, ["--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", `bots/${DEFAULT_BOT_SLUG}`], deps)).trim() !== ""
    if (assistantNew) rels.unshift(`bots/${DEFAULT_BOT_SLUG}`)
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
