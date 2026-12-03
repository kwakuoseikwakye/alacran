import { notFound, redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listChats } from "@/lib/chat/conversation"

export const dynamic = "force-dynamic"

/** The assistant opens on its newest chat, or a new one when it has none. Home and the old bot addresses land here. */
export default async function AssistantPage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const [newest] = await listChats(agent.id, {}, 1)
  redirect(`/c/${encodeURIComponent(agent.id)}/chat/${newest?.chatId ?? "new"}`)
}
