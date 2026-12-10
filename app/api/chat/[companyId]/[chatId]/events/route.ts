import { handleEvents } from "@/lib/chat-engine/routes-impl"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** Reattach to this chat's live answer: a snapshot, then its events. The work is in lib/chat-engine/routes-impl.ts. */
export async function GET(request: Request, { params }: { params: Promise<{ companyId: string; chatId: string }> }): Promise<Response> {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  return handleEvents(request, await params)
}
