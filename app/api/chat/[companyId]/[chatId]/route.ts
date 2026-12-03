import { handleChatPost } from "@/lib/chat/route-impl"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** One assistant chat's answers. The work, and every other check, is in lib/chat/route-impl.ts. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ companyId: string; chatId: string }> }
): Promise<Response> {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  try {
    const { companyId, chatId } = await params
    return await handleChatPost(request, companyId, chatId)
  } catch {
    return Response.json({ ok: false, message: "That didn't go through, so nothing was sent. Try again." }, { status: 500 })
  }
}
