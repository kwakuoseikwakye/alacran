import { refuseNonLoopbackHost } from "@/lib/http/local-request"
import { handleRelay, relayGrant, RELAY_BODY_MAX, UNAUTHORIZED } from "@/lib/tools/relay-impl"

export const dynamic = "force-dynamic"

/**
 * Composio relay for one chat run (lib/tools/relay-impl.ts). Called by the agent CLI, not a browser,
 * so there is no Origin to compare: Host pinned to loopback plus the run's bearer pass are its gate,
 * and the pass is checked before the body is read. Never logs the request, the pass or the key.
 * POST only (Next answers 405 to anything else).
 */
export async function POST(request: Request) {
  const refusal = refuseNonLoopbackHost(request)
  if (refusal) return refusal
  const authorization = request.headers.get("authorization")
  if (!relayGrant(authorization)) return Response.json(UNAUTHORIZED.body, { status: 401 })
  const length = Number(request.headers.get("content-length") ?? "0")
  if (!Number.isFinite(length) || length > RELAY_BODY_MAX) return Response.json({ error: "Too large" }, { status: 413 })
  const text = await request.text().catch(() => "")
  if (Buffer.byteLength(text) > RELAY_BODY_MAX) return Response.json({ error: "Too large" }, { status: 413 })
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  const res = await handleRelay(authorization, body)
  if (res.body === null) return new Response(null, { status: res.status })
  return Response.json(res.body, { status: res.status, headers: { "Cache-Control": "no-store" } })
}
