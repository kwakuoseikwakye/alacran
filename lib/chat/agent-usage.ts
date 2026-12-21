import { open, readdir, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { ADMITTED_CHAT_AGENTS, AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import { memoizedExecFile, type ExecResult } from "@/lib/exec-memo"
import { readAiLimits } from "./chat-ai-store"
import { limitWindow, type LimitType, type LimitWindow } from "./ai-limits"

/**
 * The usage a chat's agent reports, for the picker in the chat's header: the same 5h and weekly bars and "N% left"
 * for every chat agent (owner, 2026-12-18: "do same design for both codex and antigravity … as claude").
 *
 * - Claude Code: the `rate_limit_event`s its own answers printed (ai-limits.json).
 * - Codex: the `rate_limits` it writes into its own session log (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`,
 *   or under `$CODEX_HOME`) after every answer. A file read, never a subprocess.
 * - Antigravity: `agy usage --json`, its own account quota command, memoized five minutes like the other CLI probes.
 *
 * Never throws: no reading is an empty list.
 */
export type AgentUsageDeps = {
  codexHome?: string
  exec?: (command: string, args: string[]) => Promise<ExecResult>
  now?: () => Date
  readLimits?: (executorId: string) => Promise<LimitWindow[]>
}

/** Codex's windows are in minutes; a plan's 5-hour, weekly and (free plan) 30-day windows. Any other is dropped. */
const CODEX_WINDOW: Record<number, LimitType> = { 300: "five_hour", 10080: "seven_day", 43200: "thirty_day" }
/** How far back into a session log to look: its last token count is near the end. */
const TAIL_BYTES = 256 * 1024

const newestEntry = async (dir: string, filter: (name: string) => boolean) =>
  (await readdir(dir).catch(() => [] as string[])).filter(filter).sort().at(-1)

/** The newest session log: the year, month and day folders, then the file names, all sort by date. */
async function newestCodexLog(home: string): Promise<string | null> {
  let dir = path.join(home, "sessions")
  for (let depth = 0; depth < 3; depth++) {
    const next = await newestEntry(dir, (n) => /^\d+$/.test(n))
    if (!next) return null
    dir = path.join(dir, next)
  }
  const file = await newestEntry(dir, (n) => n.startsWith("rollout-") && n.endsWith(".jsonl"))
  return file ? path.join(dir, file) : null
}

async function tail(file: string): Promise<string> {
  const handle = await open(file, "r")
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, size - length)
    return buffer.toString("utf8")
  } finally {
    await handle.close()
  }
}

/** The windows in Codex's last `rate_limits`, read bottom up. Exported for its test. */
export function codexWindows(text: string, at: Date): LimitWindow[] {
  for (const line of text.split("\n").reverse()) {
    if (!line.includes('"rate_limits"')) continue
    let limits: Record<string, unknown> | null = null
    try {
      limits = (JSON.parse(line) as { payload?: { rate_limits?: Record<string, unknown> } }).payload?.rate_limits ?? null
    } catch {
      continue
    }
    if (!limits) continue
    return [limits.primary, limits.secondary].flatMap((raw) => {
      const r = raw as { used_percent?: unknown; window_minutes?: unknown; resets_at?: unknown } | null
      const type = typeof r?.window_minutes === "number" ? CODEX_WINDOW[r.window_minutes] : undefined
      if (!r || !type || typeof r.used_percent !== "number") return []
      const resets = typeof r.resets_at === "number" && r.resets_at > 0 && r.resets_at < 1e11 ? new Date(r.resets_at * 1000).toISOString() : undefined
      const w = limitWindow({ type, at: at.toISOString(), utilization: r.used_percent / 100, resetsAt: resets })
      return w ? [w] : []
    })
  }
  return []
}

async function codexUsage(deps: AgentUsageDeps): Promise<LimitWindow[]> {
  const home = deps.codexHome ?? process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex")
  const file = await newestCodexLog(home)
  if (!file) return []
  // As of when Codex wrote it, so the picker's "as of" line is honest.
  const at = (await stat(file)).mtime
  return codexWindows(await tail(file), at)
}

