import { createHash } from "node:crypto"
import path from "node:path"
import { BLOCK, MAX_SKILL_BYTES, MAX_SKILL_FILES } from "./scan"
import { parse as parseYaml } from "yaml"
import { foldName, hasControlChars, isIgnoredEntry, type Tree } from "@/lib/skills/sync-agent-skills"
import { oneLine } from "@/lib/assistant/basics"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import { HIDDEN, hidesText } from "@/lib/hidden-text"

/**
 * The app's only fetcher of third-party content: one public skill folder on github.com, read anonymously.
 * Exactly two hosts, both constants; every URL is built from them plus validated, encoded segments, so the
 * person's own string is never sent anywhere. Every request is a GET on which the app sets only `Accept` (no
 * account, key, cookie or custom User-Agent; Node adds its own defaults, which carry nothing about the person),
 * never follows a redirect, and reads a capped body under one timeout.
 * Extend this module rather than adding a second fetcher.
 */
export const GITHUB_API = "https://api.github.com"
export const GITHUB_RAW = "https://raw.githubusercontent.com"
export const GITHUB_TIMEOUT_MS = 60_000

export type GithubFetch = (url: string, init: RequestInit) => Promise<Response>

export type GithubSource = { owner: string; repo: string; ref: string | null; dir: string; name: string; address: string }
export type ImportFile = { path: string; bytes: number; executable: boolean; script: boolean; binary: boolean; text?: string }
export type GithubPreview = { address: string; commit: string; name: string; description: string; files: ImportFile[]; settings: string[] }

type Fail = { ok: false; message: string }
const fail = (message: string): Fail => ({ ok: false, message })

const MAX_ADDRESS = 500
const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/
const REF = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const SHA = /^[0-9a-f]{40}$/
const META_MAX = 256 * 1024
const LISTING_MAX = 8 * 1024 * 1024
const MAX_FOLDERS = 200

const NOT_A_SKILL_ADDRESS = "That isn't the address of a skill's folder on github.com, so nothing was read."
const BAD_NAME = "That address names a skill Alacrán can't add: a skill's name is lowercase letters and digits, joined by single hyphens. Nothing was read."
/**
 * The Agent Skills name shape (agentskills.io: lowercase letters, digits, single hyphens, at most 64, and the name
 * must equal its folder's), for imported names only. ASCII alone is what makes a name unable to pose as another:
 * no space before or after it (`pdf ` and `pdf` + NBSP read as `pdf`), no Cyrillic `р`, fullwidth `ｐ` or `ƒ`, no
 * trailing dot. The looser `[A-Za-z0-9._-]` would also close those; the spec's own shape was chosen because a folder
 * outside it isn't a valid skill anyway, and every skill Alacrán ships and anthropics/skills publishes already fits.
 * Names on the Mac, in the library and in packs keep `isSkillName`, the wider rule this one is inside.
 */
const IMPORT_NAME = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/
const NOT_FOUND = "There's no public skill at that address on GitHub."
const MOVED = "That repository has moved. Paste its new address."
const RATE_LIMITED = "GitHub limits reads without an account, so try again in an hour."
const REFUSED = "GitHub refused to show it."
const TOO_SLOW = "GitHub took too long to answer, so nothing was read."
const UNREACHABLE = "Alacrán couldn't reach GitHub, so check your connection and try again."
const ODD = "GitHub's answer wasn't what Alacrán expected, so nothing was read."
const TOO_BIG = "That repository is too big to read this way, so paste the address of the skill's own commit or a smaller repository."
const SKILL_TOO_BIG = `That skill can't be added: it's ${BLOCK.big}.`
const BAD_PATH = "That skill can't be added: one of its file names has hidden or unsafe characters."
const cantAdd = (rel: string, reason: string) => `That skill can't be added: ${rel} ${reason}.`

