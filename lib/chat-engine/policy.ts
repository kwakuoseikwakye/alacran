import { lstat, realpath as fsRealpath } from "node:fs/promises"
import path from "node:path"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"
import { SCRIPT_COMMAND } from "@/lib/scripting/command"
import { MEMORY_DIR, type Level, type Step, type StepKind } from "./types"

/**
 * The one answer to every permission request an agent sends: go ahead, ask the
 * person on a card, or refuse. At Ask the agent runs in its mode that asks, so
 * every request comes here. At Auto Claude Code runs in its own auto mode, like
 * the person's Terminal: its classifier decides commands (except ones naming agent
 * config), and every change its file tools make still comes here (claude-driver's
 * settings), so the floors below hold for those.
 *
 * The rules run in order and the first match wins (spec §6.5). Containment is
 * decided on real paths, never on the strings the agent sent.
 */
// The instruction files an agent loads by itself are here too: a write to one plants standing instructions for every
// later session in this folder, including terminal ones with no allowlist.
export const PROTECTED_CONFIG = [".git/", ".claude/", ".gemini/", ".kiro/", ".agents/", ".mcp.json", "AGENTS.md", "AGENTS.override.md", "CLAUDE.md", "CLAUDE.local.md", "GEMINI.md"]
export { MEMORY_DIR } from "./types"

export type PolicyInput = {
  kind: StepKind
  paths: string[]
  level: Level
  unattended: boolean
  tainted: boolean
  /** The real path of the company root. */
  root: string
  /** chatKeyPaths() prefixes: never readable, never writable. */
  keyPaths: string[]
  /** This company's chats (assistantChatsDir): readable, so one chat can look at what was said in another. */
  chatsDir?: string
  /** Claude Code's own memory folder for this company (claudeMemoryDir). */
  memoryDir?: string
  /** A command's full text, when the request is one. */
  command?: string
  /** The step uses an app connected in Alacrán for this company (its Apps page), not a tool the person set up themselves. */
  app?: boolean
  /** A team run's role for this turn: the planner and checker change nothing; the builder changes the company at any level. */
  team?: "plan" | "build" | "check"
}
export type Verdict = "allow" | "card" | "deny"

export const DENY_MESSAGE = {
  floor: "Alacrán doesn't allow this in a chat.",
  unattended: "Nobody is here to approve this. Don't retry; say what you would have done.",
  person: "The person said no. Don't try another way to do the same thing.",
}

type Realpath = (p: string) => Promise<string | null>
const defaultRealpath: Realpath = (p) => fsRealpath(p).catch(() => null)
type Exists = (p: string) => Promise<boolean>
// lstat, not stat: a link that points nowhere still exists as an entry.
const defaultExists: Exists = (p) => lstat(p).then(() => true, () => false)

/** A `.env` file, or one of its variants: the company's own secrets (the Notion token among them). */
const isEnvFile = (p: string) => path.basename(p).startsWith(".env")

/** The company's own key files, by path relative to the company: anything under `secrets/`, and any `.env*`. */
export const isCompanyKeyFile = (rel: string): boolean => rel.split(/[\\/]/)[0] === "secrets" || isEnvFile(rel)

/** The real path, or for a path that doesn't exist yet the real path of its nearest existing parent plus the rest. */
async function realOrParent(abs: string, realpath: Realpath, exists: Exists): Promise<string | null> {
  let dir = abs
  const rest: string[] = []
  for (;;) {
    const real = await realpath(dir)
    if (real !== null) return path.join(real, ...rest)
    // There, but with no real path: a dangling or looping link. Where a write through it lands can't be known.
    if (await exists(dir)) return null
    const parent = path.dirname(dir)
    if (parent === dir) return null
    rest.unshift(path.basename(dir))
    dir = parent
  }
}

const within = (p: string, dir: string) => {
  const d = dir.endsWith(path.sep) ? dir.slice(0, -1) : dir
  return p === d || p.startsWith(d + path.sep)
}
const startsWithPrefix = (p: string, prefix: string) => (prefix.endsWith("/") ? within(p, prefix) : p.startsWith(prefix))

