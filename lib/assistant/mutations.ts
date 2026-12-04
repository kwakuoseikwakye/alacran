import fs from "node:fs/promises"
import path from "node:path"
import yaml from "yaml"
import { commitFile, type ExecFileFn } from "@/lib/git-commit-file"
import { defaultExecFile } from "@/lib/default-exec-file"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { slugify } from "@/lib/os/departments/rules"
import { contained, dirtyPaths, withFileLock } from "@/lib/os/departments/safety"
import { lockKey } from "@/lib/os/departments/mutations"
import { CANONICAL_SKILLS_DIR, MIRROR_DIRS, MIRROR_MANIFEST, foldName, syncAgentSkills, writeTree, type Tree } from "@/lib/skills/sync-agent-skills"
import { LIBRARY_DIR, readUntrusted, SOURCE_FILE } from "@/lib/skills/library"
import { committablePaths } from "@/lib/portable-skills"
import { companySkillFile, isSkillName } from "./skills"
import { DEFAULT_PACKS_ROOT, packSkillsSource, shipsSkill, VENDORED_SKILL_PACKS } from "@/lib/vendored-skills"
import { checkRoutineFields, MAX_ROUTINES, type Routine } from "./routine-def"
import { forgetRoutineOn, refreshRoutineOn } from "./routines"
import { ASSISTANT_SETTINGS_FILE, readAssistantSettings } from "./settings"
import { isSlug, oneLine, SKILL_DESCRIPTION_MAX } from "./basics"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import { skillFrontmatter, storedSkillDraft, type SkillDraft } from "@/lib/chat/skill-draft"
import { parseGithubAddress, readGithubSkill, type GithubFetch, type GithubPreview } from "@/lib/import/github"

type Company = { id: string; rootPath: string; kind: string }
/** `libraryDir`: Alacrán's own skills library, where a skill the company lacks is copied from. */
/** `dataDir`: app data, where a deleted routine's on-this-computer switch is dropped. */
/** `packsRoot`: Alacrán's own packs (templates/packs), where "Add from a pack" copies from. */
/** `fetch`: GitHub import's only network seam; unset means the global fetch, so every test injects one. */
export type AssistantWriteDeps = {
  exec: ExecFileFn
  rename: typeof fs.rename
  agents: () => Promise<Company[]>
  libraryDir?: string
  dataDir?: string
  now?: () => Date
  packsRoot?: string
  fetch?: GithubFetch
}
export const realAssistantDeps: AssistantWriteDeps = { exec: defaultExecFile, rename: fs.rename, agents: getEffectiveAgents }

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })
const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** The registered company's root, refusing anything Alacrán doesn't manage. */
async function companyRoot(companyId: string, deps: AssistantWriteDeps): Promise<string | Fail> {
  const company = (await deps.agents()).find((a) => a.id === companyId)
  if (!company) return fail(`Company not found: ${companyId}`)
  if (company.kind !== "command-set") return fail("Alacrán doesn't manage this folder, so its assistant can't be changed here.")
  return company.rootPath
}

/** Run `fn` under the company's write lock (shared with departments and add-company-pack); never throws. */
async function locked<T extends { ok: boolean }>(companyId: string, deps: AssistantWriteDeps, what: string, fn: (root: string) => Promise<T | Fail>): Promise<T | Fail> {
  try {
    const root = await companyRoot(companyId, deps)
    if (typeof root !== "string") return root
    return await withFileLock(lockKey(root), () => fn(root))
  } catch (err) {
    return fail(`Couldn't ${what}: ${errText(err)}`)
  }
}

/** Every path must stay inside the company and have no uncommitted changes. */
async function refuseUnsafe(root: string, rels: string[], deps: AssistantWriteDeps): Promise<Fail | null> {
  for (const rel of rels) {
    if (!(await contained(root, path.join(root, rel)))) return fail("That file points outside this company, so nothing was changed.")
  }
  const dirty = await dirtyPaths(root, rels, deps.exec)
  if (dirty.length) return fail(`${dirty[0].slice(3)} has changes that aren't saved to history yet. Save or discard them first.`)
  return null
}

