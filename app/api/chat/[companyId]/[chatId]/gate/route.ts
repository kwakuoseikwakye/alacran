import { handleGate } from "@/lib/chat-engine/routes-impl"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** Approve or Not now on a gate card. The work is in lib/chat-engine/routes-impl.ts. */
export async function POST(request: Request, { params }: { params: Promise<{ companyId: string; chatId: string }> }): Promise<Response> {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  try {
    return await handleGate(request, await params)
  } catch {
    return Response.json({ ok: false, message: "That didn't go through, so nothing changed. Try again." }, { status: 500 })
  }
}
