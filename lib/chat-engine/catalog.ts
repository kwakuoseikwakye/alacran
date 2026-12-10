import { spawn as nodeSpawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import type { EngineChild, EngineSpawnFn } from "./types"

/**
 * What the picker lists for Claude Code: its models, each model's efforts, and
 * its version, read from the reply to an `initialize` control message. Nothing
 * else is ever written to the process, so no user message is sent and no model
 * is called (measured on 2.1.341). The probe runs in an empty temporary folder.
 */
export type ModelOption = { id: string; label: string; efforts: string[]; suggested: boolean; supportsAuto: boolean }
export type AgentCatalog = { agentId: string; label: string; version: string | null; models: ModelOption[] }

export const CATALOG_TTL_MS = 60 * 60_000
const PROBE_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--restricted", "--strict-mcp-config", "--no-session-persistence", "--tools", ""]
const REQUEST_ID = "catalog"

type Raw = { value?: unknown; displayName?: unknown; supportedEffortLevels?: unknown; supportsAutoMode?: unknown; overflow?: unknown }

/** The `initialize` reply (the whole control_response line, or the object inside it) as picker rows. Never throws. */
export function catalogFromInitialize(response: unknown): { version: string | null; models: ModelOption[] } {
  const dig = (o: unknown): Record<string, unknown> | null => {
    if (!o || typeof o !== "object") return null
    const r = o as Record<string, unknown>
    if (Array.isArray(r.models)) return r
    return dig(r.response)
  }
  const inner = dig(response)
  const models = Array.isArray(inner?.models) ? (inner.models as Raw[]) : []
  return {
    version: typeof inner?.claude_code_version === "string" ? inner.claude_code_version : null,
    models: models
      .filter((m) => m && typeof m.value === "string" && m.value !== "default")
      .map((m) => ({
        id: m.value as string,
        label: typeof m.displayName === "string" && m.displayName ? m.displayName : (m.value as string),
        efforts: Array.isArray(m.supportedEffortLevels) ? m.supportedEffortLevels.filter((e): e is string => typeof e === "string") : [],
        suggested: m.overflow !== true,
        supportsAuto: m.supportsAutoMode === true,
      })),
  }
}

// One cache per server process (each route is its own bundle, so it lives on globalThis), and one probe at a time.
type Cache = { at: number; value: AgentCatalog } | null
const KEY = Symbol.for("alacran.chatEngineCatalog")
type Slot = { cache: Cache; inFlight: Promise<AgentCatalog | null> | null }
const slot = (): Slot => {
  const g = globalThis as typeof globalThis & { [KEY]?: Slot }
  return (g[KEY] ??= { cache: null, inFlight: null })
}
export const _resetCatalogCache = () => {
  slot().cache = null
  slot().inFlight = null
}

const defaultSpawn: EngineSpawnFn = (command, args, options) => nodeSpawn(command, args, options) as unknown as EngineChild

function probe(spawn: EngineSpawnFn, cwd: string, timeoutMs: number): Promise<unknown | null> {
  return new Promise((settle) => {
    let child: EngineChild
    try {
      child = spawn("claude", PROBE_ARGS, { cwd, stdio: ["pipe", "pipe", "pipe"] })
    } catch {
      settle(null)
      return
    }
    let done = false
    let buffer = ""
    const finish = (value: unknown | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        child.kill("SIGTERM")
      } catch {
        // Already gone.
      }
      settle(value)
    }
    const timer = setTimeout(() => finish(null), timeoutMs)
    child.on("error", () => finish(null))
    child.on("close", () => finish(null))
    child.stdin?.on?.("error", () => {})
    const decoder = new TextDecoder()
    child.stdout?.on("data", (chunk) => {
      buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        try {
          const o = JSON.parse(line) as { type?: string; response?: { request_id?: unknown; subtype?: unknown } }
          if (o.type === "control_response" && o.response?.request_id === REQUEST_ID) finish(o.response.subtype === "success" ? o : null)
        } catch {
          // Not JSON: ignored.
        }
      }
    })
    try {
      // The only line ever written: no user message, so no model call.
      child.stdin?.write(`${JSON.stringify({ type: "control_request", request_id: REQUEST_ID, request: { subtype: "initialize" } })}\n`)
    } catch {
      finish(null)
    }
  })
}

/** Claude Code's catalog, cached for an hour on success; a failure (not installed, timeout) is never cached (v70). */
export async function claudeCatalog(deps: { spawn?: EngineSpawnFn; nowMs?: () => number; timeoutMs?: number } = {}): Promise<AgentCatalog | null> {
  const nowMs = deps.nowMs ?? Date.now
  const s = slot()
  if (s.cache && nowMs() - s.cache.at < CATALOG_TTL_MS) return s.cache.value
  if (s.inFlight) return s.inFlight
  s.inFlight = (async () => {
    let dir: string | null = null
    try {
      dir = await mkdtemp(path.join(os.tmpdir(), "alacran-catalog-"))
      const reply = await probe(deps.spawn ?? defaultSpawn, dir, deps.timeoutMs ?? 15_000)
      if (!reply) return null
      const { version, models } = catalogFromInitialize(reply)
      if (models.length === 0) return null
      const value: AgentCatalog = { agentId: "claude-code", label: AI_EXECUTORS["claude-code"].label, version, models }
      s.cache = { at: nowMs(), value }
      return value
    } catch {
      return null
    } finally {
      if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {})
      s.inFlight = null
    }
  })()
  return s.inFlight
}