/** Temp file + rename, so a reader never sees half a file. */
async function replaceFile(file: string, text: string, deps: AssistantWriteDeps) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  try {
    await fs.writeFile(tmp, text, { encoding: "utf8", flag: "wx" })
    await deps.rename(tmp, file)
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

type Committed = { message?: string }
async function commit(root: string, paths: string[], msg: string, deps: AssistantWriteDeps): Promise<Committed> {
  try {
    await commitFile(root, paths, msg, deps.exec)
    return {}
  } catch (err) {
    return { message: `Saved locally; history update failed: ${errText(err)}` }
  }
}

/**
 * The settings file parsed for an edit (an empty document when absent), after the safety checks. Persona keys,
 * other keys and comments survive because only `doc.set` touches it.
 */
async function openSettings(root: string, deps: AssistantWriteDeps): Promise<{ doc: yaml.Document; file: string } | Fail> {
  const unsafe = await refuseUnsafe(root, [ASSISTANT_SETTINGS_FILE], deps)
  if (unsafe) return unsafe
  const file = path.join(root, ...ASSISTANT_SETTINGS_FILE.split("/"))
  // Nor through a linked folder: git won't commit beyond a symlink, so the write would land and never be saved.
  for (const dir of [path.dirname(path.dirname(file)), path.dirname(file)]) {
    const d = await fs.lstat(dir).catch(() => null)
    if (d && !d.isDirectory()) return fail(`${path.relative(root, dir)} isn't a plain folder, so nothing was changed.`)
  }
  const st = await fs.lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null
    throw err
  })
  if (!st) return { doc: new yaml.Document({}), file }
  // Never write through a link, even one that stays inside.
  if (!st.isFile()) return fail(`${ASSISTANT_SETTINGS_FILE} isn't a plain file, so nothing was changed.`)
  const doc = yaml.parseDocument(await fs.readFile(file, "utf8"))
  if (doc.errors.length) return fail(`${ASSISTANT_SETTINGS_FILE} can't be read. Fix it by hand first.`)
  if (doc.contents === null) return { doc: new yaml.Document({}), file }
  if (!yaml.isMap(doc.contents)) return fail(`${ASSISTANT_SETTINGS_FILE} can't be read. Fix it by hand first.`)
  return { doc, file }
}

async function save(root: string, doc: yaml.Document, file: string, msg: string, deps: AssistantWriteDeps): Promise<Committed> {
  await replaceFile(file, doc.toString({ lineWidth: 0 }), deps)
  return commit(root, [ASSISTANT_SETTINGS_FILE], msg, deps)
}

const TOOL_ID = /^(mcp|composio):[a-z0-9][a-z0-9_-]{0,63}$/i

/** Switches one connected tool (`mcp:<name>` / `composio:<slug>`) on or off for the assistant. Only the settings file changes. */
export async function setAssistantToolImpl(companyId: string, toolId: string, on: boolean, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, on ? "give the assistant the tool" : "take the tool away", async (root) => {
    if (typeof on !== "boolean") return fail("Choose on or off.")
    // Removing is harmless, so a hand-edited grant that doesn't match the id format can still be taken away.
    if (typeof toolId !== "string" || !(on ? TOOL_ID.test(toolId) : toolId.length > 0 && toolId.length <= 200)) return fail("That isn't a tool.")
    const { tools } = await readAssistantSettings(root)
    if (tools.includes(toolId) === on) return { ok: true as const }
    const opened = await openSettings(root, deps)
    if ("ok" in opened) return opened
    opened.doc.set("tools", on ? [...tools, toolId] : tools.filter((t) => t !== toolId))
    return { ok: true as const, ...(await save(root, opened.doc, opened.file, `${on ? "Let" : "Stop"} the assistant ${on ? "use" : "using"} ${toolId}`, deps)) }
  })
}

