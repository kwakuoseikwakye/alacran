import { notFound, redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listBots } from "@/lib/bots/bots"

export const dynamic = "force-dynamic"

/**
 * Home is the company's first bot (Ruling 6). Kept as an address because the
 * front door, the removed-page redirects and old links all land here.
 */
export default async function DashboardPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const [first] = await listBots(agent.rootPath)
  redirect(`/c/${encodeURIComponent(agent.id)}/bots/${first.slug}`)
}
