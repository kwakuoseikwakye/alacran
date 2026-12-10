import { handleAgents } from "@/lib/chat-engine/routes-impl"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** The chat picker's agents, models and efforts. The work is in lib/chat-engine/routes-impl.ts. */
export async function POST(request: Request): Promise<Response> {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  return handleAgents(request)
}