/** `slugify(name)` (or `fallback`), suffixed -2, -3... until free; always within the 40-char slug limit. */
function pickSlug(name: string, fallback: string, free: (slug: string) => boolean): string {
  const base = slugify(name) || fallback
  for (let n = 1; ; n++) {
    const slug = slugWithSuffix(base, n)
    if (free(slug)) return slug
  }
}

/** `base` for n = 1, else `base-<n>`, within the 40-char slug limit. */
const slugWithSuffix = (base: string, n: number) => {
  const suffix = n === 1 ? "" : `-${n}`
  return `${base.slice(0, 40 - suffix.length).replace(/-+$/, "")}${suffix}`
}

/** The settings document's `routines:` list node (created when absent). */
function routinesNode(doc: yaml.Document): yaml.YAMLSeq | Fail {
  const node = doc.get("routines", true)
  if (node === undefined || (yaml.isScalar(node) && node.value === null)) doc.set("routines", doc.createNode([]))
  else if (!yaml.isSeq(node)) return fail(`The routines in ${ASSISTANT_SETTINGS_FILE} aren't a list. Fix it by hand first.`)
  return doc.get("routines", true) as yaml.YAMLSeq
}
const entryId = (item: unknown) => (yaml.isMap(item) ? item.get("id") : undefined)

/**
 * Adds a routine (no `id`: one is made from the name) or edits one by `id`. Only the settings file changes, in
 * one pathspec-scoped commit; other keys, comments and an edited entry's own extra keys are kept. Whether it runs
 * is a separate, per-computer choice (routines.ts), so a saved routine starts paused.
 */
export async function saveRoutineImpl(companyId: string, input: unknown, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true; id: string } & Committed) | Fail> {
  return locked(companyId, deps, "save the routine", async (root) => {
    const v = checkRoutineFields(input)
    if (!v.ok) return v
    const editId = (input as { id?: unknown }).id
    if (editId !== undefined && !isSlug(editId)) return fail("That isn't a routine.")
    const current = await readAssistantSettings(root)
    const opened = await openSettings(root, deps)
    if ("ok" in opened) return opened
    const seq = routinesNode(opened.doc)
    if ("ok" in seq) return seq
    const ids = seq.items.map(entryId)
    let id: string
    if (editId !== undefined) {
      const n = ids.filter((x) => x === editId).length
      if (n === 0) return fail("That routine doesn't exist any more.")
      if (n > 1) return fail("Two routines share this id. Fix it by hand first.")
      id = editId
    } else {
      // Raw entries, not just readable ones: hand-edited invalid entries must not let the file grow past the cap.
      if (Math.max(current.routines.length, ids.length) >= MAX_ROUTINES) return fail(`The assistant can have at most ${MAX_ROUTINES} routines.`)
      id = pickSlug(v.value.name, "routine", (s) => !ids.includes(s))
      // A new routine always starts paused: drop any stale switch (a recreated id, a hand-edited file) first, fail closed.
      try {
        await forgetRoutineOn(companyId, id, { dataDir: deps.dataDir })
      } catch {
        return fail("Couldn't prepare the routine on this computer. Try again.")
      }
    }
    const routine: Routine = { id, ...v.value }
    if (editId !== undefined) {
      const item = seq.items.find((it) => entryId(it) === id) as yaml.YAMLMap
      // An edit that leaves out `days` keeps the stored ones; checkRoutineFields only defaults them for an add.
      const fields = (input as { days?: unknown }).days === undefined ? (["name", "prompt", "time"] as const) : (["name", "prompt", "time", "days"] as const)
      for (const k of fields) item.set(k, opened.doc.createNode(routine[k]))
    } else {
      seq.add(opened.doc.createNode(routine))
    }
    const committed = await save(root, opened.doc, opened.file, `${editId !== undefined ? "Update" : "Add"} routine ${routine.name}`, deps)
    // Retimed while ON here: a time that has already passed today waits for tomorrow, best-effort like delete's forget.
    if (editId !== undefined && current.routines.find((r) => r.id === id)?.time !== routine.time) {
      await refreshRoutineOn(companyId, id, routine.time, { dataDir: deps.dataDir, now: deps.now }).catch(() => {})
    }
    return { ok: true as const, id, ...committed }
  })
}

