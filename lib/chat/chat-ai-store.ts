import { readFile } from "node:fs/promises"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { withFileLock } from "@/lib/os/records/write"
import { writeJsonAtomic } from "@/lib/assistant/routines"
import { limitWindow, type LimitWindow } from "./ai-limits"

/**
 * Two app-data files beside `send-later.json` in the chats root, each with at most one writer:
 *
 * - `chat-models.json` `{ [companyId]: alias }`: the model the old AI menu saved for a company's chat. Read only,
 *   as that company's chat default when it has no `chat-defaults.json` entry (lib/chat-engine/selection.ts); the
 *   picker that replaced the menu writes `chat-defaults.json` instead, so nothing writes this file any more.
 * - `ai-limits.json` `{ [executorId]: LimitWindow[] }`: the last usage reading each AI's CLI printed. Per AI,
 *   not per chat, so clearing or deleting a chat never loses it.
 *
 * Never imports ./conversation: the chat page's tests mock that module, and this one is read at render.
 */
export type ChatAiStoreDeps = {
  /** The chats root. */
  dataDir?: string
}

const CHAT_MODELS_FILE = "chat-models.json"
const AI_LIMITS_FILE = "ai-limits.json"
const fileIn = (name: string, deps: ChatAiStoreDeps) => path.join(deps.dataDir ?? dataPath("chats"), name)

async function readMap(file: string): Promise<Record<string, unknown>> {
  try {
    const v = JSON.parse(await readFile(file, "utf8"))
    return v && typeof v === "object" && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}

/** The company's chosen chat model, or null (Default). Never throws. */
export async function readChatModel(companyId: string, deps: ChatAiStoreDeps = {}): Promise<string | null> {
  const map = await readMap(fileIn(CHAT_MODELS_FILE, deps))
  const v = Object.hasOwn(map, companyId) ? map[companyId] : undefined
  return typeof v === "string" ? v : null
}

/** The last reading an AI's CLI printed, each window revalidated. Never throws. */
export async function readAiLimits(executorId: string, deps: ChatAiStoreDeps = {}): Promise<LimitWindow[]> {
  const map = await readMap(fileIn(AI_LIMITS_FILE, deps))
  const list = Object.hasOwn(map, executorId) ? map[executorId] : undefined
  return Array.isArray(list) ? list.map(limitWindow).filter((w): w is LimitWindow => w !== null) : []
}

/** The one writer of ai-limits.json: merges by window type, so a 5-hour report keeps the weekly ones it didn't mention. */
export async function recordAiLimits(executorId: string, windows: LimitWindow[], deps: ChatAiStoreDeps = {}): Promise<void> {
  if (windows.length === 0) return
  const file = fileIn(AI_LIMITS_FILE, deps)
  await withFileLock(file, async () => {
    const current = await readMap(file)
    const kept = (Array.isArray(current[executorId]) ? (current[executorId] as unknown[]) : []).map(limitWindow).filter((w): w is LimitWindow => w !== null)
    const merged = new Map(kept.map((w) => [w.type, w]))
    for (const w of windows) merged.set(w.type, w)
    current[executorId] = [...merged.values()]
    await writeJsonAtomic(file, current)
  })
}
