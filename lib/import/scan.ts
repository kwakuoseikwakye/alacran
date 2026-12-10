import { lstat as fsLstat, readFile as fsReadFile, readdir as fsReaddir } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { isSafeServerName, isSafeServerUrl } from "@/lib/mcp-servers-config"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import { commandToSkillMarkdown } from "@/lib/portable-skills"
import { parseFrontmatter } from "@/lib/skills/parse-frontmatter"
import { SAFE_NAME, hasControlChars, isIgnoredEntry } from "@/lib/skills/sync-agent-skills"
import { defaultClaudeConfigPath } from "@/lib/trust-company-dir"

/**
 * Finds the skills and MCP tools already on this machine, for the first-run import screen.
 * Read-only: nothing here writes, follows a link, or keeps a secret. MCP env/header/token values are
 * reduced to one `needsKey` boolean at the point they are read; a skill that looks like it holds a
 * credential is reported blocked with its description dropped, so the value never reaches the result.
 */

export type SkillCandidate = { name: string; description: string; source: string; path?: string; files: number; bytes: number; blocked?: string; alsoIn?: string[] }
export type McpCandidate = { name: string; source: string; kind: "remote" | "stdio"; url?: string; needsKey: boolean; importable: boolean; reason?: string }
export type ScanResult = { skills: SkillCandidate[]; mcp: McpCandidate[]; sources: { label: string; skills: number; tools: number }[] }

type Stat = { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean; size: number }
export type ScanDeps = {
  home?: string
  readFile?: (p: string) => Promise<Buffer>
  readdir?: (p: string) => Promise<string[]>
  lstat?: (p: string) => Promise<Stat>
  env?: Record<string, string | undefined>
}

export const MAX_SKILL_FILES = 200
export const MAX_SKILL_BYTES = 2 * 1024 * 1024
const MAX_DESCRIPTION = 300
export const BLOCK = {
  big: "too big",
  link: "contains a link to somewhere else",
  secret: "looks like it contains a password or key",
  name: "unsafe name",
  long: "name too long",
} as const
const HIDDEN = "(hidden)"
const UNUSUAL = "This address looks unusual, so Alacrán won't copy it. Add it by hand in Connected tools."
const NEEDS_KEY = "needs your key — you'll add it in Connected tools"

const EMPTY = (): ScanResult => ({ skills: [], mcp: [], sources: [] })

export async function scanThisMac(deps: ScanDeps = {}): Promise<ScanResult> {
  try {
    return await scan(deps)
  } catch {
    // A seam that throws (even synchronously) means "nothing found", never a crashed screen.
    return EMPTY()
  }
}

