import { randomUUID } from "node:crypto"
import { stat } from "node:fs/promises"
import { hasRoom, FULL_MESSAGE, isAnswering, liveSnapshot, queueMessage, startChat } from "@/lib/chat-engine/sessions"
import { chatFile, chatTitle, clearChatArchived, listChats, markChatUnread, readRecentTurns, type ChatRef } from "@/lib/chat/conversation"
import { MAX_MESSAGE_LENGTH } from "@/lib/chat/limits"
import { renameChat } from "@/lib/chat/meta"
import { startOwnCopyImpl } from "@/lib/chat/own-copy-impl"
import { readQueue } from "@/lib/chat/queue"
import { TURN_ID, type AssistantTurn, type UserTurn } from "@/lib/chat/thread"
import { getEffectiveAgents } from "@/lib/get-effective-agents"

/**
 * What the `alacran-chat` command can do: open a chat, write in one, and read it back. Nothing else: it approves
 * nothing, deletes nothing and changes no setting. A chat it opens is an ordinary attended one, so a card waits in the
 * app for the person like any other, and the same limits and refusals apply.
 */
export const SCRIPT_BODY_MAX = 64 * 1024

export type ScriptDeps = {
  dataDir?: string
  agents?: typeof getEffectiveAgents
  start?: typeof startChat
  queue?: typeof queueMessage
  copy?: typeof startOwnCopyImpl
  hasRoom?: typeof hasRoom
  isAnswering?: typeof isAnswering
  live?: typeof liveSnapshot
}
export type ScriptAnswer = { status: number; body: Record<string, unknown> }

const ok = (body: Record<string, unknown>): ScriptAnswer => ({ status: 200, body: { ok: true, ...body } })
const no = (status: number, message: string): ScriptAnswer => ({ status, body: { ok: false, message } })

export async function runScriptCall(input: unknown, deps: ScriptDeps = {}): Promise<ScriptAnswer> {
  try {
    return await call(input, deps)
  } catch {
    return no(500, "Something went wrong in Alacrán, so that didn't go through. Try again.")
  }
}

async function call(input: unknown, deps: ScriptDeps): Promise<ScriptAnswer> {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>
  const { action } = body
  if (action !== "companies" && action !== "chats" && action !== "new" && action !== "send" && action !== "read") return no(400, "That isn't something a script can ask for.")
  const agents = await (deps.agents ?? getEffectiveAgents)()
  if (action === "companies") return ok({ companies: agents.map((a) => ({ id: a.id, name: a.name })) })

  const wanted = typeof body.company === "string" ? body.company.trim() : ""
  const named = agents.filter((a) => a.name.toLowerCase() === wanted.toLowerCase())
  const company = agents.find((a) => a.id === wanted) ?? (named.length === 1 ? named[0] : undefined)
  if (!company) return no(404, `There's no company called "${wanted.slice(0, 80)}" in Alacrán. Run \`alacran-chat companies\` for the list.`)
  const convo = { dataDir: deps.dataDir }
  const answering = deps.isAnswering ?? isAnswering

  if (action === "chats") {
    const chats = await listChats(company.id, convo)
    return ok({ chats: chats.map((c) => ({ chat: c.chatId, title: c.title, updatedAt: c.updatedAt, working: answering({ companyId: company.id, chatId: c.chatId }) })) })
  }
  if (action === "new") return open(company.id, body, deps)

  // Never made by asking for it: only `new` makes a chat.
  if (typeof body.chat !== "string" || !TURN_ID.test(body.chat)) return no(404, "There's no such chat in that company.")
  const ref: ChatRef = { companyId: company.id, chatId: body.chat }
  if (!(await stat(chatFile(ref, convo)).then(() => true, () => false))) return no(404, "There's no such chat in that company.")
  return action === "send" ? say(ref, body.text, deps) : read(ref, body.turn, deps)
}

