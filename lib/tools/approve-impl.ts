import { mkdir } from "node:fs/promises"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import type { AiExecutor } from "@/lib/ai-executors"
import { dataPath } from "@/lib/data-dir"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { readAssistantSettings, type AssistantSettings } from "@/lib/assistant/settings"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { NO_TOOLS, writeRunMcpConfig } from "./run-config"
import { listConnectedTools, type ConnectedTool } from "./connected"
import { type ActionStoreDeps, type ToolAction, listToolActions, transitionToolAction } from "./actions-store"
import { executeComposioForApproval } from "@/lib/composio/catalog"
import { type ActionSpawnFn, defaultActionSpawn, runMcpAction, toolActionArgs } from "./execute-mcp"
import { writeActionGuard } from "./action-guard"
import { installDraftedSkillImpl, realAssistantDeps, type AssistantWriteDeps } from "@/lib/assistant/mutations"
import { SKILL_DRAFT_TOOL } from "@/lib/chat/skill-draft"

export type ComposioExecute = (toolkitSlug: string, name: string, args: Record<string, unknown>) => Promise<{ ok: true; result: string } | { ok: false; message: string }>

export type ApproveDeps = {
  store?: ActionStoreDeps
  agents?: () => Promise<Agent[]>
  /** The assistant's grants (definitions/integrations/assistant.yaml). */
  readSettings?: (rootPath: string) => Promise<AssistantSettings>
  listTools?: (rootPath: string) => Promise<ConnectedTool[]>
  resolveExecutor?: (agentId: string) => Promise<AiExecutor>
  spawn?: ActionSpawnFn
  runTmpDir?: string
  scratchDir?: string
  timeoutMs?: number
  newNonce?: () => string
  /** Default: the user's own Composio, with the account chosen for that app. */
  executeComposio?: ComposioExecute
  /** Where a skill drafted in chat is written on Approve. Default: the real company, found by `agents` when given. */
  write?: AssistantWriteDeps
}

export type ApproveResult = { ok: boolean; message: string }

const NOT_FOUND: ApproveResult = { ok: false, message: "I can't find that action any more." }
const BUSY: ApproveResult = { ok: false, message: "That's busy right now. Try again in a moment." }
export const GONE = "That tool isn't connected for the assistant any more, so nothing was done. It's still here if you reconnect it, or you can discard it."

async function find(companyId: string, id: string, deps: ApproveDeps): Promise<ToolAction | null> {
  return (await listToolActions(companyId, deps.store)).find((a) => a.id === id) ?? null
}

const SETTLED: Record<string, string> = {
  running: "Already running. Give it a moment.",
  done: "Already done. It won't be run again.",
  failed: "That one already ran or tried to, so it won't run again on its own. Check in that app before asking for it again.",
  discarded: "That was discarded.",
}

/**
 * Approve runs ONE call with the exact stored arguments. `running` is written under the lock before anything is
 * executed, so a second click (or a second window) finds it taken. A refusal before that point leaves it pending.
 */
