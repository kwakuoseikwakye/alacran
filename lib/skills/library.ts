import { constants } from "node:fs"
import { lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { BLOCK, MAX_SKILL_BYTES, MAX_SKILL_FILES, scanThisMac, type ScanResult } from "@/lib/import/scan"
import { addToMcpPool, MCP_POOL_PATH, readMcpPool } from "@/lib/mcp-pool"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import { commandToSkillMarkdown } from "@/lib/portable-skills"
import { parseFrontmatter } from "@/lib/skills/parse-frontmatter"
import { SAFE_NAME, isIgnoredEntry, writeTree, type Tree } from "@/lib/skills/sync-agent-skills"

/**
 * The app's own skills library: copies of skills found on this Mac, chosen by the person on the
 * import screen. Originals are only ever read. Every name is re-resolved from a fresh scan here, so
 * a client can name a skill but never point at a path.
 */
export const LIBRARY_DIR = () => dataPath("skills")
export const SOURCE_FILE = ".source.json"

export type LibrarySkill = { name: string; description: string; source: string; importedAt: string }
export type LibraryDeps = {
  home?: string
  env?: Record<string, string | undefined>
  libraryDir?: string
  poolPath?: string
  scan?: () => Promise<ScanResult>
  now?: () => Date
}

const NOT_FOUND = "not found on this Mac"
const IN_LIBRARY = "already in your library"
const COULD_NOT = "couldn't copy it"

class Refusal extends Error {}

const rescan = (deps: LibraryDeps) => (deps.scan ?? (() => scanThisMac({ home: deps.home, env: deps.env })))()

export async function listLibrary(deps: Pick<LibraryDeps, "libraryDir"> = {}): Promise<LibrarySkill[]> {
  const dir = deps.libraryDir ?? LIBRARY_DIR()
  const out: LibrarySkill[] = []
  let names: string[]
  try {
    names = (await readdir(dir)).filter((n) => !n.startsWith(".") && SAFE_NAME.test(n)).sort()
  } catch {
    return out
  }
  for (const name of names) {
    try {
      const md = path.join(dir, name, "SKILL.md")
      const [d, f] = await Promise.all([lstat(path.join(dir, name)), lstat(md)])
      if (!d.isDirectory() || !f.isFile()) continue
      const fm = parseFrontmatter(await readFile(md, "utf-8"))
      const stamp = await readFile(path.join(dir, name, SOURCE_FILE), "utf-8").then(JSON.parse).catch(() => ({}))
      out.push({
        name,
        description: unquote(fm.description ?? ""),
        source: typeof stamp.source === "string" ? stamp.source : "",
        importedAt: typeof stamp.importedAt === "string" ? stamp.importedAt : "",
      })
    } catch {
      // An unreadable entry is left out, never a crashed list.
    }
  }
  return out
}

/**
 * Takes one skill out of the app's library. Only that folder: a company that already uses the skill
 * has its own copy in its repo, and nothing here reaches it. The name is the client's, so it is
 * checked like an import name, and a link is refused rather than followed or unlinked.
 */
export async function removeLibrarySkillImpl(
  name: string,
  deps: Pick<LibraryDeps, "libraryDir"> = {}
): Promise<{ ok: true } | { ok: false; message: string }> {
  const lib = deps.libraryDir ?? LIBRARY_DIR()
  if (typeof name !== "string" || name.length === 0 || name.length > 100 || !SAFE_NAME.test(name)) {
    return { ok: false, message: "That isn't a skill name." }
  }
  const target = path.resolve(lib, name)
  if (path.dirname(target) !== path.resolve(lib)) return { ok: false, message: "That isn't a skill name." }
  const st = await lstat(target).catch(() => null)
  if (!st) return { ok: false, message: "That skill isn't in your library." }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    return { ok: false, message: "That entry isn't a skill folder Alacrán made, so it was left alone." }
  }
  // The folder itself is not a link, so its real parent must be the library's real path.
  if (path.dirname(await realpath(target)) !== (await realpath(lib))) {
    return { ok: false, message: "That entry isn't a skill folder Alacrán made, so it was left alone." }
  }
  // rm unlinks links found inside the folder; it never follows them.
  await rm(target, { recursive: true })
  return { ok: true }
}

