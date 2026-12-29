"use server"

import { revalidatePath } from "next/cache"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { refreshCompany } from "@/lib/chat-engine/sessions"
import { clearChatAsking, clearChatUnread, isChatRef, listChats, type ChatSummary } from "@/lib/chat/conversation"
import { runRoutineNow } from "@/lib/routines/run"
import {
  addLibrarySkillImpl,
  addPackSkillImpl,
  copySkillImpl,
  createSkillImpl,
  deleteRoutineImpl,
  installGithubSkillImpl,
  previewGithubSkillImpl,
  saveRoutineImpl,
  setAssistantToolImpl,
} from "./mutations"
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

export async function setAssistantTool(companyId: string, toolId: string, on: boolean) {
  const res = await run(companyId, () => setAssistantToolImpl(companyId, toolId, on))
  // A chat already open was given its tools when it started: its next message starts from the new list.
  if (res.ok) await refreshCompany(companyId).catch(() => {})
  return res
}

/** Add (no `id`) or edit (by `id`) a routine; every field is validated in the Impl. */
export async function saveRoutine(companyId: string, routine: { id?: string; name: string; prompt: string; time: string; days?: number[] }) {
  return run(companyId, () => saveRoutineImpl(companyId, routine))
}

export async function deleteRoutine(companyId: string, routineId: string) {
  return run(companyId, () => deleteRoutineImpl(companyId, routineId))
}

/** On this computer only: writes app data, never the company. */
export async function setRoutineOn(companyId: string, routineId: string, on: boolean) {
  return run(companyId, () => setRoutineOnImpl(companyId, routineId, on))
}

/** "New skill": a name and one sentence on when it gets used. */
export async function createSkill(companyId: string, name: string, description: string) {
  return run(companyId, () => createSkillImpl(companyId, name, description))
}

/** "Make my own copy" of one of the company's skills, under a new name. */
export async function copySkill(companyId: string, skillName: string, newName: string) {
  return run(companyId, () => copySkillImpl(companyId, skillName, newName))
}

/** One skill from one of Alacrán's packs. */
export async function addPackSkill(companyId: string, pack: string, skillName: string) {
  return run(companyId, () => addPackSkillImpl(companyId, pack, skillName))
}

/** One skill from Alacrán's library on this computer. */
export async function addLibrarySkill(companyId: string, skillName: string) {
  return run(companyId, () => addLibrarySkillImpl(companyId, skillName))
}

/** GitHub import, "Show files": reads one public skill folder and lists it. Writes nothing, so nothing is revalidated. */
export async function previewGithubSkill(companyId: string, address: string) {
  try {
    return await previewGithubSkillImpl(companyId, address)
  } catch (err) {
    return { ok: false as const, message: err instanceof Error ? err.message : String(err) }
  }
}

/** GitHub import, "Install": exactly the previewed address and commit, read again and verified. */
export async function installGithubSkill(companyId: string, address: string, commit: string) {
  return run(companyId, () => installGithubSkillImpl(companyId, address, commit))
}

/** "Run now": the runner's claim-first path. Never throws; refused while another routine runs. */
export async function runRoutine(companyId: string, routineId: string): Promise<{ ok: true; chatId: string } | { ok: false; message: string; chatId?: string }> {
  try {
    return await runRoutineNow(companyId, routineId)
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/** Called only by the mounted chat page, never by a render or prefetch. Validated; never throws. */
export async function markChatRead(companyId: string, chatId: string): Promise<{ ok: true; cleared: boolean } | { ok: false; message: string }> {
  try {
    const ref = { companyId, chatId }
    if (typeof companyId !== "string" || typeof chatId !== "string" || !isChatRef(ref)) return { ok: false, message: "That isn't a chat." }
    if (!(await getEffectiveAgents()).some((agent) => agent.id === companyId)) return { ok: false, message: "That company isn't on this computer." }
    // Seeing a question is enough; a card waiting for Approve stays marked until it is decided.
    const [unread, asked] = await Promise.all([clearChatUnread(ref), clearChatAsking(ref, {}, "question")])
    return { ok: true, cleared: unread || asked }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * The sidebar's "All chats" (archived ones left out, pinned ones first), or with `archived` its "Archived" list: newest first, at most
 * LIST_MAX_CHATS, on demand. Plain reads; never throws.
 */
export async function listAssistantChats(companyId: string, archived?: boolean): Promise<{ ok: true; chats: ChatSummary[] } | { ok: false; message: string }> {
  try {
    if (!(await getEffectiveAgents()).some((agent) => agent.id === companyId)) return { ok: false, message: "That company isn't on this computer." }
    return { ok: true, chats: await (archived === true ? listChats(companyId, {}, undefined, true) : listChats(companyId, {}, undefined, false, true)) }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}
