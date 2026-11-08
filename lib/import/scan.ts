import { lstat as fsLstat, readFile as fsReadFile, readdir as fsReaddir } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { isSafeServerName, isSafeServerUrl } from "@/lib/mcp-servers-config"
import { looksLikeCredential } from "@/lib/os/preferences/outcomes"
import { commandToSkillMarkdown } from "@/lib/portable-skills"
import { parseFrontmatter } from "@/lib/skills/parse-frontmatter"
import { SAFE_NAME } from "@/lib/skills/sync-agent-skills"
import { defaultClaudeConfigPath } from "@/lib/trust-company-dir"

/**
 * Finds the skills and MCP tools already on this machine, for the first-run import screen.
 * Read-only: nothing here writes, follows a link, or keeps a secret. MCP env/header/token values are
 * reduced to one `needsKey` boolean at the point they are read; a skill that looks like it holds a
 * credential is reported blocked with its description dropped, so the value never reaches the result.
 */

export type SkillCandidate = { name: string; description: string; source: string; path: string; files: number; bytes: number; blocked?: string; alsoIn?: string[] }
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
const BLOCK = {
  big: "too big",
  link: "contains a link to somewhere else",
  secret: "looks like it contains a password or key",
  name: "unsafe name",
} as const
const NEEDS_KEY = "needs your key — you'll add it in Connected tools"

