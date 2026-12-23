import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { ADMITTED_CHAT_AGENTS, AI_EXECUTORS } from "@/lib/ai-executors"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { withFileLock } from "@/lib/os/records/write"
import { chatFile, chatsRoot, isChatRef, type ChatRef } from "@/lib/chat/conversation"
import { readChatModel } from "@/lib/chat/chat-ai-store"
import type { AgentCatalog } from "./catalog"
import { splitEffort } from "./efforts"
import { readClaudeDefaultLevel as defaultReadClaudeLevel } from "./claude-default-mode"
import { defaultLevelFor, type Level, type Selection } from "./types"

/**
 * Which agent, model, effort and approval level a chat runs on. The chat's own
 * choice sits beside its transcript (`<chat>.meta.json`); the company's chat
 * default in `chat-defaults.json` in the chats root, beside `chat-models.json`
 * (the AI menu's old per-company model, still read as a default). Neither ever
 * touches `ai-executors.json`: the company's AI for jobs and routines is not
 * the chat's to change.
 */
export type AgentChoice = AgentCatalog & { levels: Level[] }

/**
 * The levels each agent offers. A level is offered only once it is here. Auto (stored as `auto-edits`) runs Claude
 * Code in its own auto mode, like the owner's Terminal (owner, 2026-12-12): its classifier decides commands, and
 * every change its file tools make still meets `decide()`'s realpath check. Full access never
 * asks about a command or a file, still asks about a connected app, and is the default (owner, 2026-12-23). Approve
 * for me still waits on its live check.
 */
// Codex has Auto only: in its read-only mode (the one that asks) it declined every edit, even after the person
// approved, instead of asking (measured 2026-12-14). Its read-only mode still serves unattended and read-only turns.
export const VERIFIED_LEVELS: Record<string, Level[]> = {
  "claude-code": ["ask", "auto-edits", "full-access"],
  codex: ["auto-edits", "full-access"],
  "google-antigravity": ["ask", "auto-edits", "full-access"],
}
export const DEFAULT_EFFORT = "high"

const DEFAULTS_FILE = "chat-defaults.json"
/** The chat's own choice. Not the marks file (`<chat>.marks.json`, chat/meta.ts): each rewrites its whole file. */
export const chatSelectionFile = (ref: ChatRef, dataDir?: string) => chatFile(ref, { dataDir }).replace(/\.jsonl$/, ".meta.json")
const defaultsFile = (dataDir?: string) => path.join(chatsRoot({ dataDir }), DEFAULTS_FILE)

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"))
  } catch {
    return null
  }
}

/** A stored selection's fields, each kept only when it is the right type. */
function partial(o: unknown): Partial<Selection> | null {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null
  const r = o as Record<string, unknown>
  const out: Partial<Selection> = {}
  if (typeof r.agentId === "string") out.agentId = r.agentId
  if (typeof r.model === "string") out.model = r.model
  if (typeof r.effort === "string") out.effort = r.effort
  // ponytail: until 1.2, Ask was the only level, so every stored "ask" was written with no choice made. Only an Ask
  // saved since then (askChosen) counts as one; the rest take the default. Drop this once no pre-1.2 file is left.
  // The same for Auto, the default until Full access replaced it: every model pick stored it with no choice made, so
  // only an Auto saved since (autoChosen) keeps a chat there.
  const chosen = r.level === "ask" ? r.askChosen === true : r.level === "auto-edits" ? r.autoChosen === true : true
  if (typeof r.level === "string" && chosen) out.level = r.level as Level
  return out
}

/** The saved choice made to fit what is installed now: a removed model or an unverified level never reaches argv. */
export function resolveSelection(saved: Partial<Selection> | null, catalogs: AgentChoice[]): Selection | null {
  if (catalogs.length === 0) return null
  const agent = catalogs.find((c) => c.agentId === saved?.agentId) ?? catalogs[0]
  // A Codex or Antigravity choice saved before their levels were grouped (`gpt-6-luna[low]`) keeps its model and level.
  const old = saved?.model && !agent.models.some((m) => m.id === saved.model) ? splitEffort(saved.model) : null
  const wanted = old ? { ...saved, model: old.model, effort: saved?.effort ?? old.effort } : saved
  const model = agent.models.find((m) => m.id === wanted?.model) ?? agent.models.find((m) => m.suggested) ?? agent.models[0]
  const efforts = model?.efforts ?? []
  const effort = wanted?.effort && efforts.includes(wanted.effort) ? wanted.effort : efforts.includes(DEFAULT_EFFORT) ? DEFAULT_EFFORT : efforts[0]
  const level = saved?.level && agent.levels.includes(saved.level) ? saved.level : defaultLevelFor(agent.levels)
  return { agentId: agent.agentId, model: model?.id ?? "", ...(effort ? { effort } : {}), level }
}

/** The chat's choice, else the company's chat default, else the first agent's suggested model. Null only with nothing installed. Never throws. */
export async function readSelection(
  ref: ChatRef,
  catalogs: AgentChoice[],
  deps: { dataDir?: string; rootPath?: string; readClaudeDefaultLevel?: typeof defaultReadClaudeLevel } = {}
): Promise<{ selection: Selection; source: "chat" | "company" | "fallback" } | null> {
  if (catalogs.length === 0 || !isChatRef(ref)) return null
  const meta = partial(((await readJson(chatSelectionFile(ref, deps.dataDir))) as { selection?: unknown } | null)?.selection)
  if (meta) return { selection: resolveSelection(meta, catalogs)!, source: "chat" }
  const company = await readCompanyDefault(ref.companyId, catalogs, deps)
  if (company) return { selection: company, source: "company" }
  return { selection: (await fallbackSelection(catalogs, deps))!, source: "fallback" }
}

