import { handlePicture } from "@/lib/chat/picture"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** A picture from inside the company, for the chat to show. The work and its guards are in lib/chat/picture.ts. */
export async function GET(request: Request, { params }: { params: Promise<{ companyId: string }> }): Promise<Response> {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  try {
    return await handlePicture(request, (await params).companyId)
  } catch {
    return new Response(null, { status: 500 })
  }
}
