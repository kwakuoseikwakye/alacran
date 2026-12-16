import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

/** "What Alacrán knows" was removed (owner, 2026-12-14: "not needed"). An old link or bookmark lands in the chat, never a 404. */
export default async function BrainPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  redirect(`/c/${encodeURIComponent(companyId)}/chat`)
}
