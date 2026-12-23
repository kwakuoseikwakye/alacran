import { refuseNonLocal } from "@/lib/http/local-request"
import { ADMITTED_CHAT_AGENTS } from "@/lib/ai-executors"
import { COMPANY_ID, isChatRef, type ChatRef } from "@/lib/chat/conversation"
import type { AssistantTurn, ChatEvent } from "@/lib/chat/thread"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import type { readClaudeDefaultLevel } from "./claude-default-mode"
import { chatCatalogs } from "./acp-driver"
import { fallbackSelection, readCompanyDefault, readSelection, VERIFIED_LEVELS, type AgentChoice } from "./selection"
import { answerPermission, queueMessage, sendQueuedNow, settleGate, stopAnswer, subscribe, unqueueMessage, type EngineDeps } from "./sessions"

/**
 * The chat engine's routes: reattach to a chat's live answer, answer a
 * permission card, settle a gate card, stop an answer, and list the agents
 * the picker offers. Every handler refuses a non-local request first, and
 * shape-checks the chat before touching anything. A refusal is JSON
 * `{ ok: false, message }`.
 */
export const UNREADABLE = "That couldn't be read, so nothing changed."
const HEARTBEAT_MS = 25_000

const json = (status: number, body: unknown) => Response.json(body, { status })
const refusal = (status: number, message: string) => json(status, { ok: false, message })

/** refuseNonLocal, plus: an Origin that is present must match the Host header on every method, reads included. */
function refuse(request: Request): Response | null {
  const r = refuseNonLocal(request)
  if (r) return r
  const origin = request.headers.get("origin")
  if (!origin) return null
  try {
    if (new URL(origin).host === request.headers.get("host")) return null
  } catch {
    // Unparseable: refused below.
  }
  return refusal(403, "Forbidden")
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const o = (await request.json()) as unknown
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * One chat's events as an event stream: a snapshot first, then everything as it happens. The request's abort
 * (or the reader going away) ends only the subscription, never the answer. With `done` (the send route), the
 * stream carries `first`, then the live events of that one answer, then its end, and closes.
 */
export function sseFromSubscription(ref: ChatRef, signal: AbortSignal, opts: { first?: ChatEvent[]; done?: Promise<AssistantTurn> } = {}): Response {
  const encoder = new TextEncoder()
  let open = true
  let off = () => {}
  let beat: ReturnType<typeof setInterval> | null = null
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null
  const close = () => {
    if (!open) return
    open = false
    off()
    if (beat) clearInterval(beat)
    try {
      controller?.close()
    } catch {
      // Already closed by the reader going away.
    }
  }
  const write = (chunk: string) => {
    if (!open || !controller) return
    try {
      controller.enqueue(encoder.encode(chunk))
    } catch {
      close()
    }
  }
  const send = (event: ChatEvent) => write(`data: ${JSON.stringify(event)}\n\n`)
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c
      for (const e of opts.first ?? []) send(e)
      // The send route's own end comes from `done`; the subscription's copy of it would be a second one.
      off = subscribe(ref, (e) => (opts.done && e.type === "end" ? undefined : send(e)))
      if (opts.done) {
        void opts.done.then(
          (answer) => (send({ type: "end", answer }), close()),
          () => close()
        )
      } else {
        beat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS)
        ;(beat as { unref?: () => void }).unref?.()
      }
    },
    cancel() {
      close()
    },
  })
  if (signal.aborted) close()
  else signal.addEventListener("abort", close)
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } })
}

/** GET …/events: reattach. Nothing here can start, change or stop an answer. */
export async function handleEvents(request: Request, ref: ChatRef): Promise<Response> {
  const r = refuse(request)
  if (r) return r
  if (!isChatRef(ref)) return refusal(400, "That chat couldn't be found.")
  return sseFromSubscription(ref, request.signal)
}

/** POST …/permission `{ requestId, allow }`. */
export async function handlePermission(request: Request, ref: ChatRef, deps: { answer?: typeof answerPermission } = {}): Promise<Response> {
  const r = refuse(request)
  if (r) return r
  if (!isChatRef(ref)) return refusal(400, "That chat couldn't be found.")
  const b = await body(request)
  if (!b || typeof b.requestId !== "string" || b.requestId.length === 0 || b.requestId.length > 200 || typeof b.allow !== "boolean") return refusal(400, UNREADABLE)
  const result = (deps.answer ?? answerPermission)(ref, b.requestId, b.allow)
  if (result.ok) return json(200, { ok: true })
  return refusal(result.status, result.status === 409 ? "That was already answered, so nothing changed." : "That isn't waiting for an answer any more, so nothing changed.")
}

