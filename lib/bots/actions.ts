"use server"

import { revalidatePath } from "next/cache"
import type { AiExecutorId } from "@/lib/ai-executors"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listChats, type ChatSummary } from "@/lib/chat/conversation"
import { createBotFromImportedSkillImpl, createBotFromTemplateImpl } from "./from-template"
import { createBotImpl, deleteBotImpl, retryBotCommitImpl, setBotSkillImpl, updateBotImpl, type BotInput } from "./mutations"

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
