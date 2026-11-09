import { refuseNonLoopbackHost } from "@/lib/http/local-request"
import { handleRelay } from "@/lib/tools/relay-impl"

export const dynamic = "force-dynamic"

/**
 * Composio relay for one chat run (lib/tools/relay-impl.ts). Called by the agent CLI, not a browser,
 * so there is no Origin to compare: Host pinned to loopback plus the run's bearer pass are its gate.
 * Never logs the request, the pass or the key. POST only (Next answers 405 to anything else).
 */
export async function POST(request: Request) {
  const refusal = refuseNonLoopbackHost(request)
  if (refusal) return refusal
  const body = await request.json().catch(() => undefined)
  const res = await handleRelay(request.headers.get("authorization"), body)
  if (res.body === null) return new Response(null, { status: res.status })
  return Response.json(res.body, { status: res.status, headers: { "Cache-Control": "no-store" } })
}