/** With nothing chosen: the first agent's suggested model, on the level Claude Code's own default mode implies (Claude Code only). */
export async function fallbackSelection(
  catalogs: AgentChoice[],
  deps: { rootPath?: string; readClaudeDefaultLevel?: typeof defaultReadClaudeLevel } = {}
): Promise<Selection | null> {
  const fallback = resolveSelection(null, catalogs)
  if (fallback && deps.rootPath && fallback.agentId === "claude-code") {
    const level = await (deps.readClaudeDefaultLevel ?? defaultReadClaudeLevel)(deps.rootPath)
    if (level) return resolveSelection({ level }, catalogs)
  }
  return fallback
}

/** The company's chat default (or the AI menu's old per-company model), fitted to what is installed; null when there is none. Never throws. */
export async function readCompanyDefault(companyId: string, catalogs: AgentChoice[], deps: { dataDir?: string } = {}): Promise<Selection | null> {
  if (catalogs.length === 0) return null
  const defaults = (await readJson(defaultsFile(deps.dataDir))) as Record<string, unknown> | null
  const company = defaults && typeof defaults === "object" && Object.hasOwn(defaults, companyId) ? partial(defaults[companyId]) : null
  if (company) return resolveSelection(company, catalogs)
  const legacy = await readChatModel(companyId, { dataDir: deps.dataDir })
  return legacy ? resolveSelection({ agentId: "claude-code", model: legacy }, catalogs) : null
}

/**
 * The level a company's chat runs at when a chat has chosen nothing: the company's chat default, else the fallback.
 * The same two calls `readSelection` makes, so the two can't drift. Reviews belong to the company, not to one chat,
 * so this is what decides whether a finished run's diff saves itself (lib/schedules/auto-commit-reviews.ts) and
 * whether it is counted as waiting. Never throws.
 */
export async function companyLevel(
  companyId: string,
  rootPath: string,
  deps: { dataDir?: string; readClaudeDefaultLevel?: typeof defaultReadClaudeLevel } = {}
): Promise<Level> {
  try {
    const catalogs: AgentChoice[] = (["claude-code", "codex", "google-antigravity"] as const).map((agentId) => ({ agentId, label: AI_EXECUTORS[agentId].label, version: null, models: [], levels: VERIFIED_LEVELS[agentId] }))
    const company = await readCompanyDefault(companyId, catalogs, deps)
    return (company ?? (await fallbackSelection(catalogs, { rootPath, readClaudeDefaultLevel: deps.readClaudeDefaultLevel })))?.level ?? "ask"
  } catch {
    return "ask"
  }
}

/** Names that become argv tokens: never a flag, never a path. */
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,127}$/

export type SelectionScope = "chat" | "chat+company" | "default"

/**
 * Saves a chat's choice, and with `chat+company` the company's chat default too. `default` drops the chat's own
 * choice, so it follows the company's default from then on (`selection` is not read). Never throws.
 */
export async function saveSelectionImpl(
  ref: ChatRef,
  selection: Selection | null,
  scope: SelectionScope,
  deps: { dataDir?: string; agents?: () => Promise<Pick<Agent, "id">[]> } = {}
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (!ref || typeof ref !== "object" || !isChatRef(ref)) return { ok: false, message: "That chat couldn't be found, so nothing changed." }
    if (scope !== "chat" && scope !== "chat+company" && scope !== "default") return { ok: false, message: "That couldn't be read, so nothing changed." }
    if (scope === "default") {
      if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === ref.companyId)) return { ok: false, message: "I can't find that company." }
      await rm(chatSelectionFile(ref, deps.dataDir), { force: true })
      return { ok: true }
    }
    const s = selection as Partial<Record<keyof Selection, unknown>> | null
    if (
      !s ||
      typeof s.agentId !== "string" ||
      !(ADMITTED_CHAT_AGENTS as ReadonlySet<string>).has(s.agentId) ||
      typeof s.model !== "string" ||
      (s.model !== "" && !TOKEN.test(s.model)) ||
      (s.effort !== undefined && (typeof s.effort !== "string" || !TOKEN.test(s.effort)))
    ) {
      return { ok: false, message: "That AI or model isn't available, so nothing changed." }
    }
    if (typeof s.level !== "string" || !(VERIFIED_LEVELS[s.agentId] ?? []).includes(s.level as Level)) return { ok: false, message: "That approval level isn't available for this AI yet." }
    if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === ref.companyId)) return { ok: false, message: "I can't find that company." }
    const clean: Selection = { agentId: s.agentId, model: s.model, ...(s.effort ? { effort: s.effort as string } : {}), level: s.level as Level }
    const stored = clean.level === "ask" ? { ...clean, askChosen: true } : clean.level === "auto-edits" ? { ...clean, autoChosen: true } : clean
    await writeJsonAtomic(chatSelectionFile(ref, deps.dataDir), { v: 1, selection: stored })
    if (scope === "chat+company") {
      const file = defaultsFile(deps.dataDir)
      await withFileLock(file, async () => {
        const current = await readJson(file)
        const map = current && typeof current === "object" && !Array.isArray(current) ? (current as Record<string, unknown>) : {}
        map[ref.companyId] = stored
        await writeJsonAtomic(file, map)
      })
    }
    return { ok: true }
  } catch {
    return { ok: false, message: "Couldn't save that choice, so nothing changed. Try again." }
  }
}