async function scan(deps: ScanDeps): Promise<ScanResult> {
  const home = deps.home ?? homedir()
  const env = deps.env ?? process.env
  const fs = {
    readFile: deps.readFile ?? ((p: string) => fsReadFile(p)),
    readdir: deps.readdir ?? ((p: string) => fsReaddir(p)),
    lstat: deps.lstat ?? ((p: string) => fsLstat(p)),
  }
  const lstat = (p: string) => fs.lstat(p).catch(() => null)
  const list = async (p: string) => (await fs.readdir(p).catch(() => [] as string[])).filter((n) => !n.startsWith(".")).sort()
  const read = (p: string) => fs.readFile(p).catch(() => null)
  // latin1 maps every byte to one char, so a key inside a binary or NUL-padded file is still seen.
  const hasSecret = (buf: Buffer | null) => !!buf && looksLikeCredential(buf.toString("latin1"))

  // ---- skills ----
  // Source roots (e.g. ~/.agents/skills) are read through readdir, so a symlinked ROOT is followed one
  // level — a common setup. Nothing below a root is ever followed: every entry is lstat'ed and a link
  // is skipped (bucket) or reported blocked (skill folder, SKILL.md, anything inside a skill).
  async function inspectFolder(dir: string, folderName: string, source: string): Promise<SkillCandidate | null> {
    const base = { name: folderName, description: "", source, path: dir, files: 0, bytes: 0 }
    const st = await lstat(dir)
    if (!st) return null
    if (st.isSymbolicLink()) return { ...base, blocked: BLOCK.link }
    if (!st.isDirectory()) return null
    const mdPath = path.join(dir, "SKILL.md")
    const md = await lstat(mdPath)
    if (!md) return null
    if (md.isSymbolicLink()) return { ...base, blocked: BLOCK.link }

    const files: string[] = []
    let bytes = 0
    let dirs = 0
    let blocked: string | undefined
    const walk = async (d: string): Promise<void> => {
      for (const n of await fs.readdir(d).catch(() => [] as string[])) {
        if (blocked) return
        if (isIgnoredEntry(n)) continue
        const p = path.join(d, n)
        const s = await lstat(p)
        if (!s) continue
        if (s.isSymbolicLink()) blocked = BLOCK.link
        else if (s.isDirectory()) {
          if (++dirs > MAX_SKILL_FILES) blocked = BLOCK.big
          else await walk(p)
        } else if (s.isFile()) {
          files.push(p)
          bytes += s.size
          if (files.length > MAX_SKILL_FILES || bytes > MAX_SKILL_BYTES) blocked = BLOCK.big
        }
      }
    }
    await walk(dir)

    // SKILL.md is read even for a blocked skill, so duplicates key on the same name either way.
    const mdBuf = md.isFile() && md.size <= MAX_SKILL_BYTES ? await read(mdPath) : null
    let secret = hasSecret(mdBuf)
    if (!blocked && !secret) {
      for (const f of files) {
        if (f !== mdPath && hasSecret(await read(f))) {
          secret = true
          break
        }
      }
    }
    return describe({ ...base, files: files.length, bytes }, mdBuf?.toString("utf-8") ?? "", blocked ?? (secret ? BLOCK.secret : undefined), secret)
  }

  /** `hide`: the markdown itself looked like it held a key, so nothing free-text from it is returned. */
  function describe(c: SkillCandidate, markdown: string, blocked: string | undefined, hide: boolean): SkillCandidate {
    const fm = parseFrontmatter(markdown)
    const fmName = fm.name ? unquote(fm.name) : ""
    const name = fmName && !looksLikeCredential(fmName) ? fmName : c.name
    const description = hide || !fm.description ? "" : unquote(fm.description).slice(0, MAX_DESCRIPTION)
    const why = blocked ?? (name.length > 100 ? BLOCK.long : SAFE_NAME.test(name) && !hasControlChars(name) ? undefined : BLOCK.name)
    return { ...c, name, description, ...(why ? { blocked: why } : {}) }
  }

  async function inspectPrompt(file: string, source: string): Promise<SkillCandidate | null> {
    const name = path.basename(file, ".md")
    const st = await lstat(file)
    if (!st) return null
    const base = { name, description: "", source, path: file, files: 1, bytes: st.size }
    if (st.isSymbolicLink()) return { ...base, blocked: BLOCK.link }
    if (!st.isFile()) return null
    if (st.size > MAX_SKILL_BYTES) return { ...base, blocked: BLOCK.big }
    const buf = await read(file)
    if (!buf) return null
    const secret = hasSecret(buf)
    return describe(base, commandToSkillMarkdown(name, buf.toString("utf-8")), secret ? BLOCK.secret : undefined, secret)
  }

  const skillDirs = async (dir: string, source: string) =>
    Promise.all((await list(dir)).map((n) => inspectFolder(path.join(dir, n), n, source)))
  const isRealDir = async (p: string) => {
    const s = await lstat(p)
    return !!s && s.isDirectory() && !s.isSymbolicLink()
  }

  const found: (SkillCandidate | null)[] = []
  const claudeSkills = path.join(home, ".claude/skills")
  found.push(...(await skillDirs(claudeSkills, "Claude")))
  const synced = path.join(claudeSkills, "synced")
  if (await isRealDir(synced)) {
    for (const bucket of await list(synced)) {
      const b = path.join(synced, bucket)
      if (await isRealDir(b)) found.push(...(await skillDirs(b, "Claude (synced)")))
    }
  }
  found.push(...(await skillDirs(path.join(home, ".codex/skills"), "Codex")))
  const prompts = path.join(home, ".codex/prompts")
  for (const n of await list(prompts)) if (n.endsWith(".md")) found.push(await inspectPrompt(path.join(prompts, n), "Codex"))
  for (const [rel, label] of [
    [".agents/skills", "Shared agent skills"],
    [".kiro/skills", "Kiro"],
    [".kimi/skills", "Kimi"],
    [".kimi-code/skills", "Kimi Code"],
    // Measured on agy 1.5.26's own strings: global skills live in ~/.gemini/config/skills/<name>/.
    [".gemini/config/skills", "Antigravity"],
  ]) {
    found.push(...(await skillDirs(path.join(home, rel), label)))
  }

  // First source wins, except that a blocked copy never shadows a clean one found later.
  const skills: SkillCandidate[] = []
  const byName = new Map<string, number>()
  const also = (c: SkillCandidate, source: string) => {
    if (c.source !== source && !c.alsoIn?.includes(source)) c.alsoIn = [...(c.alsoIn ?? []), source]
  }
  for (const raw of found) {
    if (!raw) continue
    const c = scrub(raw)
    if (c.name === HIDDEN) {
      skills.push(c) // nothing to match a hidden name on; never merged
      continue
    }
    const key = c.name.toLowerCase()
    const at = byName.get(key)
    if (at === undefined) {
      byName.set(key, skills.length)
      skills.push(c)
      continue
    }
    const first = skills[at]
    if (first.blocked && !c.blocked) {
      for (const s of [first.source, ...(first.alsoIn ?? [])]) also(c, s)
      skills[at] = c
    } else also(first, c.source)
  }

  // ---- MCP tools ----
  const mcp: McpCandidate[] = []
  const seen = new Set<string>()
  const add = (m: McpCandidate) => {
    const key = `${m.source}\0${m.name}\0${m.url ?? ""}`
    if (!seen.has(key)) {
      seen.add(key)
      mcp.push(m)
    }
  }

  const readText = async (p: string) => {
    const st = await lstat(p)
    if (!st?.isFile()) return "" // also refuses a symlinked config: read-only scans follow nothing
    return (await fs.readFile(p).catch(() => null))?.toString("utf-8") ?? ""
  }

  const jsonSources: [string, string][] = [
    [defaultClaudeConfigPath(env, home), "Claude Code"],
    [path.join(home, "Library/Application Support/Claude/claude_desktop_config.json"), "Claude Desktop"],
    [path.join(home, ".cursor/mcp.json"), "Cursor"],
    [path.join(home, ".gemini/settings.json"), "Gemini"],
    // Measured: `agy mcp add` (1.5.26) writes here, remote servers as `serverUrl`.
    [path.join(home, ".gemini/config/mcp_config.json"), "Antigravity"],
  ]
  for (const [file, source] of jsonSources) {
    let doc: unknown
    try {
      doc = JSON.parse(await readText(file))
    } catch {
      continue
    }
    const tables: unknown[] = [obj(doc)?.mcpServers]
    const projects = obj(obj(doc)?.projects)
    if (projects) for (const p of Object.values(projects)) tables.push(obj(p)?.mcpServers)
    for (const table of tables) {
      const servers = obj(table)
      if (!servers) continue
      for (const [name, raw] of Object.entries(servers)) {
        const e = obj(raw)
        if (!e) continue
        const url = [e.url, e.httpUrl, e.serverUrl].find((u): u is string => typeof u === "string")
        // Presence only: no value of these keys is read past this line.
        const secretBits =
          ["env", "headers", "http_headers", "bearer_token_env_var", "oauth", "authProviderType"].some((k) => !isEmpty(e[k])) ||
          (Array.isArray(e.args) && looksLikeCredential(e.args.map(String).join(" ")))
        const m = classify(name, source, url, typeof e.command === "string", secretBits)
        if (m) add(m)
      }
    }
  }

  for (const s of readCodexServers(await readText(path.join(home, ".codex/config.toml")))) {
    const m = classify(s.name, "Codex", s.url, s.command, s.secret)
    if (m) add(m)
  }

  // ---- sources ----
  const sources: ScanResult["sources"] = []
  const row = (label: string) => {
    let r = sources.find((s) => s.label === label)
    if (!r) sources.push((r = { label, skills: 0, tools: 0 }))
    return r
  }
  for (const s of skills) row(s.source).skills++
  for (const m of mcp) row(m.source).tools++

  return { skills, mcp, sources }
}