/** Removes a routine from the settings file (one commit), then drops its on-this-computer switch, best-effort. */
export async function deleteRoutineImpl(companyId: string, id: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "remove the routine", async (root) => {
    if (!isSlug(id)) return fail("That isn't a routine.")
    const current = await readAssistantSettings(root)
    const opened = await openSettings(root, deps)
    if ("ok" in opened) return opened
    const seq = opened.doc.get("routines", true)
    // Every entry with this id goes: a duplicated id is unreadable past its first entry anyway.
    const kept = yaml.isSeq(seq) ? seq.items.filter((it) => entryId(it) !== id) : null
    if (!yaml.isSeq(seq) || !kept || kept.length === seq.items.length) return fail("That routine doesn't exist any more.")
    seq.items = kept
    const name = current.routines.find((r) => r.id === id)?.name ?? id
    const committed = await save(root, opened.doc, opened.file, `Remove routine ${name}`, deps)
    await forgetRoutineOn(companyId, id, { dataDir: deps.dataDir }).catch(() => {})
    return { ok: true as const, ...committed }
  })
}

/** The paths a library skill's copy into the company touches; the dirty-path refusal uses them. */
const skillCopyPaths = (name: string) => [`${CANONICAL_SKILLS_DIR}/${name}`, ...MIRROR_DIRS.map((d) => `${d}/${name}`)]

/** The library's copy of a skill as it lands in a company: read as untrusted (no links, size caps, credential check). */
async function libraryTree(name: string, deps: AssistantWriteDeps): Promise<Tree> {
  const tree = await readUntrusted(path.join(deps.libraryDir ?? LIBRARY_DIR(), name))
  // Where it came from on this Mac is the library's business, not the company's history.
  tree.delete(SOURCE_FILE)
  return tree
}

/**
 * Writes a skill's files into `.agents/skills/<name>`, then generates the other agents' copies. Returns every
 * path to commit: the skill, and everything the sync wrote or removed (all app-generated copies plus the manifest).
 * Committing only this skill's copies would leave HEAD's manifest describing copies HEAD doesn't hold, which a
 * fresh clone then reads as hand-edited forever. Never overwrites: a folder already there is an error.
 */
export async function installSkillTree(root: string, name: string, tree: Tree, deps: AssistantWriteDeps): Promise<string[]> {
  // One level deep, whatever the source: a SKILL.md anywhere but the top would be a skill inside a skill.
  const nested = [...tree.keys()].find((rel) => rel !== "SKILL.md" && foldName(path.posix.basename(rel)) === "skill.md")
  if (nested) throw new Error(`a skill can't hold another skill, and this one has ${nested}`)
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

/** Copies a library skill into the company (see installSkillTree). */
export async function copyLibrarySkill(root: string, name: string, deps: AssistantWriteDeps): Promise<string[]> {
  return installSkillTree(root, name, await libraryTree(name, deps), deps)
}

/**
 * Brings one skill from Alacrán's library into the company, once. A company skill of the same name is never
 * overwritten: that is refused with a sentence. One pathspec-scoped commit of exactly what was written.
 */
export async function addLibrarySkillImpl(companyId: string, skillName: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "bring the skill into this company", async (root) => {
    if (!isSkillName(skillName)) return fail("That isn't a skill.")
    // The same names New skill and Make my own copy refuse: one a pack ships would be replaced by a later update.
    // A library skill's name can't be changed here, so that case gets its own sentence.
    if (await shipsSkill(packsRootOf(deps), skillName)) {
      return fail(`Alacrán ships its own skill called ${skillName}, and a later update would replace this one, so nothing was changed. You can add Alacrán's from its pack instead.`)
    }
    const taken = await nameProblem(root, skillName, deps)
    if (taken) return taken
    if (!(await fs.lstat(path.join(deps.libraryDir ?? LIBRARY_DIR(), skillName)).then((s) => s.isDirectory(), () => false))) {
      return fail("That skill isn't in Alacrán's library any more.")
    }
    const unsafe = await refuseUnsafe(root, [...skillCopyPaths(skillName), MIRROR_MANIFEST], deps)
    if (unsafe) return unsafe
    let touched: string[]
    try {
      touched = await copyLibrarySkill(root, skillName, deps)
    } catch (err) {
      return fail(`Couldn't bring that skill into this company: ${errText(err)}`)
    }
    return { ok: true as const, ...(await commit(root, touched, `Add skill ${skillName} from the library`, deps)) }
  })
}