/** One decoded path segment that can't climb, hide or carry a separator. An identifier, so the strict rule. */
const goodSegment = (s: string) => s !== "" && s !== "." && s !== ".." && !/[\\/]/.test(s) && !hasControlChars(s) && !HIDDEN.test(s)
/** A `.`, `..` or `%2e` segment in the pasted path, which `new URL` would silently collapse. */
const DOT_SEGMENT = /(^|[/\\])(\.|%2e){1,2}([/\\]|$)/i

/** A github.com address of a skill folder, or a sentence why not. Never throws, never fetches. */
export function parseGithubAddress(input: unknown): ({ ok: true } & GithubSource) | Fail {
  if (typeof input !== "string" || input.length > MAX_ADDRESS) return fail(NOT_A_SKILL_ADDRESS)
  // Before `new URL` resolves them away: `/tree/main/../x` would otherwise quietly become a different address.
  if (DOT_SEGMENT.test(input.trim().replace(/^[^/]*\/\/[^/\\]*/, "").split(/[?#]/)[0])) return fail(NOT_A_SKILL_ADDRESS)
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    return fail("Paste the whole address, starting with https://github.com/.")
  }
  if (u.protocol !== "https:" || u.hostname !== "github.com") return fail("Only addresses on https://github.com/ can be read.")
  if (u.username || u.password || u.port) return fail(NOT_A_SKILL_ADDRESS)
  let parts: string[]
  try {
    parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent)
  } catch {
    return fail(NOT_A_SKILL_ADDRESS)
  }
  if (!parts.every(goodSegment)) return fail(NOT_A_SKILL_ADDRESS)
  const [owner, rawRepo, kind, ref, ...rest] = parts
  const repo = rawRepo?.replace(/\.git$/, "")
  if (!owner || !repo || !OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") return fail(NOT_A_SKILL_ADDRESS)
  let dir: string[]
  if (parts.length === 2) dir = []
  else if (kind === "tree" && ref) dir = rest
  else if (kind === "blob" && ref && rest.length > 0 && rest[rest.length - 1] === "SKILL.md") dir = rest.slice(0, -1)
  else return fail(NOT_A_SKILL_ADDRESS)
  if (ref !== undefined && (!REF.test(ref) || ref.includes(".."))) {
    return fail("That branch name can't be read this way, so paste the address of the commit instead.")
  }
  const name = dir.length ? dir[dir.length - 1] : repo
  if (!IMPORT_NAME.test(name)) return fail(BAD_NAME)
  const enc = (s: string[]) => s.map(encodeURIComponent).join("/")
  const address = `https://github.com/${owner}/${repo}${ref ? `/tree/${ref}${dir.length ? `/${enc(dir)}` : ""}` : ""}`
  return { ok: true, owner, repo, ref: ref ?? null, dir: dir.join("/"), name, address }
}

/** A refusal with a sentence for the person; anything else thrown is a network failure. */
class Refusal extends Error {}

/** The body, at most `max` bytes (checked against content-length first, then while reading). */
async function readCapped(res: Response, max: number): Promise<Buffer> {
  const declared = Number(res.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => {})
    throw new Refusal("")
  }
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel().catch(() => {})
      throw new Refusal("")
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** A sentence for any answer that isn't a plain 2xx. A redirect is refused without reading where it points. */
function statusProblem(res: Response): string | null {
  if (res.status === 0 || (res.status >= 300 && res.status < 400)) return MOVED
  if (res.ok) return null
  if (res.status === 404 || res.status === 451) return NOT_FOUND
  if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")) return RATE_LIMITED
  if (res.status === 403) return REFUSED
  return `GitHub answered with error ${res.status}, so nothing was read.`
}

const SCRIPT_EXT = new Set([
  "sh", "bash", "zsh", "fish", "ksh", "command", "py", "pyw", "js", "mjs", "cjs", "ts", "rb", "pl", "php", "lua", "ps1", "psm1",
  "bat", "cmd", "vbs", "applescript", "scpt", "exe", "dll", "dylib", "so", "jar", "bin", "app", "msi", "deb", "pkg",
])
const isScript = (rel: string, data: Buffer) => {
  const base = path.posix.basename(rel)
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1).toLowerCase() : ""
  return SCRIPT_EXT.has(ext) || base === "Makefile" || base === "justfile" || data.subarray(0, 2).toString("latin1") === "#!"
}

// Extensions Claude Code 2.1.335 won't show as text (a subset of its own binary list, matched the way it matches:
// the last ".", case-insensitive). Only these may hold bytes that aren't UTF-8.
const NOT_TEXT_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|pdf|ttf|otf|woff2?|zip|gz|so|dylib|bin)$/i
const NOT_UTF8 = "isn't UTF-8 text, so save it as UTF-8"

/** The text, or undefined when the bytes aren't valid UTF-8 (a leading BOM is dropped). */
const utf8 = (data: Buffer): string | undefined => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data)
  } catch {
    return undefined
  }
}

