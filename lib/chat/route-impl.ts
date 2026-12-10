import { refuseNonLocal } from "@/lib/http/local-request"
import { startChatAnswer, type ChatDeps } from "./answer"
import type { ChatEvent } from "./thread"

const json = (status: number, message: string) =>
  new Response(JSON.stringify({ ok: false, message }), { status, headers: { "Content-Type": "application/json" } })

/**
 * POST /api/chat/<companyId>/<chatId>: one message in, the answer out as an event
 * stream. A refusal is JSON `{ ok: false, message }` with a status, sent
 * before anything is saved; after that, everything is an event.
 *
 * The stream is opened BEFORE the answer starts, so no event can be emitted
 * into nothing; the request's own abort and the stream's cancel (the page
 * closing or Stop) both end the AI process through one controller. Never
 * throws.
 */
export async function handleChatPost(request: Request, companyId: string, chatId: string, deps: ChatDeps = {}): Promise<Response> {
  try {
    const refusal = refuseNonLocal(request)
    if (refusal) return refusal

    let body: { turnId?: unknown; text?: unknown; answerId?: unknown; request?: unknown }
    try {
      body = (await request.json()) as typeof body
    } catch {
      return json(400, "That message couldn't be read, so nothing was sent.")
    }
    if (!body || typeof body !== "object") return json(400, "That message couldn't be read, so nothing was sent.")

    const stop = new AbortController()
    request.signal.addEventListener("abort", () => stop.abort())
    const encoder = new TextEncoder()
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null
    let open = true
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c
      },
      cancel() {
        open = false
        stop.abort()
      },
    })
    const send = (event: ChatEvent) => {
      if (!open || !controller) return
      try {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      } catch {
        open = false
      }
    }

    const started = await startChatAnswer({ companyId, chatId, turnId: body.turnId, text: body.text, answerId: body.answerId, request: body.request }, deps, send, stop.signal)
    if (!started.ok) {
      open = false
      void stream.cancel().catch(() => {})
      return json(started.status, started.message)
    }
    void started.done.finally(() => {
      if (!open) return
      open = false
      try {
        controller?.close()
      } catch {
        // Already closed by the reader going away.
      }
    })
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
    })
  } catch {
    return json(500, "That didn't go through, so nothing was sent. Try again.")
  }
}