export async function scanThisMac(deps: ScanDeps = {}): Promise<ScanResult> {
  const home = deps.home ?? homedir()
  const env = deps.env ?? process.env
  const fs = {
    readFile: deps.readFile ?? ((p: string) => fsReadFile(p)),
    readdir: deps.readdir ?? ((p: string) => fsReaddir(p)),
    lstat: deps.lstat ?? ((p: string) => fsLstat(p)),
  }
  const lstat = (p: string) => fs.lstat(p).catch(() => null)
  const list = async (p: string) => (await fs.readdir(p).catch(() => [] as string[])).filter((n) => !n.startsWith(".")).sort()

  // ---- skills ----
  async function inspectFolder(dir: string, folderName: string, source: string): Promise<SkillCandidate | null> {
    const base = { name: folderName, description: "", source, path: dir, files: 0, bytes: 0 }
    const st = await lstat(dir)
    if (!st) return null
    if (st.isSymbolicLink()) return { ...base, blocked: BLOCK.link }
    if (!st.isDirectory()) return null
    const md = await lstat(path.join(dir, "SKILL.md"))
    if (!md) return null
    if (md.isSymbolicLink()) return { ...base, blocked: BLOCK.link }

    const files: string[] = []
    let bytes = 0
    let dirs = 0
    let blocked: string | undefined
    const walk = async (d: string): Promise<void> => {
      for (const n of await fs.readdir(d).catch(() => [] as string[])) {
        if (blocked) return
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
    if (blocked) return { ...base, files: files.length, bytes, blocked }

    let skillMd = ""
    for (const f of files) {
      const buf = await fs.readFile(f).catch(() => null)
      if (!buf || buf.includes(0)) continue // binary: not text, nothing to scan
      const text = buf.toString("utf-8")
      if (f === path.join(dir, "SKILL.md")) skillMd = text
      if (looksLikeCredential(text)) return { ...base, files: files.length, bytes, blocked: BLOCK.secret }
    }
    return describe({ ...base, files: files.length, bytes }, skillMd)
  }

  function describe(c: SkillCandidate, markdown: string): SkillCandidate {
    const fm = parseFrontmatter(markdown)
    const name = fm.name ? unquote(fm.name) : c.name
    const out = { ...c, name, description: fm.description ? unquote(fm.description) : "" }
    return SAFE_NAME.test(name) ? out : { ...out, blocked: BLOCK.name }
  }

  async function inspectPrompt(file: string, source: string): Promise<SkillCandidate | null> {
    const name = path.basename(file, ".md")
    const st = await lstat(file)
    if (!st) return null
    const base = { name, description: "", source, path: file, files: 1, bytes: st.size }
    if (st.isSymbolicLink()) return { ...base, blocked: BLOCK.link }
    if (!st.isFile()) return null
    if (st.size > MAX_SKILL_BYTES) return { ...base, blocked: BLOCK.big }
    const buf = await fs.readFile(file).catch(() => null)
    if (!buf) return null
    const raw = buf.toString("utf-8")
    if (looksLikeCredential(raw)) return { ...base, blocked: BLOCK.secret }
    return describe(base, commandToSkillMarkdown(name, raw))
  }

  const skillDirs = async (dir: string, source: string) =>
    Promise.all((await list(dir)).map((n) => inspectFolder(path.join(dir, n), n, source)))

  const found: (SkillCandidate | null)[] = []
  const claudeSkills = path.join(home, ".claude/skills")
  found.push(...(await skillDirs(claudeSkills, "Claude")))
  for (const bucket of await list(path.join(claudeSkills, "synced"))) {
    found.push(...(await skillDirs(path.join(claudeSkills, "synced", bucket), "Claude (synced)")))
  }
  found.push(...(await skillDirs(path.join(home, ".codex/skills"), "Codex")))
  const prompts = path.join(home, ".codex/prompts")
  for (const n of await list(prompts)) if (n.endsWith(".md")) found.push(await inspectPrompt(path.join(prompts, n), "Codex"))
  for (const [rel, label] of [
    [".agents/skills", "Shared agent skills"],
    [".kiro/skills", "Kiro"],
    [".kimi/skills", "Kimi"],
    [".kimi-code/skills", "Kimi Code"],
  ]) {
    found.push(...(await skillDirs(path.join(home, rel), label)))
  }

  const skills: SkillCandidate[] = []
  const byName = new Map<string, SkillCandidate>()
  for (const c of found) {
    if (!c) continue
    const first = byName.get(c.name.toLowerCase())
    if (!first) {
      byName.set(c.name.toLowerCase(), c)
      skills.push(c)
    } else if (first.source !== c.source && !first.alsoIn?.includes(c.source)) {
      first.alsoIn = [...(first.alsoIn ?? []), c.source]
    }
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
        const secretBits = !isEmpty(e.env) || !isEmpty(e.headers) || (Array.isArray(e.args) && looksLikeCredential(e.args.map(String).join(" ")))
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

function classify(name: string, source: string, url: string | undefined, hasCommand: boolean, secret: boolean): McpCandidate | null {
  if (url === undefined) {
    if (!hasCommand) return null
    return { name, source, kind: "stdio", needsKey: secret, importable: false, reason: "not supported yet" }
  }
  let shown = url
  let needsKey = secret
  if (looksLikeCredential(url)) {
    needsKey = true
    try {
      const u = new URL(url)
      u.search = ""
      u.hash = ""
      shown = u.toString()
    } catch {
      shown = "" // not even a URL, and it looks like a key: show nothing of it
    }
  }
  const base = { name, source, kind: "remote" as const, url: shown || undefined, needsKey }
  if (!isSafeServerUrl(shown)) return { ...base, importable: false, reason: "only secure (https) addresses are supported" }
  if (!isSafeServerName(name)) return { ...base, importable: false, reason: BLOCK.name }
  return needsKey ? { ...base, importable: true, reason: NEEDS_KEY } : { ...base, importable: true }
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
    const header = /^\[([^\[\]]+)\]$/.exec(line)
    if (header) {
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
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(line)
    if (!kv) continue
    const [, key, value] = kv
    if (key === "url") {
      const s = /^("(?:[^"\\]|\\.)*"|'[^']*')/.exec(value)?.[1]
      if (s) current.url = unquote(s)
    } else if (key === "command") current.command = true
    else if (SECRET_KEYS.has(key)) current.secret = true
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