const packsRootOf = (deps: Pick<AssistantWriteDeps, "packsRoot">) => deps.packsRoot ?? DEFAULT_PACKS_ROOT

/** A name the company may give a new skill: not one it holds in any agent's folder, and not one a pack ships. */
async function nameProblem(root: string, name: string, deps: Pick<AssistantWriteDeps, "packsRoot">): Promise<Fail | null> {
  if (await companySkillFile(root, name)) return fail(`This company already has a skill called ${name}, so nothing was changed.`)
  if (await fs.lstat(path.join(root, ...CANONICAL_SKILLS_DIR.split("/"), name)).then(() => true, () => false)) {
    return fail(`Something called ${name} is already in this company's skills folder, so nothing was changed.`)
  }
  if (await shipsSkill(packsRootOf(deps), name)) {
    return fail(`Alacrán ships a skill called ${name}, and a later update could replace yours. Choose another name.`)
  }
  return null
}

export { SKILL_DESCRIPTION_MAX }

/**
 * The SKILL.md a new skill starts with. JSON-quoted description: valid YAML that nothing typed can break out of.
 * With a `body` (a skill drafted in chat), the body follows the app's own frontmatter: the model never writes one.
 */
export function newSkillMarkdown(slug: string, title: string, description: string, body?: string): string {
  if (body === undefined) return `${skillFrontmatter(slug, description)}\n# ${title}\n\nWrite here, in plain words, what your assistant should do when this skill is used.\n`
  const text = body.replace(/^\s+/, "")
  return `${skillFrontmatter(slug, description)}\n${text}${text.endsWith("\n") ? "" : "\n"}`
}

const md = (text: string): Tree => new Map([["SKILL.md", { data: Buffer.from(text, "utf8"), mode: 0o644 }]])
const skillMdPath = (root: string, name: string) => path.join(root, ...CANONICAL_SKILLS_DIR.split("/"), name, "SKILL.md")

/**
 * "New skill": `.agents/skills/<slug>/SKILL.md` with frontmatter, plus each agent's copy, in one commit. A name
 * the company already holds, or one a pack ships, is refused and nothing is written.
 */
export async function createSkillImpl(companyId: string, name: string, description: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true; path: string } & Committed) | Fail> {
  return locked(companyId, deps, "make the skill", async (root) => {
    if (typeof name !== "string" || typeof description !== "string") return fail("Give the skill a name and say when it gets used.")
    const slug = slugify(name)
    if (!slug || !isSkillName(slug)) return fail("Give the skill a name with at least one letter or number in it.")
    const when = oneLine(description, Infinity)
    if (!when) return fail("Say in one sentence when the skill gets used.")
    if (when.length > SKILL_DESCRIPTION_MAX) return fail(`Keep "when it gets used" to one short sentence (${SKILL_DESCRIPTION_MAX} characters at most).`)
    const taken = await nameProblem(root, slug, deps)
    if (taken) return taken
    const unsafe = await refuseUnsafe(root, [...skillCopyPaths(slug), MIRROR_MANIFEST], deps)
    if (unsafe) return unsafe
    let touched: string[]
    try {
      touched = await installSkillTree(root, slug, md(newSkillMarkdown(slug, oneLine(name, 100), when)), deps)
    } catch (err) {
      return fail(`Couldn't make the skill: ${errText(err)}`)
    }
    return { ok: true as const, path: skillMdPath(root, slug), ...(await commit(root, touched, `Add skill ${slug}`, deps)) }
  })
}