const AGY_WINDOW: Record<string, LimitType> = { "5h": "five_hour", weekly: "seven_day" }
type AgyGroup = { name?: unknown; description?: unknown; buckets?: unknown }

/**
 * The windows of the quota group the chat's model draws from. Antigravity shares one limit per group of models
 * ("Gemini Models", "Claude and GPT models"), each listing its models by name; the model's label picks the group, and
 * the first group answers when none names it. Exported for its test.
 */
export function agyWindows(stdout: string, modelLabel: string | undefined, at: Date): LimitWindow[] {
  let groups: AgyGroup[] = []
  try {
    const data = (JSON.parse(stdout) as { command?: { data?: { groups?: unknown } } }).command?.data?.groups
    if (Array.isArray(data)) groups = data as AgyGroup[]
  } catch {
    return []
  }
  const label = modelLabel?.toLowerCase().trim() ?? ""
  const lists = (g: AgyGroup) => {
    const models = typeof g.description === "string" ? (g.description.split(":")[1] ?? "") : ""
    return models.split(",").map((m) => m.toLowerCase().trim()).filter(Boolean)
  }
  const group = (label && groups.find((g) => lists(g).some((m) => label.startsWith(m) || m.startsWith(label)))) || groups[0]
  if (!group || !Array.isArray(group.buckets)) return []
  return group.buckets.flatMap((raw) => {
    const b = raw as { window?: unknown; remaining_fraction?: unknown; reset_time?: unknown }
    const type = typeof b.window === "string" ? AGY_WINDOW[b.window] : undefined
    if (!type || typeof b.remaining_fraction !== "number") return []
    const w = limitWindow({ type, at: at.toISOString(), utilization: 1 - b.remaining_fraction, resetsAt: b.reset_time })
    return w ? [w] : []
  })
}

async function agyUsage(modelLabel: string | undefined, deps: AgentUsageDeps): Promise<LimitWindow[]> {
  const exec = deps.exec ?? ((c: string, a: string[]) => memoizedExecFile(c, a))
  const { stdout } = await exec("agy", ["usage", "--json"])
  return agyWindows(stdout, modelLabel, (deps.now ?? (() => new Date()))())
}

export async function readAgentUsage(agentId: string, modelLabel: string | undefined, deps: AgentUsageDeps = {}): Promise<LimitWindow[]> {
  const source = Object.hasOwn(AI_EXECUTORS, agentId) ? AI_EXECUTORS[agentId as AiExecutorId].chatUsageSource : null
  try {
    if (source === "codex-session-log") return await codexUsage(deps)
    if (source === "agy-usage") return await agyUsage(modelLabel, deps)
    if (source === "claude-rate-limit-event") return await (deps.readLimits ?? readAiLimits)(agentId)
  } catch {}
  return []
}

/** One chat agent's reading, for the line under the message box. `live`: asked for just now (Antigravity's). */
export type AgentUsage = { agentId: string; label: string; windows: LimitWindow[]; live: boolean }

/**
 * Every chat agent's usage at once, for the line under the message box (one look at what is left on each, before
 * picking). Only agents that are ready on this computer are read, so a missing CLI is never probed; an agent with
 * no reading is left out. Never throws.
 */
export async function readAllAgentUsage(readiness: Record<string, string>, read: (agentId: string) => Promise<LimitWindow[]> = (id) => readAgentUsage(id, undefined)): Promise<AgentUsage[]> {
  const agents = [...ADMITTED_CHAT_AGENTS].map((id) => AI_EXECUTORS[id]).filter((e) => e.chatUsageSource && readiness[e.id] === "ready")
  const read_ = await Promise.all(agents.map(async (e) => ({ agentId: e.id, label: e.label, windows: await read(e.id).catch(() => []), live: e.chatUsageSource === "agy-usage" })))
  return read_.filter((a) => a.windows.length > 0)
}
