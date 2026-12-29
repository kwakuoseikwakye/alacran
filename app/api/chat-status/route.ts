import { chatStates } from "@/lib/chat/chat-status"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** Which chats are working and which are asking something: ids and one word each, never what they say. */
export async function GET(request: Request) {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  return Response.json({ chats: await chatStates() })
}