export async function importSkillsImpl(
  names: string[],
  deps: LibraryDeps = {}
): Promise<{ imported: string[]; skipped: { name: string; reason: string }[] }> {
  const lib = deps.libraryDir ?? LIBRARY_DIR()
  const now = deps.now ?? (() => new Date())
  const { skills } = await rescan(deps)
  const imported: string[] = []
  const skipped: { name: string; reason: string }[] = []

  for (const name of [...new Set(names)]) {
    const c = skills.find((s) => s.name === name)
    if (!c || !c.path) {
      skipped.push({ name, reason: c?.blocked ?? NOT_FOUND })
      continue
    }
    if (c.blocked || !SAFE_NAME.test(c.name)) {
      skipped.push({ name, reason: c.blocked ?? BLOCK.name })
      continue
    }
    const dest = path.join(lib, c.name)
    if (await lstat(dest).then(() => true, () => false)) {
      skipped.push({ name, reason: IN_LIBRARY })
      continue
    }
    await mkdir(lib, { recursive: true, mode: 0o700 })
    // Same folder as the destination, so the final rename is atomic and never crosses a disk.
    const tmp = await mkdtemp(path.join(lib, ".import-"))
    try {
      const tree = await readUntrusted(c.path)
      await writeTree(tmp, tree)
      // The stamp goes last: it only exists on a copy that is complete.
      const stamp = { source: c.source, originalPath: c.path, importedAt: now().toISOString() }
      await writeFile(path.join(tmp, SOURCE_FILE), `${JSON.stringify(stamp, null, 2)}\n`, { mode: 0o600 })
      if (await lstat(dest).then(() => true, () => false)) throw new Refusal(IN_LIBRARY)
      // ponytail: check-then-rename; an empty dest created in between would be replaced. Only this app
      // writes the library, so that window is not reachable by anything but a second import of itself.
      await rename(tmp, dest)
      imported.push(name)
    } catch (err) {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
      skipped.push({ name, reason: err instanceof Refusal ? err.message : COULD_NOT })
    }
  }
  return { imported, skipped }
}

/**
 * Reads a scanned skill again, as untrusted input: the tree may have changed since the scan. Links
 * anywhere are refused (not skipped), every directory's real path must still be where it was, files
 * are opened O_NOFOLLOW and re-checked by fstat, and the size caps and credential check run again.
 * ponytail: path-based — a parent swapped for a link mid-walk is caught by the realpath checks, not
 * prevented; an openat-style walk would close that, and Node has none.
 *
 * `checkCredentials: false` is for a source that cannot carry a secret in from outside: Alacrán's own
 * bundled packs and the company's own skills (a copy within the repo). Their docs legitimately show
 * `password: …` in examples, which the check would refuse. Every other rule still applies.
 */