async function open(companyId: string, body: Record<string, unknown>, deps: ScriptDeps): Promise<ScriptAnswer> {
  const ref: ChatRef = { companyId, chatId: randomUUID() }
  // Asked before a copy is made, so a refusal leaves nothing behind.
  if (typeof body.text !== "string" || !body.text.trim()) return no(400, "There's nothing to send yet.")
  if (body.text.length > MAX_MESSAGE_LENGTH) return no(400, `That's too long to send in one message (${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters at most).`)
  if (!(deps.hasRoom ?? hasRoom)(ref)) return no(429, FULL_MESSAGE)
  const notes: string[] = []
  if (body.copy === true) {
    const made = await (deps.copy ?? startOwnCopyImpl)(companyId, ref.chatId)
    if (!made.ok) return no(409, made.message)
    if (made.note) notes.push(made.note)
  }
  const sent = await say(ref, body.text, deps)
  if (sent.status !== 200 && body.copy === true) return no(sent.status, `${sent.body.message} The chat and its copy are there, so you can send to it later: ${ref.chatId}`)
  if (sent.status === 200 && typeof body.name === "string" && body.name.trim()) {
    const named = await renameChat(ref, body.name, { dataDir: deps.dataDir })
    if (!named.ok) notes.push(named.message ?? "The chat kept its own name.")
  }
  return notes.length ? { ...sent, body: { ...sent.body, note: notes.join(" ") } } : sent
}

async function say(ref: ChatRef, text: unknown, deps: ScriptDeps): Promise<ScriptAnswer> {
  const convo = { dataDir: deps.dataDir }
  const answering = deps.isAnswering ?? isAnswering
  const turn = randomUUID()
  if (!answering(ref)) {
    const started = await (deps.start ?? startChat)({ ...ref, turnId: turn, text })
    if (started.ok) {
      await clearChatArchived(ref, convo).catch(() => {})
      void started.done.then(() => markChatUnread(ref, convo)).catch(() => {})
      return ok({ chat: ref.chatId, turn, state: "working" })
    }
    // Another message got in first: this one queues behind it, as it would from the message box.
    if (started.status !== 409 || !answering(ref)) return no(started.status, started.message)
  }
  const queued = await (deps.queue ?? queueMessage)(ref, { id: turn, text })
  if (!queued.ok) return no(queued.status, queued.message)
  await clearChatArchived(ref, convo).catch(() => {})
  return ok({ chat: ref.chatId, turn, state: "queued" })
}

const said = (a: AssistantTurn) => a.text || a.failure?.message || ""

async function read(ref: ChatRef, turn: unknown, deps: ScriptDeps): Promise<ScriptAnswer> {
  const convo = { dataDir: deps.dataDir }
  const answering = deps.isAnswering ?? isAnswering
  // Asked before the file is read: an answer is saved before the chat stops counting as busy, never the other way.
  const busy = answering(ref)
  const turns = await readRecentTurns(ref, {}, convo)
  const asked = typeof turn === "string" ? turn : turns.findLast((t): t is UserTurn => t.role === "user")?.id
  const answer = turns.findLast((t): t is AssistantTurn => t.role === "assistant" && t.replyTo === asked)
  const progress = async (): Promise<Record<string, unknown>> => {
    if (answer?.status === "finished") return { state: "finished", answer: answer.text }
    if (answer) return { state: answer.status, message: answer.failure?.message ?? "The answer was stopped before it finished.", ...(answer.text ? { answer: answer.text } : {}) }
    if ((await readQueue(ref, convo)).some((m) => m.id === asked)) return { state: "queued" }
    if (busy || answering(ref)) return { state: (deps.live ?? liveSnapshot)(ref)?.activity === "waiting" ? "waiting" : "working" }
    return { state: "unanswered", message: "That message has no answer. Alacrán may have closed before it was finished." }
  }
  return ok({
    chat: ref.chatId,
    title: await chatTitle(ref, convo),
    ...(await progress()),
    messages: turns.map((t) => (t.role === "user" ? { from: "you", text: t.text, at: t.at } : { from: "assistant", text: said(t), at: t.at, status: t.status })),
  })
}
