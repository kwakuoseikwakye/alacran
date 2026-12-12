import { refuseNonLocal } from "@/lib/http/local-request"
import { sseFromSubscription } from "@/lib/chat-engine/routes-impl"
import { startChat, type EngineDeps } from "@/lib/chat-engine/sessions"
import { clearChatArchived } from "./conversation"

const json = (status: number, message: string) =>
  new Response(JSON.stringify({ ok: false, message }), { status, headers: { "Content-Type": "application/json" } })

/**
 * POST /api/chat/<companyId>/<chatId>: one message in, the answer out as an event
 * stream. A refusal is JSON `{ ok: false, message }` with a status, sent
 * before anything is saved; after that, everything is an event.
 *
 * The chat's session owns the answer, not this request: the request's abort
 * or the page going away ends only the stream. Stop is its own route.
 * Never throws.
 */
export async function handleChatPost(request: Request, companyId: string, chatId: string, deps: EngineDeps = {}): Promise<Response> {
  try {
    const refusal = refuseNonLocal(request)
    if (refusal) return refusal

    let body: { turnId?: unknown; text?: unknown; answerId?: unknown; request?: unknown; replyTo?: unknown }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return json(400, "That message couldn't be read, so nothing was sent.")
    }
    if (!body || typeof body !== "object") return json(400, "That message couldn't be read, so nothing was sent.")

    const started = await startChat({ companyId, chatId, turnId: body.turnId, text: body.text, answerId: body.answerId, request: body.request, replyTo: body.replyTo }, deps)
    if (!started.ok) return json(started.status, started.message)
    // The person wrote in it, so it is a live chat again. Routines, Send later and approvals start answers through
    // startChat directly and leave an archived chat archived.
    await clearChatArchived({ companyId, chatId }, { dataDir: deps.dataDir }).catch(() => {})
    return sseFromSubscription({ companyId, chatId }, request.signal, { first: [{ type: "start", turn: started.turn }], done: started.done })
  } catch {
    return json(500, "That didn't go through, so nothing was sent. Try again.")
  }
}