export async function readUntrusted(src: string, opts: { checkCredentials?: boolean } = {}): Promise<Tree> {
  const checkCredentials = opts.checkCredentials !== false
  const top = await lstat(src)
  if (top.isSymbolicLink()) throw new Refusal(BLOCK.link)
  if (top.isFile()) {
    // A Codex prompt: one markdown file becomes SKILL.md.
    const { data, mode } = await readFileNoFollow(src, checkCredentials)
    return new Map([["SKILL.md", { data: Buffer.from(commandToSkillMarkdown(path.basename(src, ".md"), data.toString("utf-8"))), mode }]])
  }
  if (!top.isDirectory()) throw new Refusal(NOT_FOUND)
  // The scanner allows a source ROOT reached through a link (e.g. ~/.agents/skills), so the expected
  // real location is anchored once here; nothing below it may move.
  const realTop = await realpath(src)
  const tree: Tree = new Map()
  let bytes = 0
  let dirs = 0

  const walk = async (rel: string): Promise<void> => {
    const abs = rel ? path.join(src, ...rel.split("/")) : src
    if ((await realpath(abs)) !== (rel ? path.join(realTop, ...rel.split("/")) : realTop)) throw new Refusal(BLOCK.link)
    for (const n of (await readdir(abs)).sort()) {
      if (isIgnoredEntry(n)) continue
      const r = rel ? `${rel}/${n}` : n
      const p = path.join(abs, n)
      const s = await lstat(p)
      if (s.isSymbolicLink()) throw new Refusal(BLOCK.link)
      if (s.isDirectory()) {
        if (++dirs > MAX_SKILL_FILES) throw new Refusal(BLOCK.big)
        await walk(r)
      } else if (s.isFile()) {
        if (tree.size + 1 > MAX_SKILL_FILES) throw new Refusal(BLOCK.big)
        const file = await readFileNoFollow(p, checkCredentials)
        bytes += file.data.length
        if (bytes > MAX_SKILL_BYTES) throw new Refusal(BLOCK.big)
        tree.set(r, file)
      }
      // Sockets, FIFOs and devices are not skill content: left behind, as the scanner ignores them.
    }
  }
  await walk("")
  if (!tree.has("SKILL.md")) throw new Refusal(NOT_FOUND)
  return tree
}

async function readFileNoFollow(p: string, checkCredentials: boolean): Promise<{ data: Buffer; mode: number }> {
  let fh
  try {
    // O_NONBLOCK: a file swapped for a FIFO must not hang the import on open.
    fh = await open(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ELOOP") throw new Refusal(BLOCK.link)
    throw err
  }
  try {
    const st = await fh.stat()
    if (!st.isFile()) throw new Refusal(BLOCK.link)
    if (st.size > MAX_SKILL_BYTES) throw new Refusal(BLOCK.big)
    const data = await fh.readFile()
    if (data.length > MAX_SKILL_BYTES) throw new Refusal(BLOCK.big)
    // latin1 maps every byte to one char, so a key inside a binary file is still seen (as the scan does).
    if (checkCredentials && looksLikeCredential(data.toString("latin1"))) throw new Refusal(BLOCK.secret)
    // Permission bits only, exactly the source's: no setuid/sticky, and never more exec than it had.
    return { data, mode: st.mode & 0o777 }
  } finally {
    await fh.close()
  }
}

export async function importMcpImpl(
  names: string[],
  deps: LibraryDeps = {}
): Promise<{ added: string[]; skipped: { name: string; reason: string }[]; notes: { name: string; note: string }[] }> {
  const poolPath = deps.poolPath ?? MCP_POOL_PATH
  const { mcp } = await rescan(deps)
  const added: string[] = []
  const skipped: { name: string; reason: string }[] = []
  const notes: { name: string; note: string }[] = []

  for (const name of [...new Set(names)]) {
    const found = mcp.filter((m) => m.name === name)
    const c = found.find((m) => m.importable && m.kind === "remote" && m.url)
    if (!c || !c.url) {
      skipped.push({ name, reason: found[0]?.reason ?? NOT_FOUND })
      continue
    }
    if ((await readMcpPool(poolPath)).some((s) => s.name === c.name)) {
      skipped.push({ name, reason: "already in your tools" })
      continue
    }
    // Name and URL only: the scan never carried a header, env or token value to copy.
    const res = await addToMcpPool({ name: c.name, url: c.url }, poolPath)
    if (!res.ok) {
      skipped.push({ name, reason: res.message })
      continue
    }
    added.push(name)
    if (c.needsKey) notes.push({ name, note: "added — you'll add its key in Connected tools" })
  }
  return { added, skipped, notes }
}

function unquote(s: string): string {
  const q = s.length >= 2 && (s[0] === '"' || s[0] === "'") && s.endsWith(s[0])
  if (!q) return s
  try {
    return s[0] === '"' ? (JSON.parse(s) as string) : s.slice(1, -1)
  } catch {
    return s.slice(1, -1)
  }
}