/** POST …/gate `{ cardId, approve }`. */
export async function handleGate(request: Request, ref: ChatRef, deps: EngineDeps = {}): Promise<Response> {
  const r = refuse(request)
  if (r) return r
  if (!isChatRef(ref)) return refusal(400, "That chat couldn't be found.")
  const b = await body(request)
  if (!b || typeof b.cardId !== "string" || b.cardId.length === 0 || b.cardId.length > 200 || typeof b.approve !== "boolean") return refusal(400, UNREADABLE)
  try {
    const result = await settleGate(ref, b.cardId, b.approve, deps)
    if (result.ok) return json(200, { ok: true })
    return refusal(result.status, result.message ?? (result.status === 409 ? "That was already answered, so nothing changed." : "That card isn't in this chat, so nothing changed."))
  } catch {
    return refusal(500, "That didn't go through, so nothing changed. Try again.")
  }
}

/** POST …/stop `{}`: the one way an answer ends early. */
export async function handleStop(request: Request, ref: ChatRef, deps: { stop?: typeof stopAnswer } = {}): Promise<Response> {
  const r = refuse(request)
  if (r) return r
  if (!isChatRef(ref)) return refusal(400, "That chat couldn't be found.")
  if (!(await body(request))) return refusal(400, UNREADABLE)
  ;(deps.stop ?? stopAnswer)(ref)
  return json(200, { ok: true })
}

/** POST …/queue `{ action: "add", id, text, replyTo? }`, `{ action: "remove", id }` or `{ action: "send-now", id }`. */
export async function handleQueue(request: Request, ref: ChatRef, deps: EngineDeps = {}): Promise<Response> {
  const r = refuse(request)
  if (r) return r
  if (!isChatRef(ref)) return refusal(400, "That chat couldn't be found.")
  const b = await body(request)
  if (!b || typeof b.id !== "string") return refusal(400, UNREADABLE)
  const result =
    b.action === "add"
      ? await queueMessage(ref, { id: b.id, text: b.text, replyTo: b.replyTo }, deps)
      : b.action === "remove"
        ? await unqueueMessage(ref, b.id, deps)
        : b.action === "send-now"
          ? await sendQueuedNow(ref, b.id, deps)
          : null
  if (!result) return refusal(400, UNREADABLE)
  return result.ok ? json(200, { ok: true, items: result.items }) : refusal(result.status, result.message)
}

/** The agents the picker offers: admitted, installed (their catalog resolved), each with the levels verified on it. */
export async function chatAgents(deps: { catalogs?: () => Promise<AgentChoice[]> } = {}): Promise<AgentChoice[]> {
  const all = deps.catalogs
    ? await deps.catalogs()
    : (await chatCatalogs()).map((c) => ({ ...c, levels: VERIFIED_LEVELS[c.agentId] ?? ["ask"] }))
  return all.filter((c) => (ADMITTED_CHAT_AGENTS as ReadonlySet<string>).has(c.agentId)).map((c) => ({ ...c, levels: VERIFIED_LEVELS[c.agentId] ?? ["ask"] }))
}

/**
 * POST /api/chat-agents `{ companyId, chatId? }`: the picker's agents, the company's chat default (the first
 * agent's suggested model when the company has none) and this chat's selection; a new chat, with no id yet,
 * sends none and gets the default. A POST, never a GET, because listing runs the agent's CLI (its `initialize`,
 * no model call): a GET that starts a process is reachable from any page with an <img>.
 */
export async function handleAgents(request: Request, deps: { catalogs?: () => Promise<AgentChoice[]>; dataDir?: string; agents?: () => Promise<{ id: string; rootPath: string }[]>; readClaudeDefaultLevel?: typeof readClaudeDefaultLevel } = {}): Promise<Response> {
  const r = refuse(request)
  if (r) return r
  const b = await body(request)
  const ref = { companyId: b?.companyId, chatId: b?.chatId }
  if (typeof ref.companyId !== "string" || !COMPANY_ID.test(ref.companyId)) return refusal(400, UNREADABLE)
  if (ref.chatId !== undefined && (typeof ref.chatId !== "string" || !isChatRef(ref as ChatRef))) return refusal(400, UNREADABLE)
  try {
    const agents = await chatAgents(deps)
    const rootPath = (await (deps.agents ?? getEffectiveAgents)().catch(() => [])).find((a) => a.id === ref.companyId)?.rootPath
    const seam = { ...deps, rootPath }
    const companyDefault = (await readCompanyDefault(ref.companyId, agents, deps)) ?? (await fallbackSelection(agents, seam))
    const current = ref.chatId === undefined ? null : await readSelection(ref as ChatRef, agents, seam)
    const selection = current?.selection ?? companyDefault
    const source = current?.source ?? (companyDefault ? "fallback" : null)
    return json(200, { ok: true, agents, companyDefault, selection, source })
  } catch {
    return refusal(500, "Couldn't list the AI agents. Try again.")
  }
}
