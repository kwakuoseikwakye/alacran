import { handleAttach } from "@/lib/chat/attach"
import { refuseNonLocal } from "@/lib/http/local-request"

export const dynamic = "force-dynamic"

/** Attach a file to a message: saved in the company for the agent to open. The work is in lib/chat/attach.ts. */
export async function POST(request: Request, { params }: { params: Promise<{ companyId: string }> }): Promise<Response> {
  const refusal = refuseNonLocal(request)
  if (refusal) return refusal
  try {
    return await handleAttach(request, (await params).companyId)
  } catch {
    return Response.json({ ok: false, message: "Couldn't save that file. Try again." }, { status: 500 })
  }
}