/** The SKILL.md with its frontmatter `name:` set to `slug` (inserted when absent; a frontmatter block added when there is none). */
export function withSkillName(text: string, slug: string): string {
  const open = text.match(/^---\r?\n/)
  // The body and its closing newline are optional together: `---\n---\n` is an empty frontmatter, not none.
  const fm = open ? text.match(/^---\r?\n(?:([\s\S]*?)\r?\n)?---(\r?\n|$)/) : null
  if (!open || !fm) return `---\nname: ${slug}\n---\n${text}`
  const body = fm[1] ?? ""
  const next = /^name:.*$/m.test(body) ? body.replace(/^name:.*$/m, `name: ${slug}`) : `name: ${slug}\n${body}`
  return text.slice(0, open[0].length) + next + text.slice(open[0].length + body.length)
}

/**
 * Reads a pack's or the company's own skill folder as untrusted input (no links, size caps), turning a
 * refusal into a sentence. No credential check: neither source brings anything in from outside the app or
 * the company, and bundled docs show example passwords the check would refuse.
 */
async function untrustedTree(src: string): Promise<Tree | Fail> {
  try {
    return await readUntrusted(src, { checkCredentials: false })
  } catch (err) {
    return fail(`That skill can't be copied: ${errText(err)}.`)
  }
}

/**
 * "Make my own copy": copies one of the company's skills (usually an app-shipped one) to a new name the user
 * owns. The original is only ever read. The copy's name is never one a pack ships, so a later pack update
 * cannot replace it, and it is editable.
 */
export async function copySkillImpl(companyId: string, skillName: string, newName: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true; path: string } & Committed) | Fail> {
  return locked(companyId, deps, "copy the skill", async (root) => {
    if (!isSkillName(skillName)) return fail("That isn't a skill.")
    const slug = typeof newName === "string" ? slugify(newName) : ""
    if (!slug || !isSkillName(slug)) return fail("Give the copy a name with at least one letter or number in it.")
    const src = path.join(root, ...CANONICAL_SKILLS_DIR.split("/"), skillName)
    // A folder with no SKILL.md isn't a skill (the list never shows one), so it gets the same sentence.
    const isSkill = await fs.lstat(src).then((st) => st.isDirectory(), () => false) && (await fs.lstat(path.join(src, "SKILL.md")).then((st) => st.isFile(), () => false))
    if (!(await contained(root, src)) || !isSkill) return fail("That skill isn't in this company any more.")
    const taken = await nameProblem(root, slug, deps)
    if (taken) return taken
    const tree = await untrustedTree(src)
    if ("ok" in tree) return tree
    const skillMd = tree.get("SKILL.md")
    if (!skillMd) return fail("That skill isn't in this company any more.")
    tree.set("SKILL.md", { ...skillMd, data: Buffer.from(withSkillName(skillMd.data.toString("utf8"), slug), "utf8") })
    const unsafe = await refuseUnsafe(root, [...skillCopyPaths(slug), MIRROR_MANIFEST], deps)
    if (unsafe) return unsafe
    let touched: string[]
    try {
      touched = await installSkillTree(root, slug, tree, deps)
    } catch (err) {
      return fail(`Couldn't copy the skill: ${errText(err)}`)
    }
    return { ok: true as const, path: skillMdPath(root, slug), ...(await commit(root, touched, `Copy skill ${skillName} as ${slug}`, deps)) }
  })
}