/** The relative path's segments touch a protected config folder or name a protected file. */
function isProtected(rel: string): boolean {
  const segments = rel.split(path.sep)
  return PROTECTED_CONFIG.some((entry) => (entry.endsWith("/") ? segments.includes(entry.slice(0, -1)) : segments[segments.length - 1] === entry))
}

const CHANGES: StepKind[] = ["edit", "create", "delete", "move"]

/**
 * A command whose text names something the file tools are fenced from: agent config (PROTECTED_CONFIG), `secrets`,
 * `.env`, an outside-text folder, the shared file or a key file. The same text match as claude-driver's
 * `bashProtectedAsks`/`bashFloorDenies`, with their ceiling: `cd .cl* && …` gets past it, a harmless `cat AGENTS.md`
 * is caught, which is the safe direction.
 */
function namesFloor(command: string, keyPaths: string[]): boolean {
  const names = ["secrets", ".env", ...OUTSIDE_TEXT_DIRS.map((d) => d.replace(/\/$/, "")), ...keyPaths.map((p) => path.basename(p))]
  return names.some((n) => n !== "" && command.includes(n))
}

/** The instruction files an agent loads by itself: reading one is harmless, only a write plants anything. */
const INSTRUCTION_FILES = PROTECTED_CONFIG.filter((e) => e.endsWith(".md"))
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
/** The name as a whole path name, so `alacran.git`, `.gitignore` and `.github` don't count as `.git` (owner, 2026-12-14). */
const namesEntry = (command: string, name: string) => new RegExp(`(^|[^\\w])${escapeRe(name)}($|[^\\w])`).test(command)

const READERS = new Set(["cat", "head", "tail", "wc", "ls", "grep", "egrep", "diff", "cd", "pwd", "echo", "stat", "file"])
const GIT_READ = /^git(\s+-C\s+\S+|\s+--no-pager)*\s+(diff|log|show|status|blame|ls-files)(\s|$)/
// Unquoted only: quoted text is blanked before this test, so `sed -n 'w AGENTS.md'` can't pass as a print. A quoted
// line range alone (`sed -n '1,90p'`) is unquoted first, since nothing else can hide in it.
const SED_PRINT = /^sed\s+-n\s+[\d,$]+p(\s|$)/
const NESTED = /`|\$\(|<\(|>\(|--output|--ext-diff/
const HARMLESS_REDIRECT = /\d?>&\d|&?\d?>\s*\/dev\/null/g

/**
 * The command's pieces (split at `&&`, `||`, `;`, `|`, `&` and newlines), each as written and with its quoted text blanked.
 * The blanking keeps every length, so a piece's two forms line up and a `;` inside quotes never splits anything.
 */
function pieces(command: string): { raw: string; bare: string }[] {
  const bare = command
    .replace(/(['"])([\d,$]+p)\1/g, " $2 ")
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (m) => "Q".repeat(m.length))
  const out: { raw: string; bare: string }[] = []
  let at = 0
  // A lone `&` (a background job) splits too; `2>&1` and `&>` don't.
  for (const m of bare.matchAll(/&&|\|\||[;|\n]|(?<![>&])&(?![>&])/g)) {
    out.push({ raw: command.slice(at, m.index), bare: bare.slice(at, m.index) })
    at = m.index + m[0].length
  }
  out.push({ raw: command.slice(at), bare: bare.slice(at) })
  return out
}

/** One piece starts with a known reader and redirects into nothing. */
function readPiece(bare: string): boolean {
  const s = bare.replace(HARMLESS_REDIRECT, "").trim()
  if (s === "") return true
  if (/[<>]/.test(s)) return false
  return READERS.has(path.basename(s.split(/\s+/)[0])) || GIT_READ.test(s) || SED_PRINT.test(s)
}

/**
 * Every part of the command only reads: each piece starts with a known reader, nothing is redirected into a file and
 * nothing runs a nested command. Anything it doesn't recognise counts as a write, the safe direction.
 *
 * ponytail: an allow-list of readers by text; only `sed -n <lines>p` passes for sed. Widen the list when a real read
 * keeps coming to a card.
 */
export function readsOnly(command: string): boolean {
  return !NESTED.test(command) && pieces(command).every((p) => readPiece(p.bare))
}

/** Config whose every file can hold a token (`.git/config`, an MCP server's headers): any mention is a card. */
// The script command too: the chat it opens may run at Full access, so at Auto opening one is asked first.
const STRICT_CONFIG = [".git", ".mcp.json", SCRIPT_COMMAND]
/** Config folders that mostly hold skills, notes and memory as plain text: a read of one of those runs. */
const FOLDER_CONFIG = PROTECTED_CONFIG.filter((e) => e.endsWith("/") && e !== ".git/").map((e) => e.slice(0, -1))
/** What a read inside a config folder may name: written text, never settings, transcripts (`.jsonl`) or credentials. */
const TEXT_FILE = /\.(md|markdown|txt)$/i

/**
 * At Auto, whether a command still comes to a card: it names a key file, `.env` or outside text, or `.git` or
 * `.mcp.json` (these can hold a token), or it changes an instruction file, or it does anything in a config folder
 * (`.claude`, `.agents`, `.gemini`, `.kiro`) but list it or read a text file in it. Owner, 2026-12-18: "the chat keeps
 * asking permission for bash commands even though it's on auto mode" — every such card in the real chats was
 * `cat .agents/skills/…/SKILL.md` or `cat ~/.claude/projects/…/memory/*.md`.
 *
 * ponytail: still a text match, judged piece by piece. A piece that names a config folder must itself only read, so
 * `cat ~/.claude/x.md; git fetch` runs, while `cd .claude && …` (whose later pieces act in there unnamed) is a card.
 */
