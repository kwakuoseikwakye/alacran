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
/** `changedPaths`: what the role's own file tools changed (a finished edit, write, delete or move step's target). */
export type RoleTurnResult = { chatId: string; answer: AssistantTurn; outside: boolean; ranCommand: boolean; timedOut: boolean; changedPaths: string[] }
export type RoleTurnDeps = { engine?: EngineDeps; store?: StoreDeps; newId?: () => string; startTimer?: (ms: number, fire: () => void) => () => void; now?: () => Date }

/** A step that brought real outside text in: a web fetch or search, a connected tool, or a read/search flagged `outside`. */
export const bringsOutsideText = (step: Step) => ((step.status === "done" || step.status === "failed") && (step.kind === "fetch" || step.kind === "tool")) || step.outside === true

const CHANGES: Step["kind"][] = ["edit", "create", "delete", "move"]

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
  let fired = false
  const changed = new Set<string>()
  const off = subscribe(ref, (e) => {
    if (e.type !== "step") return
    if (e.step.kind === "command") ranCommand = true
    if (CHANGES.includes(e.step.kind) && e.step.status === "done" && e.step.target) changed.add(e.step.target)
    if (bringsOutsideText(e.step) && !outside) {
      outside = true
      stopAnswer(ref)
    }
  })
  let onTimeout!: () => void
  const timeout = new Promise<"timeout">((r) => (onTimeout = () => r("timeout")))
  const cancel = (deps.startTimer ?? realTimer)(ROLE_TURN_MS, () => {
    fired = true
    stopAnswer(ref)
    onTimeout()
  })
  const failedTurn = (message: string): AssistantTurn => ({
    v: 1, id: newId(), role: "assistant", replyTo: turn.id, status: "failed", text: "", sources: [], cards: [],
    failure: { ...chatFailure("other", "The AI"), message }, executorId: selection.agentId, at: now().toISOString(),
  })
  try {
    const sent = await Promise.race([sendMessage(ref, turn, { selection, unattended: false, team: role }, engine), timeout])
    if (sent === "timeout") {
      // A hung start-up: nothing is waited for any more.
      const answer = failedTurn("This step ran out of time.")
      await appendRoleTurn(companyId, runId, chatId, answer, deps.store).catch(() => {})
      return { chatId, answer, outside, ranCommand, timedOut: true, changedPaths: [...changed] }
    }
    if (!sent.ok) {
      const answer = failedTurn(sent.message)
      await appendRoleTurn(companyId, runId, chatId, answer, deps.store).catch(() => {})
      return { chatId, answer, outside, ranCommand, timedOut: false, changedPaths: [...changed] }
    }
    // The timer may have fired while the session was starting, when there was nothing to stop yet.
    if (fired) stopAnswer(ref)
    const answer = await sent.done
    return { chatId, answer, outside, ranCommand, timedOut: fired && answer.status !== "finished", changedPaths: [...changed] }
  } finally {
    off()
    cancel()
    await endSession(ref)
  }
}