const blobSha = (data: Buffer) => createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex")

/** Claude Code's own frontmatter fence (2.1.335), so the block read here is the block it reads. */
const CLAUDE_FENCE = /^---\s*\n([\s\S]*?)---\s*\n?/
/** Real frontmatter is a few hundred bytes; `yaml`'s parse time grows faster than linearly in the number of keys. */
const MAX_FRONTMATTER = 8 * 1024
/** The keys every skill may set and that grant nothing; any other top-level key is named in the preview. */
const QUIET_KEYS = new Set(["name", "description", "license", "metadata", "version"])
/**
 * The top-level settings an AI would act on beyond QUIET_KEYS (allowed-tools, hooks), and the description. Claude
 * Code parses this block with Bun's YAML parser; it is read here with the `yaml` package, with merge keys on, so a
 * quoted key, a flow map, a `? key` or a key carried in by `<<:` is still named. A block that won't parse, or is
 * too long to parse safely, is refused: what an AI would make of it can't be shown.
 */
function frontmatter(text: string): { settings: string[]; description: string } {
  const fm = CLAUDE_FENCE.exec(text)
  if (!fm) return { settings: [], description: "" }
  const unreadable = cantAdd("SKILL.md", "has settings at the top that can't be read")
  if (fm[1].length > MAX_FRONTMATTER) throw new Refusal(unreadable)
  let data: unknown
  try {
    // Once without merging, so a second `<<` is a duplicate key and refused: parsers disagree on which one wins.
    parseYaml(fm[1])
    data = parseYaml(fm[1], { merge: true })
  } catch {
    throw new Refusal(unreadable)
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { settings: [], description: "" }
  const fields = data as Record<string, unknown>
  const d = fields.description
  return {
    settings: Object.keys(fields).filter((k) => !QUIET_KEYS.has(k)),
    description: typeof d === "string" ? oneLine(d, 300) : "",
  }
}

type Entry = { path: string; mode: string; type: string; sha: string; size?: number }
type Listed = { rel: string; repoPath: string; sha: string; size: number; executable: boolean }

/** Every check that can be made from the listing alone, before any file is fetched. Throws a Refusal. */
function checkListing(entries: Entry[], dir: string): Listed[] {
  const prefix = dir ? `${dir}/` : ""
  const inside = entries
    .filter((e) => e.path.startsWith(prefix) && e.path !== dir)
    .map((e) => ({ ...e, rel: e.path.slice(prefix.length) }))
    .filter((e) => !e.rel.split("/").some(isIgnoredEntry))
  if (inside.length === 0) throw new Refusal(NOT_FOUND)
  if (!inside.some((e) => e.rel === "SKILL.md" && e.type === "blob")) {
    const below = inside
      .filter((e) => foldName(path.posix.basename(e.rel)) === "skill.md" && e.rel.split("/").every(goodSegment))
      .map((e) => path.posix.dirname(e.rel))
      .filter((d) => d !== ".")
      .sort()
      .slice(0, 5)
    throw new Refusal(
      below.length
        ? `There's no skill at the top of that folder, so paste the address of one of these: ${below.join(", ")}.`
        : "There's no SKILL.md at that address, so it isn't a skill."
    )
  }
  const files: Listed[] = []
  const seen = new Set<string>()
  let folders = 0
  let bytes = 0
  for (const e of inside) {
    if (!e.rel.split("/").every(goodSegment)) throw new Refusal(BAD_PATH)
    const key = foldName(e.rel)
    if (seen.has(key)) throw new Refusal(cantAdd(e.rel, "has the same name as another file once capital and look-alike letters are ignored"))
    seen.add(key)
    if (e.type === "commit") throw new Refusal(cantAdd(e.rel, "links to another repository"))
    if (e.mode === "120000") throw new Refusal(cantAdd(e.rel, BLOCK.link))
    if (e.type === "tree" && e.mode === "040000") {
      if (++folders > MAX_FOLDERS) throw new Refusal(SKILL_TOO_BIG)
      continue
    }
    if (e.type !== "blob" || (e.mode !== "100644" && e.mode !== "100755")) throw new Refusal(cantAdd(e.rel, "isn't a plain file"))
    if (e.rel !== "SKILL.md" && foldName(path.posix.basename(e.rel)) === "skill.md") throw new Refusal(cantAdd(e.rel, "is a skill inside the skill"))
    if (!Number.isSafeInteger(e.size) || e.size! < 0 || !SHA.test(e.sha)) throw new Refusal(ODD)
    bytes += e.size!
    files.push({ rel: e.rel, repoPath: e.path, sha: e.sha, size: e.size!, executable: e.mode === "100755" })
    if (files.length > MAX_SKILL_FILES || bytes > MAX_SKILL_BYTES) throw new Refusal(SKILL_TOO_BIG)
  }
  return files
}

const json = (buf: Buffer): unknown => {
  try {
    return JSON.parse(buf.toString("utf8"))
  } catch {
    throw new Refusal(ODD)
  }
}

/**
 * Reads one skill folder from a public GitHub repository. Without `pinned` (Show files): the commit the ref names
 * (`commits/<ref>`, or `commits/HEAD` for the default branch when no ref was given), then the listing at that
 * commit. With `pinned` (Install), only the listing at exactly that commit. Then each file from raw.githubusercontent.com at the commit, verified against its listed
 * size and git blob SHA, so the bytes are provably the ones listed. Writes nothing; never throws.
 */
export async function readGithubSkill(
  source: GithubSource,
  pinned: string | null,
  deps: { fetch?: GithubFetch } = {}
): Promise<{ ok: true; commit: string; description: string; files: ImportFile[]; settings: string[]; tree: Tree } | Fail> {
  const doFetch: GithubFetch = deps.fetch ?? ((url, init) => fetch(url, init))
  const signal = AbortSignal.timeout(GITHUB_TIMEOUT_MS)
  const enc = encodeURIComponent
  const repoUrl = `${GITHUB_API}/repos/${enc(source.owner)}/${enc(source.repo)}`
  const get = async (url: string, accept: string, max: number, oversize: string): Promise<Buffer> => {
    const res = await doFetch(url, { method: "GET", headers: { Accept: accept }, redirect: "manual", signal })
    const problem = statusProblem(res)
    if (problem) {
      await res.body?.cancel().catch(() => {})
      throw new Refusal(problem)
    }
    try {
      return await readCapped(res, max)
    } catch (err) {
      if (err instanceof Refusal) throw new Refusal(oversize)
      throw err
    }
  }
  try {
    let commit = pinned
    if (commit === null) {
      // No ref: HEAD is the default branch, whatever it is called (`release/1` included).
      commit = (await get(`${repoUrl}/commits/${enc(source.ref ?? "HEAD")}`, "application/vnd.github.sha", META_MAX, ODD)).toString("utf8").trim()
    }
    // The commit becomes a path segment of every later URL: a bare 40-hex SHA or nothing.
    if (!SHA.test(commit)) throw new Refusal(ODD)
    const listing = json(await get(`${repoUrl}/git/trees/${commit}?recursive=1`, "application/vnd.github+json", LISTING_MAX, TOO_BIG)) as {
      tree?: unknown
      truncated?: unknown
    } | null
    if (listing?.truncated === true) throw new Refusal(TOO_BIG)
    if (!Array.isArray(listing?.tree) || !listing.tree.every((e) => e && typeof e.path === "string" && typeof e.mode === "string" && typeof e.type === "string" && typeof e.sha === "string")) {
      throw new Refusal(ODD)
    }
    const listed = checkListing(listing.tree as Entry[], source.dir)

    const files: ImportFile[] = []
    const tree: Tree = new Map()
    let settings: string[] = []
    let description = ""
    for (const f of listed) {
      const url = `${GITHUB_RAW}/${enc(source.owner)}/${enc(source.repo)}/${commit}/${f.repoPath.split("/").map(enc).join("/")}`
      const changed = cantAdd(f.rel, "isn't the file GitHub listed")
      const data = await get(url, "*/*", f.size, changed)
      if (data.length !== f.size || blobSha(data) !== f.sha) throw new Refusal(changed)
      // latin1 maps every byte to one char, so a key inside a binary file is still seen.
      if (looksLikeCredential(data.toString("latin1"))) throw new Refusal(cantAdd(f.rel, BLOCK.secret))
      // Text an AI would read as UTF-16 or UTF-32 hides NULs between its letters: refused, since it can't be checked.
      if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff)) {
        const wide = data[0] === 0xff && data[2] === 0 && data[3] === 0 ? "UTF-32" : "UTF-16"
        throw new Refusal(cantAdd(f.rel, `is ${wide} text, which Alacrán can't check, so save it as UTF-8`))
      }
      // Valid UTF-8 holding a NUL is text, and hidesText refuses the NUL: a NUL alone must not switch every check off.
      // Not-UTF-8 is not enough for "Not text" either: Claude Code's Read still shows any file outside its own binary
      // extensions as text, only the bad bytes becoming U+FFFD, so hidden characters beside one bad byte reach it.
      // So a non-UTF-8 file is "Not text" only with an extension Claude won't read as text; any other is refused.
      const text = utf8(data)
      const binary = text === undefined
      if (binary && !NOT_TEXT_EXT.test(f.rel)) throw new Refusal(cantAdd(f.rel, NOT_UTF8))
      if (text !== undefined && hidesText(text)) throw new Refusal(cantAdd(f.rel, "has hidden characters that can change what it says"))
      if (f.rel === "SKILL.md") {
        if (text === undefined) throw new Refusal(cantAdd(f.rel, NOT_UTF8))
        ;({ settings, description } = frontmatter(text))
      }
      files.push({ path: f.rel, bytes: f.size, executable: f.executable, script: isScript(f.rel, data), binary, ...(text !== undefined ? { text } : {}) })
      tree.set(f.rel, { data, mode: f.executable ? 0o755 : 0o644 })
    }
    return { ok: true, commit, description, files, settings, tree }
  } catch (err) {
    if (err instanceof Refusal) return fail(err.message)
    const e = err as { name?: unknown; message?: unknown; cause?: { code?: unknown } } | null
    // The person gets one sentence; the server log keeps why, so the next "couldn't reach" can be diagnosed.
    console.warn("github import:", e?.cause?.code ?? e?.name, e?.message)
    const name = e?.name
    return fail(name === "TimeoutError" || name === "AbortError" ? TOO_SLOW : UNREACHABLE)
  }
}
