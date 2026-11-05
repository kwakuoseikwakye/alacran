import { permanentRedirect } from "next/navigation"

export const dynamic = "force-dynamic"

/**
 * Ask is the Home chat now (v252). Old links, bookmarks and the assistant's own
 * memory of this address land on that company's Home, never on a 404.
 */
export default async function AskRedirect({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  permanentRedirect(`/c/${encodeURIComponent(companyId)}/dashboard`)
}
