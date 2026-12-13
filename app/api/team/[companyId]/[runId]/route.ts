import { handleAction, handleRead } from "@/lib/team/routes-impl"

export const dynamic = "force-dynamic"

/** Read a team run, or its diff with ?diff=1. The work is in lib/team/routes-impl.ts. */
export async function GET(request: Request, { params }: { params: Promise<{ companyId: string; runId: string }> }): Promise<Response> {
  const { companyId, runId } = await params
  return handleRead(request, companyId, runId)
}

/** One action on a team run. The work is in lib/team/routes-impl.ts. */
export async function POST(request: Request, { params }: { params: Promise<{ companyId: string; runId: string }> }): Promise<Response> {
  const { companyId, runId } = await params
  return handleAction(request, companyId, runId)
}
