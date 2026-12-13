import { handleCreate } from "@/lib/team/routes-impl"

export const dynamic = "force-dynamic"

/** Start a team run from a chat. The work, and every check, is in lib/team/routes-impl.ts. */
export async function POST(request: Request, { params }: { params: Promise<{ companyId: string }> }): Promise<Response> {
  return handleCreate(request, (await params).companyId)
}