function classify(rawName: string, source: string, url: string | undefined, hasCommand: boolean, secret: boolean): McpCandidate | null {
  if (url === undefined && !hasCommand) return null
  const kind = url === undefined ? ("stdio" as const) : ("remote" as const)
  if (looksLikeCredential(rawName)) return { name: HIDDEN, source, kind, needsKey: true, importable: false, reason: "The name itself contains a key" }
  const name = rawName
  if (url === undefined) return { name, source, kind, needsKey: secret, importable: false, reason: "not supported yet" }

  // Allow-list, not a pattern hunt: only a plain address is ever copied. Printable ASCII only, a host of
  // letters/digits/dots/dashes (optional port), and no double encoding in the path. Anything else may be
  // hiding a key in a form no credential pattern will match, so it is refused with no `url` returned.
  const parts = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/i.exec(url)
  const plain =
    /^[\x21-\x7e]+$/.test(url) &&
    !!parts &&
    /^[A-Za-z0-9.-]+(:[0-9]+)?$/.test(parts[2].replace(/^.*@/, "")) &&
    !/%25/i.test(parts[3])
  if (!plain) return { name, source, kind, needsKey: true, importable: false, reason: UNUSUAL }

  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { name, source, kind, needsKey: secret || looksLikeCredential(url), importable: false, reason: "not a web address" }
  }
  // The shown address never carries userinfo, a query or a fragment: any of them may be a key.
  const needsKey = secret || !!(u.username || u.password || u.search || u.hash)
  u.username = ""
  u.password = ""
  u.search = ""
  u.hash = ""
  // `new URL` lowercases the host, so the ORIGINAL authority is checked too; the path is checked raw
  // and leniently decoded, so one broken escape cannot shield an encoded key behind it.
  const host = parts[2].replace(/^.*@/, "")
  const keyInAddress = [host, u.host, u.host.toUpperCase(), u.pathname, lenientDecode(u.pathname)].some(looksLikeCredential)
  if (keyInAddress) {
    return { name, source, kind, needsKey: true, importable: false, reason: "The address itself contains a key" }
  }
  const base = { name, source, kind, url: u.toString(), needsKey }
  if (u.protocol !== "https:" || !isSafeServerUrl(base.url)) return { ...base, importable: false, reason: "only secure (https) addresses are supported" }
  if (!isSafeServerName(name)) return { ...base, importable: false, reason: BLOCK.name }
  return needsKey ? { ...base, importable: true, reason: NEEDS_KEY } : { ...base, importable: true }
}