/**
 * "Add from Alacrán's packs": one skill from one vendored pack, read as untrusted, into `.agents/skills`, never
 * over a same-named skill. One commit of exactly what was written.
 */
export async function addPackSkillImpl(companyId: string, pack: string, skill: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true } & Committed) | Fail> {
  return locked(companyId, deps, "add the skill", async (root) => {
    if (!VENDORED_SKILL_PACKS.some((p) => p.packDirName === pack)) return fail("That isn't one of Alacrán's packs.")
    if (!isSkillName(skill)) return fail("That isn't a skill.")
    if (await companySkillFile(root, skill)) return fail(`This company already has a skill called ${skill}, so nothing was changed.`)
    const src = path.join((await packSkillsSource(packsRootOf(deps), pack)).dir, skill)
    if (!(await fs.lstat(src).then((st) => st.isDirectory() || st.isSymbolicLink(), () => false))) return fail(`That pack has no skill called ${skill}.`)
    const tree = await untrustedTree(src)
    if ("ok" in tree) return tree
    const unsafe = await refuseUnsafe(root, [...skillCopyPaths(skill), MIRROR_MANIFEST], deps)
    if (unsafe) return unsafe
    let touched: string[]
    try {
      touched = await installSkillTree(root, skill, tree, deps)
    } catch (err) {
      return fail(`Couldn't add the skill: ${errText(err)}`)
    }
    return { ok: true as const, ...(await commit(root, touched, `Add skill ${skill} from Alacrán's ${pack} pack`, deps)) }
  })
}

/**
 * GitHub import, step one ("Show files"): every file one public skill folder would add, with what each is. Takes
 * no lock and writes nothing anywhere. The company, the address and the name are checked first, at no network
 * cost; only then is GitHub read. The tree's bytes are not returned: Install reads the same commit again.
 */
export async function previewGithubSkillImpl(companyId: string, address: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true } & GithubPreview) | Fail> {
  try {
    const root = await companyRoot(companyId, deps)
    if (typeof root !== "string") return root
    const src = parseGithubAddress(address)
    if (!src.ok) return src
    const taken = await nameProblem(root, src.name, deps)
    if (taken) return taken
    const read = await readGithubSkill(src, null, { fetch: deps.fetch })
    if (!read.ok) return read
    return { ok: true, address: src.address, commit: read.commit, name: src.name, description: read.description, files: read.files, settings: read.settings }
  } catch (err) {
    return fail(`Couldn't read that skill: ${errText(err)}`)
  }
}

/**
 * GitHub import, step two ("Install"): the previewed commit read again (immutable, each file verified by its
 * blob SHA, so what installs is byte for byte what was listed), outside the lock so the network never holds up
 * the company's writes. Then, under the lock, the name re-checked and one scoped commit. Scripts keep their
 * bytes and modes: they are flagged in the preview, never stripped. An imported name is never a pack's, so the
 * skill is the company's own to edit.
 */
export async function installGithubSkillImpl(companyId: string, address: string, pinned: string, deps: AssistantWriteDeps = realAssistantDeps): Promise<({ ok: true } & Committed) | Fail> {
  if (typeof pinned !== "string" || !/^[0-9a-f]{40}$/.test(pinned)) return fail("Look at the files again before installing.")
  const src = parseGithubAddress(address)
  if (!src.ok) return src
  let read: Awaited<ReturnType<typeof readGithubSkill>>
  try {
    const root = await companyRoot(companyId, deps)
    if (typeof root !== "string") return root
    const taken = await nameProblem(root, src.name, deps)
    if (taken) return taken
    read = await readGithubSkill(src, pinned, { fetch: deps.fetch })
  } catch (err) {
    return fail(`Couldn't read that skill: ${errText(err)}`)
  }
  if (!read.ok) return read
  const { tree } = read
  return locked(companyId, deps, "add the skill", async (root) => {
    const taken = await nameProblem(root, src.name, deps)
    if (taken) return taken
    const unsafe = await refuseUnsafe(root, [...skillCopyPaths(src.name), MIRROR_MANIFEST], deps)
    if (unsafe) return unsafe
    let touched: string[]
    try {
      touched = await installSkillTree(root, src.name, tree, deps)
    } catch (err) {
      return fail(`Couldn't add the skill: ${errText(err)}`)
    }
    return { ok: true as const, ...(await commit(root, touched, `Add skill ${src.name} from github.com/${src.owner}/${src.repo} at ${pinned.slice(0, 7)}`, deps)) }
  })
}

