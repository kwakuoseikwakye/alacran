import { randomUUID } from "node:crypto"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { appendTurn, chatLockFile, chatTitle, ensureChatDir, isChatRef, readRecentTurns, READ_ALL, type ChatRef, type ConversationDeps } from "./conversation"
import { readMeta, writeMeta } from "./meta"
import { CARD_ID, cardsOf, type AssistantTurn, type ChatTurn } from "./thread"

export const STILL_ANSWERING_FORK = "I'm still answering in this chat, so nothing was copied. Try again when the answer is done."
export const GATE_NOTE = "A waiting approval stayed in the original chat."
const NOT_A_CARD = "That isn't a card in this chat."
type Result = { ok: true; chatId: string } | { ok: false; message: string }

/** Pending gates stay behind (with a note); pending permissions can no longer be answered, so they expire. */
function settle(a: AssistantTurn): AssistantTurn {
  const dropped = a.cards.some((c) => c.kind === "gate" && c.outcome === "pending")
  const cards = a.cards
    .filter((c) => !(c.kind === "gate" && c.outcome === "pending"))
    .map((c) => (c.kind === "permission" && c.outcome === "pending" ? { ...c, outcome: "expired" as const } : c))
  return { ...a, cards: dropped ? [...cards, { kind: "note", text: GATE_NOTE }] : cards }
}

/** The answer up to and including text card `n`; the cards that belong to the whole answer only stay if `n` is the last. */
function truncate(a: AssistantTurn, n: number): AssistantTurn {
  const pieces = cardsOf(a)
  if (n >= pieces.length - 1) return a
  const kept = pieces.slice(0, n + 1)
  let at = 0
  const breaks = kept.slice(0, -1).map((p) => (at += p.length + 2))
  return { ...a, text: kept.join("\n\n"), breaks, cards: a.cards.filter((c) => c.kind === "note" || c.kind === "permission" || c.kind === "gate") }
}

/** A new chat holding this one up to and including the card, to take in a different direction. */
export async function forkChatImpl(companyId: string, chatId: string, cardId: string, deps: ConversationDeps & { newId?: () => string; agents?: () => Promise<{ id: string }[]> } = {}): Promise<Result> {
  try {
    const ref: ChatRef = { companyId, chatId }
    if (!isChatRef(ref) || typeof cardId !== "string" || !CARD_ID.test(cardId)) return { ok: false, message: NOT_A_CARD }
    if (!(await (deps.agents ?? getEffectiveAgents)()).some((a) => a.id === companyId)) return { ok: false, message: "That company isn't on this computer." }
    const lock = chatLockFile(ref, deps)
    if (!(await acquireLock(lock))) return { ok: false, message: STILL_ANSWERING_FORK }
    try {
      const [answerId, idx] = cardId.split("#")
      const n = Number(idx)
      const turns = await readRecentTurns(ref, READ_ALL, deps)
      const first = turns.findIndex((t) => t.id === answerId)
      const last = turns.findLastIndex((t) => t.id === answerId)
      const record = turns[last]
      if (first === -1 || record.role !== "assistant") return { ok: false, message: NOT_A_CARD }
      // Only the answer a message currently has: an older Try-again record's cards are gone.
      if (turns.some((t, i) => i > last && t.role === "assistant" && t.replyTo === record.replyTo)) return { ok: false, message: NOT_A_CARD }
      if (n >= cardsOf(record).length) return { ok: false, message: NOT_A_CARD }

      const copied: ChatTurn[] = [...turns.slice(0, first).map((t) => (t.role === "assistant" ? settle(t) : t)), settle(truncate(record, n))]
      const forkRef: ChatRef = { companyId, chatId: (deps.newId ?? randomUUID)() }
      await ensureChatDir(forkRef, deps)
      for (const t of copied) await appendTurn(forkRef, t, deps)

      // Ids are kept, so the marks that still point at a copied card are the ones to carry over.
      const ids = new Set<string>()
      const latest = new Map<string, AssistantTurn>()
      for (const t of copied) if (t.role === "assistant") latest.set(t.replyTo, t)
      for (const a of latest.values()) cardsOf(a).forEach((_, i) => ids.add(`${a.id}#${i}`))
      const meta = await readMeta(ref, deps)
      await writeMeta(
        forkRef,
        {
          v: 1,
          title: `${await chatTitle(ref, deps)} (fork)`,
          reactions: Object.fromEntries(Object.entries(meta.reactions).filter(([id]) => ids.has(id))),
          pins: meta.pins.filter((id) => ids.has(id)),
          reactedSince: [],
        },
        deps,
      )
      return { ok: true, chatId: forkRef.chatId }
    } finally {
      await releaseLock(lock)
    }
  } catch {
    return { ok: false, message: "Couldn't make that copy. Try again." }
  }
}