function commandNeedsCard(command: string, keyPaths: string[]): boolean {
  if (namesFloor(command, keyPaths)) return true
  if (STRICT_CONFIG.some((e) => namesEntry(command, e))) return true
  const nested = NESTED.test(command)
  return pieces(command).some(({ raw, bare }) => {
    const inFolder = FOLDER_CONFIG.some((e) => namesEntry(raw, e))
    if (!inFolder && !INSTRUCTION_FILES.some((e) => namesEntry(raw, e))) return false
    if (nested || !readPiece(bare)) return true
    if (!inFolder || path.basename(bare.trim().split(/\s+/)[0]) === "ls") return false
    const tokens = raw.trim().split(/\s+/).map((t) => t.replace(/^['"]+|['"]+$/g, ""))
    return tokens.some((t) => FOLDER_CONFIG.some((e) => namesEntry(t, e)) && !TEXT_FILE.test(t))
  })
}

export async function decide(input: PolicyInput, deps: { realpath?: Realpath; exists?: Exists } = {}): Promise<Verdict> {
  const realpath = deps.realpath ?? defaultRealpath
  const exists = deps.exists ?? defaultExists
  const root = input.root
  // Each path both as written (resolved against the company) and as it really is.
  const resolved = await Promise.all(
    input.paths.map(async (p) => {
      const abs = path.resolve(root, p)
      return { abs, real: await realOrParent(abs, realpath, exists) }
    })
  )
  const forms = (r: (typeof resolved)[number]) => (r.real ? [r.abs, r.real] : [r.abs])
  const any = (test: (p: string) => boolean) => resolved.some((r) => forms(r).some(test))
  const read = input.kind === "read" || input.kind === "search"

  // 1. Nobody is here.
  if (input.unattended) return "deny"
  // 2. Key files: never. A `.env` anywhere counts. At Full access only Alacrán's own saved keys do.
  const full = input.level === "full-access"
  if (any((p) => (!full && isCompanyKeyFile(path.relative(root, p))) || input.keyPaths.some((k) => startsWithPrefix(p, k)))) return "deny"
  // 2a. Full access (owner, 2026-12-29: "whatever the terminal has access to execute, the chat should have the same
  // permissions"): nothing is asked about. Commands, files and web pages since 2026-12-23, and now the person's own tools
  // (an MCP server such as Playwright): Claude Code names one "tool", Codex and Antigravity report one as "other",
  // which is also every step the app can't name. What was read still taints the session (sessions.ts).
  if (full && !input.app && input.team !== "plan" && input.team !== "check") return "allow"
  // Two keep the rules below, so they are a card. An app connected in Alacrán: its screens say what it sends waits for
  // an OK, and telling the agent to draft it is an instruction, not a lock. And a tool used by a team's planner or
  // checker, who still change no file: it might.
  if (full && input.kind !== "tool" && input.kind !== "other") return CHANGES.includes(input.kind) ? "deny" : "allow"
  // 3. Text people outside the company wrote: never read by a file tool (it reaches the chat fenced, by the app).
  // What linked companies share (SHARED_FILE) is readable, so a long chat can re-read it as the Terminal does.
  if (read && any((p) => OUTSIDE_TEXT_DIRS.some((d) => within(p, path.join(root, d))))) return "deny"
  // 3a. The company's other chats: readable (sessions.ts taints the session when one is read).
  if (read && input.chatsDir && resolved.length > 0) {
    const chats = await realOrParent(path.resolve(input.chatsDir), realpath, exists)
    if (chats && resolved.every((r) => r.real !== null && within(r.real, chats))) return "allow"
  }
  // 3b. Subagents, skills and planning change nothing themselves; what they then do is asked about on its own.
  if (input.kind === "agent" || input.kind === "skill" || input.kind === "plan") return "allow"
  if ((input.team === "plan" || input.team === "check") && CHANGES.includes(input.kind)) return "deny"
  // 3c. Claude Code's memory folder: readable; writable until outside text has arrived.
  if (input.memoryDir && ["read", "search", "edit", "create"].includes(input.kind) && resolved.length > 0) {
    const mem = await realOrParent(path.resolve(input.memoryDir), realpath, exists)
    if (mem && !within(mem, root) && resolved.every((r) => r.real !== null && within(r.real, mem))) return read || !input.tainted ? "allow" : "card"
  }
  const auto = input.level === "auto-edits"
  // 4. A command can reach anything. At Ask: a card. At Auto it runs, like the person's Terminal (owner, 2026-12-13:
  // "it doesn't need to be asking me for bash approvals"), unless its text names a config folder, a key file, `.env` or
  // outside text, or it changes an instruction file: a write there plants instructions or reads what a file tool never
  // may, so it stays a card. Reading `AGENTS.md` (`git diff AGENTS.md`) runs (owner, 2026-12-14: "it's always asking").
  if (input.kind === "command") return auto && input.command !== undefined && !commandNeedsCard(input.command, input.keyPaths) ? "allow" : "card"
  // 5. Anything outside the company (or that can't be resolved), and a change that names no path to check.
  if (resolved.some((r) => r.real === null || !within(r.real, root))) return "card"
  if (CHANGES.includes(input.kind) && resolved.length === 0) return "card"
  // 6. Reading inside the company.
  if (read) return "allow"
  // 7. The files that configure tools: always a card. The company memory: a card, except at Auto before outside
  // text has arrived (owner, 2026-12-12).
  if (resolved.some((r) => isProtected(path.relative(root, r.real!)))) return "card"
  if ((!auto || input.tainted) && resolved.some((r) => within(r.real!, path.join(root, MEMORY_DIR)))) return "card"
  if (input.team === "build" && CHANGES.includes(input.kind)) return "allow"
  // 8. After outside text every change asks, except at Auto, which works like the Terminal.
  if (input.tainted && !auto) return "card"
  // 9-11. The level.
  if (auto) return CHANGES.includes(input.kind) ? "allow" : "card"
  return "card"
}

/** A step whose result brought outside text into the session: a command's output, a connected tool's result, or a search that reached an outside-text folder. */
export const taints = (step: Step): boolean =>
  step.outside === true || ((step.kind === "command" || step.kind === "tool" || step.kind === "fetch") && (step.status === "done" || step.status === "failed"))
