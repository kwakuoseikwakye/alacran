import { writeFile } from "node:fs/promises"
import type { Agent } from "@/lib/adapters/types"
import { readCompanySkills } from "@/lib/assistant/skills"
import { refreshSession } from "@/lib/chat-engine/sessions"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { hidesText } from "@/lib/hidden-text"
import { getCompanyDepartmentsDetailed } from "@/lib/os/departments/registry"
import { chatFile, COMPANY_ID, ensureChatDir, isChatRef, type ChatRef, type ConversationDeps } from "./conversation"
import { readMeta, setChatProfile, type ChatMeta } from "./meta"
import { INSTRUCTION_MAX, isChatFocus, isChatIcon, type ChatFocus, type ChatIconId } from "./profile"

/** "Set up this chat": reads and saves a chat's name, icon, focus and standing instruction. Never throws. */
export type ChatSetupInput = { title: string; icon: ChatIconId | null; focus: ChatFocus | null; instruction: string }
export type ChatSetupOption = { id: string; name: string }
export type ChatSetupView = { ok: true; setup: ChatSetupInput; departments: ChatSetupOption[]; skills: ChatSetupOption[] } | { ok: false; message: string }
export type SetupDeps = ConversationDeps & { agents?: () => Promise<Pick<Agent, "id" | "rootPath">[]>; refresh?: (ref: ChatRef) => Promise<void> }

const NOT_A_CHAT = "That isn't a chat Alacrán keeps."
const NO_COMPANY = "That company isn't on this computer."
const refuse = (message: string) => ({ ok: false as const, message })

const companyRoot = async (companyId: string, deps: SetupDeps) => (await (deps.agents ?? getEffectiveAgents)()).find((a) => a.id === companyId)?.rootPath

/** What a chat can start from: the company's departments, and the same skills its agent is told about. */
async function focusOptions(root: string): Promise<{ departments: ChatSetupOption[]; skills: ChatSetupOption[] }> {
  return {
    departments: getCompanyDepartmentsDetailed(root).departments.map((d) => ({ id: d.slug, name: d.name })),
    skills: (await readCompanySkills(root)).map((s) => ({ id: s.name, name: s.name })),
  }
}

/** `chatId` "new" is a chat with nothing saved yet. */
export async function chatSetupImpl(companyId: string, chatId: string, deps: SetupDeps = {}): Promise<ChatSetupView> {
  try {
    if (typeof companyId !== "string" || !COMPANY_ID.test(companyId) || (chatId !== "new" && !isChatRef({ companyId, chatId }))) return refuse(NOT_A_CHAT)
    const root = await companyRoot(companyId, deps)
    if (!root) return refuse(NO_COMPANY)
    const meta: Partial<ChatMeta> = chatId === "new" ? {} : await readMeta({ companyId, chatId }, deps)
    return { ok: true, setup: { title: meta.title ?? "", icon: meta.icon ?? null, focus: meta.focus ?? null, instruction: meta.instruction ?? "" }, ...(await focusOptions(root)) }
  } catch {
    return refuse("Couldn't open this chat's setup. Try again.")
  }
}

/**
 * Saves the whole setup; an empty field removes it. `create` is a chat with no messages yet: its empty file is made
 * here, so it is in the sidebar at once. Without it, a chat that is gone is refused, never brought back.
 */
export async function saveChatSetupImpl(
  companyId: string,
  chatId: string,
  input: ChatSetupInput,
  create: boolean,
  deps: SetupDeps = {}
): Promise<{ ok: true; chatId: string; message: string } | { ok: false; message: string }> {
  try {
    const ref: ChatRef = { companyId, chatId }
    if (typeof companyId !== "string" || typeof chatId !== "string" || !isChatRef(ref)) return refuse(NOT_A_CHAT)
    if (!input || typeof input !== "object" || typeof input.title !== "string" || typeof input.instruction !== "string") return refuse("That couldn't be read, so nothing changed.")
    const root = await companyRoot(companyId, deps)
    if (!root) return refuse(NO_COMPANY)
    if (input.icon !== null && !isChatIcon(input.icon)) return refuse("That icon isn't one this app offers.")
    const instruction = input.instruction.replace(/\s+/g, " ").trim()
    if (instruction.length > INSTRUCTION_MAX) return refuse(`Keep the instruction to ${INSTRUCTION_MAX} characters or fewer.`)
    if (hidesText(instruction) || hidesText(input.title)) return refuse("That has hidden characters in it. Type it again.")
    if (input.focus !== null) {
      const options = await focusOptions(root)
      const { focus } = input
      if (!isChatFocus(focus) || !(focus.kind === "skill" ? options.skills : options.departments).some((o) => o.id === focus.id)) return refuse("That department or skill isn't in this company any more. Pick another.")
    }
    if (create === true) {
      await ensureChatDir(ref, deps)
      await writeFile(chatFile(ref, deps), "", { flag: "a", mode: 0o600 })
    }
    const saved = await setChatProfile(ref, { title: input.title, ...(input.icon ? { icon: input.icon } : {}), ...(input.focus ? { focus: input.focus } : {}), ...(instruction ? { instruction } : {}) }, deps)
    if (!saved.ok) return refuse(saved.message ?? "Couldn't save that. Try again.")
    // Its agent was told the old setup when its session started: the next message starts a fresh one.
    await (deps.refresh ?? refreshSession)(ref).catch(() => {})
    return { ok: true, chatId, message: "Chat set up." }
  } catch {
    return refuse("Couldn't save this chat's setup. Try again.")
  }
}
