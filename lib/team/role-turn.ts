import { randomUUID } from "node:crypto"
import { chatFailure } from "@/lib/assistant/clean-stderr"
import type { ChatRef } from "@/lib/chat/conversation"
import type { AssistantTurn, ChatTurn, UserTurn } from "@/lib/chat/thread"
import { decide } from "@/lib/chat-engine/policy"
import { endSession, sendMessage, stopAnswer, subscribe, type EngineDeps } from "@/lib/chat-engine/sessions"
import type { Selection, Step } from "@/lib/chat-engine/types"
import { appendRoleTurn, type StoreDeps } from "./store"
import { ROLE_TURN_MS, type TeamRole } from "./types"

export type RoleTurnInput = { companyId: string; runId: string; role: TeamRole; selection: Selection; message: string; parentTurns?: ChatTurn[]; onChat?: (chatId: string) => void }
export type RoleTurnResult = { chatId: string; answer: AssistantTurn; outside: boolean; ranCommand: boolean; timedOut: boolean }
export type RoleTurnDeps = { engine?: EngineDeps; store?: StoreDeps; newId?: () => string; startTimer?: (ms: number, fire: () => void) => () => void; now?: () => Date }

/** A step that brought real outside text in: a web fetch or search, a connected tool, or a read/search flagged `outside`. */
export const bringsOutsideText = (step: Step) => ((step.status === "done" || step.status === "failed") && (step.kind === "fetch" || step.kind === "tool")) || step.outside === true

const realTimer = (ms: number, fire: () => void) => {
  const t = setTimeout(fire, ms)
  t.unref?.()
  return () => clearTimeout(t)
}

export async function runRoleTurn(input: RoleTurnInput, deps: RoleTurnDeps = {}): Promise<RoleTurnResult> {
  const { companyId, runId, role, selection } = input
  const newId = deps.newId ?? randomUUID
  const now = deps.now ?? (() => new Date())
  const chatId = newId()
  const ref: ChatRef = { companyId, chatId }
  let outside = false
  const engine: EngineDeps = {
    ...deps.engine,
    ...(deps.now ? { now } : {}),
    newId,
    appendTurn: (_ref, turn) => appendRoleTurn(companyId, runId, chatId, turn, deps.store),
    readTurns: async () => (role === "plan" ? (input.parentTurns ?? []) : []),
    sharedKnowledge: role === "plan" ? deps.engine?.sharedKnowledge : async () => "",
    cards: async ({ text }) => ({ text, sources: [], cards: [], empty: !text.trim() }),
    answerLocally: async () => null,
    // Between the step event and the stop taking effect, nothing more is allowed.
    policy: async (i) => (outside ? "deny" : (deps.engine?.policy ?? decide)(i)),
  }

  const turn: UserTurn = { v: 1, id: newId(), role: "user", text: input.message, at: now().toISOString() }
  await appendRoleTurn(companyId, runId, chatId, turn, deps.store)
  input.onChat?.(chatId)

  let ranCommand = false
  let timedOut = false
  const off = subscribe(ref, (e) => {
    if (e.type !== "step") return
    if (e.step.kind === "command") ranCommand = true
    if (bringsOutsideText(e.step) && !outside) {
      outside = true
      stopAnswer(ref)
    }
  })
  const cancel = (deps.startTimer ?? realTimer)(ROLE_TURN_MS, () => {
    timedOut = true
    stopAnswer(ref)
  })
  try {
    const sent = await sendMessage(ref, turn, { selection, unattended: false, team: role }, engine)
    if (!sent.ok) {
      const answer: AssistantTurn = {
        v: 1, id: newId(), role: "assistant", replyTo: turn.id, status: "failed", text: "", sources: [], cards: [],
        failure: { ...chatFailure("other", "The AI"), message: sent.message }, executorId: selection.agentId, at: now().toISOString(),
      }
      await appendRoleTurn(companyId, runId, chatId, answer, deps.store).catch(() => {})
      return { chatId, answer, outside, ranCommand, timedOut }
    }
    const answer = await sent.done
    return { chatId, answer, outside, ranCommand, timedOut }
  } finally {
    off()
    cancel()
    await endSession(ref)
  }
}