export async function approveToolActionImpl(companyId: string, id: string, deps: ApproveDeps = {}): Promise<ApproveResult> {
  const action = await find(companyId, id, deps)
  if (!action) return NOT_FOUND
  if (action.status !== "pending") return { ok: false, message: SETTLED[action.status] }
  // A skill drafted in chat is the app's own action: no tool grant and no connection is involved.
  if (action.toolId === SKILL_DRAFT_TOOL) return approveSkillDraft(companyId, action, deps)

  const agent = (await (deps.agents ?? getEffectiveAgents)()).find((a) => a.id === companyId)
  if (!agent) return { ok: false, message: "I can't find that company." }
  // Every action is the assistant's, including one stored with a `botSlug` before there was one assistant:
  // it runs only while the assistant is granted the tool AND the tool is connected right now.
  const settings = await (deps.readSettings ?? readAssistantSettings)(agent.rootPath).catch(() => null)
  const tool = settings?.tools.includes(action.toolId) ? (await (deps.listTools ?? ((r) => listConnectedTools(r)))(agent.rootPath).catch(() => [])).find((t) => t.id === action.toolId) : undefined
  if (!tool) return { ok: false, message: GONE }

  let executor: AiExecutor | null = null
  if (tool.kind === "mcp") {
    executor = await (deps.resolveExecutor ?? resolveAiExecutorForAgent)(agent.id).catch(() => null)
    if (!executor || !(executor.enforcesToolScope && executor.supportsMcpToolAllowlist) || !tool.url) {
      return { ok: false, message: "Run this from Terminal: this company's AI can't run it from here. The exact data is on the card." }
    }
  }

  const taken = await transitionToolAction(companyId, id, ["pending"], { status: "running", startedAt: (deps.store?.now ?? (() => new Date()))().toISOString() }, deps.store)
  if (!taken) return BUSY
  if (!taken.changed) return taken.found ? { ok: false, message: SETTLED[taken.found.status] } : NOT_FOUND

  let outcome: { ok: true; result: string } | { ok: false; message: string }
  try {
    if (tool.kind === "composio") {
      outcome = await (deps.executeComposio ?? ((t, n, a) => executeComposioForApproval(t, n, a)))(tool.name, action.name, action.arguments).catch(() => ({ ok: false as const, message: "Couldn't reach Composio." }))
    } else {
      const runTmp = deps.runTmpDir ?? dataPath("run-tmp")
      const expected = { tool: `mcp__${tool.name}__${action.name}`, arguments: action.arguments }
      const config = await writeRunMcpConfig({ ...NO_TOOLS, servers: [{ name: tool.name, url: tool.url! }] }, runTmp)
      let guard: Awaited<ReturnType<typeof writeActionGuard>> | null = null
      try {
        // Prevention: a PreToolUse hook allows exactly the approved call, once. Detection: runMcpAction checks the stream.
        guard = await writeActionGuard(runTmp, expected.tool, expected.arguments)
        const cwd = path.join(deps.scratchDir ?? dataPath("chat-scratch"), companyId, "actions")
        await mkdir(cwd, { recursive: true, mode: 0o700 })
        const args = toolActionArgs(tool.name, action.name, JSON.stringify(action.arguments, null, 2), config.path, guard.settingsPath, deps.newNonce?.())
        outcome = await runMcpAction(executor!.binaryName, args, cwd, expected, deps.spawn ?? defaultActionSpawn, deps.timeoutMs)
      } finally {
        await config.cleanup()
        await guard?.cleanup()
      }
    }
  } catch {
    outcome = { ok: false, message: "Something went wrong before it could finish." }
  }
  const text = outcome.ok ? outcome.result : outcome.message
  await settle(companyId, id, { status: outcome.ok ? "done" : "failed", result: text }, deps)
  return outcome.ok ? { ok: true, message: text ? `Done. ${text}` : "Done." } : { ok: false, message: `Didn't finish. ${text}` }
}

/**
 * The final done/failed record. The work has already happened, so a store busy past its own ~3 seconds of waiting
 * must not leave the action "running", which reads as "Didn't finish. Check the app yourself" ten minutes later:
 * one more try. Never throws.
 * ponytail: two tries, not a queue; a store busy for ~6 seconds still leaves the stale-running message.
 */
async function settle(companyId: string, id: string, patch: { status: "done" | "failed"; result: string }, deps: ApproveDeps): Promise<void> {
  for (let i = 0; i < 2; i++) if (await transitionToolAction(companyId, id, ["running"], patch, deps.store).catch(() => null)) return
}

/** The claim runs under the company lock after every check, so a refusal before it leaves the draft pending. */
async function approveSkillDraft(companyId: string, action: ToolAction, deps: ApproveDeps): Promise<ApproveResult> {
  const now = deps.store?.now ?? (() => new Date())
  const claim = async (): Promise<string | null> => {
    const taken = await transitionToolAction(companyId, action.id, ["pending"], { status: "running", startedAt: now().toISOString() }, deps.store)
    if (!taken) return BUSY.message
    if (!taken.changed) return taken.found ? SETTLED[taken.found.status] : NOT_FOUND.message
    return null
  }
  const write = deps.write ?? { ...realAssistantDeps, ...(deps.agents ? { agents: deps.agents } : {}) }
  const result = await installDraftedSkillImpl(companyId, action.name, action.arguments, claim, write)
  if (!result.ok && !result.claimed) return { ok: false, message: result.message }
  const message = result.ok ? `Added the skill ${action.name}.${result.message ? ` ${result.message}` : ""}` : result.message
  await settle(companyId, action.id, { status: result.ok ? "done" : "failed", result: message }, deps)
  return { ok: result.ok, message }
}

export async function discardToolActionImpl(companyId: string, id: string, deps: ApproveDeps = {}): Promise<ApproveResult> {
  const moved = await transitionToolAction(companyId, id, ["pending"], { status: "discarded" }, deps.store)
  if (!moved) return BUSY
  if (!moved.found) return NOT_FOUND
  return moved.changed ? { ok: true, message: "Discarded. Nothing was done." } : { ok: false, message: SETTLED[moved.found.status] }
}