const CREDENTIAL_DRAFT = "That draft looks like it holds a password or a key, so it wasn't kept. Ask again without it."

/**
 * A skill drafted in chat, made ready to wait for Approve: a free folder name (`<slug>`, then `-2`, `-3`… — never
 * one the company holds in any agent's folder or a pack ships) and a SKILL.md that starts with the app's own
 * frontmatter. Writes nothing; Approve re-checks everything (installDraftedSkillImpl).
 */
export async function composeSkillDraft(
  root: string,
  input: SkillDraft,
  deps: Pick<AssistantWriteDeps, "packsRoot"> = {}
): Promise<{ ok: true; slug: string; files: Record<string, string> } | Fail> {
  if ([input.title, input.description, ...Object.values(input.files)].some(looksLikeCredential)) return fail(CREDENTIAL_DRAFT)
  const base = slugify(input.title) || "skill-from-chat"
  let slug: string | null = null
  for (let n = 1; n <= 20 && slug === null; n++) {
    const candidate = slugWithSuffix(base, n)
    if (isSkillName(candidate) && !(await nameProblem(root, candidate, deps))) slug = candidate
  }
  if (slug === null) return fail("This company already has skills by that name, so the draft wasn't kept. Ask again with another name.")
  const files = { ...input.files, "SKILL.md": newSkillMarkdown(slug, input.title, input.description, input.files["SKILL.md"]) }
  // The frontmatter adds bytes: the record must still pass exactly the check Approve runs.
  if (!storedSkillDraft(slug, { description: input.description, files })) return fail("That draft is too big or can't be read, so it wasn't kept. Ask for a shorter skill.")
  return { ok: true, slug, files }
}

/**
 * Approve for a skill drafted in chat. Under the company lock, in order: the stored record re-checked, the name
 * still free, the paths clean, THEN `claim()` (pending → running, or a sentence why not), then the write and one
 * commit. A refusal before the claim leaves the draft pending; `claimed` says whether the claim happened.
 */
export async function installDraftedSkillImpl(
  companyId: string,
  name: string,
  args: Record<string, unknown>,
  claim: () => Promise<string | null>,
  deps: AssistantWriteDeps = realAssistantDeps
): Promise<({ ok: true; claimed: true } & Committed) | (Fail & { claimed?: true })> {
  let claimed = false
  const result = await locked(companyId, deps, "add the skill", async (root) => {
    const draft = storedSkillDraft(name, args)
    if (!draft) return fail("That draft can't be read any more, so nothing was changed. Ask for it again.")
    const taken = await nameProblem(root, name, deps)
    if (taken) return taken
    const unsafe = await refuseUnsafe(root, [...skillCopyPaths(name), MIRROR_MANIFEST], deps)
    if (unsafe) return unsafe
    const refused = await claim()
    if (refused !== null) return fail(refused)
    claimed = true
    const tree: Tree = new Map(Object.entries(draft.files).map(([rel, text]) => [rel, { data: Buffer.from(text, "utf8"), mode: 0o644 }]))
    let touched: string[]
    try {
      touched = await installSkillTree(root, name, tree, deps)
    } catch (err) {
      return fail(`Couldn't add the skill: ${errText(err)}`)
    }
    return { ok: true as const, claimed: true as const, ...(await commit(root, touched, `Add skill ${name}, drafted in chat`, deps)) }
  })
  return result.ok ? result : { ...result, ...(claimed ? { claimed: true as const } : {}) }
}