/** Decodes every valid `%XX` and leaves the rest alone; decodeURIComponent gives up on the first bad one. */
function lenientDecode(s: string): string {
  return s.replace(/%[0-9a-f]{2}/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)))
}

/** A skill whose name or path still looks like a key after the frontmatter fallback shows neither. */
function scrub(c: SkillCandidate): SkillCandidate {
  if (!looksLikeCredential(c.name) && !looksLikeCredential(c.path ?? "")) return c
  const { path: _omitted, ...rest } = c
  void _omitted
  return { ...rest, name: HIDDEN, description: "", blocked: BLOCK.name }
}

/**
 * The few keys of Codex's `[mcp_servers.<name>]` tables this screen needs: `url`, whether there is a
 * `command`, and whether any secret-bearing key or sub-table exists. Values of those keys are never
 * parsed. ponytail: line-based, not a TOML parser — inline `mcp_servers = { … }` tables are missed;
 * add a real parser if Codex users report a server that isn't found.
 */
function readCodexServers(text: string): { name: string; url?: string; command: boolean; secret: boolean }[] {
  const servers = new Map<string, { name: string; url?: string; command: boolean; secret: boolean }>()
  let current: { name: string; url?: string; command: boolean; secret: boolean } | null = null
  const SECRET_KEYS = new Set(["env", "bearer_token_env_var", "http_headers", "env_http_headers", "headers"])
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    // Every line opening with "[" ends the current table, whatever it turns out to be.
    if (line.startsWith("[")) {
      current = null
      const header = line.startsWith("[[") ? null : /^\[([^\[\]]+)\]\s*(?:#.*)?$/.exec(line)
      if (!header) continue
      const parts = header[1].match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^.\s]+/g)?.map(unquote) ?? []
      if (parts[0] !== "mcp_servers" || !parts[1]) {
        current = null
        continue
      }
      current = servers.get(parts[1]) ?? { name: parts[1], command: false, secret: false }
      servers.set(parts[1], current)
      if (parts[2] && SECRET_KEYS.has(parts[2])) current.secret = true
      // Inside a sub-table only its presence counts; keys there must not read as the server's own.
      if (parts[2]) current = null
      continue
    }
    if (!current) continue
    const eq = line.indexOf("=")
    if (eq < 1) continue
    // Dotted (`env.API_KEY = …`) and quoted (`"http_headers" = …`) keys count by their first part.
    const keyParts = line.slice(0, eq).trim().match(/"(?:[^"\\]|\\.)*"|'[^']*'|[^.\s]+/g)?.map(unquote) ?? []
    const key = keyParts.length === 1 ? keyParts[0] : ""
    const value = line.slice(eq + 1).trim()
    if (SECRET_KEYS.has(keyParts[0] ?? "")) current.secret = true
    else if (key === "url") {
      const s = /^("(?:[^"\\]|\\.)*"|'[^']*')/.exec(value)?.[1]
      if (s) current.url = unquote(s)
    } else if (key === "command") current.command = true
    else if (key === "args" && looksLikeCredential(value)) current.secret = true
  }
  return [...servers.values()].filter((s) => s.url !== undefined || s.command)
}

function unquote(s: string): string {
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s) as string
    } catch {
      return s.slice(1, -1)
    }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1)
  return s
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function isEmpty(v: unknown): boolean {
  const o = obj(v)
  return v === undefined || v === null || (o !== null && Object.keys(o).length === 0)
}
