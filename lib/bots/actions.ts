"use server"

import { revalidatePath } from "next/cache"
import type { AiExecutorId } from "@/lib/ai-executors"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { clearChatUnread, isChatRef, listChats, type ChatSummary } from "@/lib/chat/conversation"
import { runRoutineNow } from "@/lib/routines/run"
import { getAiExecutorIdForAgent } from "@/lib/ai-executor-registry"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import { aiExecutorStatusesImpl } from "@/lib/connect/connect-status-impl"
import { listLibrary } from "@/lib/skills/library"
import { botAgentChoices, type AgentChoices } from "./agent-choice"
import { createBotFromImportedSkillImpl, createBotFromTemplateImpl } from "./from-template"
import { listBots } from "./bots"
import { listBotTemplates, type BotTemplate } from "./templates"
import { oneLine } from "./types"
import { createBotImpl, deleteBotImpl, deleteRoutineImpl, retryBotCommitImpl, saveRoutineImpl, setBotReadAloudImpl, setBotToolImpl, setBotSkillImpl, updateBotImpl, type BotInput } from "./mutations"
import { setRoutineOnImpl } from "./routines"

// Thin boundaries: the Impls resolve the registered company, refuse external folders and never throw;
// the try/catch is here anyway so a surprise can only ever reach the client as a sentence (v91).
async function run<T extends { ok: boolean }>(companyId: string, fn: () => Promise<T>): Promise<T | { ok: false; message: string }> {
  try {
    const res = await fn()
    if (res.ok) revalidatePath(`/c/${companyId}`, "layout")
    return res
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export async function createBot(companyId: string, input: Omit<BotInput, "soul"> & { soul?: string }) {
  // `from` is set only by a template create, never by a client.
  return run(companyId, () => createBotImpl(companyId, { name: input?.name, color: input?.color, agent: input?.agent, soul: input?.soul }))
}

export async function createBotFromTemplate(companyId: string, templateId: string, choices: { name: string; color: string; soul: string; agent: AiExecutorId | null; skills: string[] }) {
  return run(companyId, () => createBotFromTemplateImpl(companyId, templateId, choices))
}

export async function createBotFromImportedSkill(companyId: string, skillName: string, choices: { name: string; color: string; agent: AiExecutorId | null }) {
  return run(companyId, () => createBotFromImportedSkillImpl(companyId, skillName, choices))
}

export async function updateBot(companyId: string, slug: string, input: Partial<BotInput>) {
  return run(companyId, () => updateBotImpl(companyId, slug, input))
}

export async function deleteBot(companyId: string, slug: string) {
  return run(companyId, () => deleteBotImpl(companyId, slug))
}

export async function setBotSkill(companyId: string, slug: string, skillName: string, on: boolean) {
  return run(companyId, () => setBotSkillImpl(companyId, slug, skillName, on))
}

export async function setBotTool(companyId: string, slug: string, toolId: string, on: boolean) {
  return run(companyId, () => setBotToolImpl(companyId, slug, toolId, on))
}

/** `null` = follow Preferences. */
export async function setBotReadAloud(companyId: string, slug: string, value: boolean | null) {
  return run(companyId, () => setBotReadAloudImpl(companyId, slug, value))
}

/** Add (no `id`) or edit (by `id`) a routine; every field is validated in the Impl. */
export async function saveRoutine(companyId: string, botSlug: string, routine: { id?: string; name: string; prompt: string; time: string; days?: number[] }) {
  return run(companyId, () => saveRoutineImpl(companyId, botSlug, routine))
}

export async function deleteRoutine(companyId: string, botSlug: string, routineId: string) {
  return run(companyId, () => deleteRoutineImpl(companyId, botSlug, routineId))
}

/** On this computer only: writes app data, never the company. */
export async function setRoutineOn(companyId: string, botSlug: string, routineId: string, on: boolean) {
  return run(companyId, () => setRoutineOnImpl(companyId, botSlug, routineId, on))
}

/** "Run now": the runner's claim-first path. Never throws; refused while another routine runs. */
export async function runRoutine(companyId: string, botSlug: string, routineId: string): Promise<{ ok: true; chatId: string } | { ok: false; message: string; chatId?: string }> {
  try {
    return await runRoutineNow(companyId, botSlug, routineId)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/** Called only by the mounted chat page, never by a render or prefetch. Validated; never throws. */
export async function markChatRead(companyId: string, botSlug: string, chatId: string): Promise<{ ok: true; cleared: boolean } | { ok: false; message: string }> {
  try {
    const ref = { companyId, botSlug, chatId }
    if (typeof companyId !== "string" || typeof botSlug !== "string" || typeof chatId !== "string" || !isChatRef(ref)) return { ok: false, message: "That isn't a chat." }
    if (!(await getEffectiveAgents()).some((agent) => agent.id === companyId)) return { ok: false, message: "That company isn't on this computer." }
    return { ok: true, cleared: await clearChatUnread(ref) }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export async function retryBotCommit(companyId: string, slug: string) {
  return run(companyId, () => retryBotCommitImpl(companyId, slug))
}

/** The sidebar's "All chats": a bot's chats (newest first, at most 50), on demand. Plain reads; never throws. */
export async function listBotChats(companyId: string, botSlug: string): Promise<{ ok: true; chats: ChatSummary[] } | { ok: false; message: string }> {
  try {
    if (!(await getEffectiveAgents()).some((agent) => agent.id === companyId)) return { ok: false, message: "That company isn't on this computer." }
    return { ok: true, chats: await listChats(companyId, botSlug) }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export type BotGallery = { templates: BotTemplate[]; library: Array<{ name: string; description: string }>; agents: AgentChoices; botNames: string[] }

/**
 * What the New bot gallery offers, read when it opens rather than on every page render: the bundled ready bots,
 * the skills in Alacrán's library, and the agents a new bot can run on. Plain reads; never throws.
 */
export async function loadBotGallery(companyId: string): Promise<({ ok: true } & BotGallery) | { ok: false; message: string }> {
  try {
    const company = (await getEffectiveAgents()).find((agent) => agent.id === companyId)
    if (!company) return { ok: false, message: "That company isn't on this computer." }
    if (company.kind !== "command-set") return { ok: false, message: "Alacrán doesn't manage this folder, so bots can't be added to it." }
    const [templates, library, statuses, defaultId] = await Promise.all([
      listBotTemplates(),
      listLibrary(),
      aiExecutorStatusesImpl().catch(() => []),
      getAiExecutorIdForAgent(companyId),
    ])
    return {
      ok: true,
      templates,
      // Descriptions come from files on this computer: one plain line each.
      library: library.map((s) => ({ name: s.name, description: oneLine(s.description, 200) })),
      agents: botAgentChoices({ statuses: statuses.filter((s) => Object.hasOwn(AI_EXECUTORS, s.id)), agent: null, defaultId }),
      // So the review step can offer a name no bot here already has.
      botNames: (await listBots(company.rootPath)).map((b) => b.name),
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}
