import { notFound, redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listChats } from "@/lib/chat/conversation"

export const dynamic = "force-dynamic"

/**
 * The assistant opens on its newest chat, or a new one when it has none. Home,
 * the old bot addresses and the old Approvals page land here; `?waiting=1`
 * (that literal only) is carried on, so the chat opens with its tray open.
 */
export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>
  searchParams: Promise<{ waiting?: string | string[] }>
}) {
  const { companyId } = await params
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const [newest] = await listChats(agent.id, {}, 1)
  const { waiting } = await searchParams
  redirect(`/c/${encodeURIComponent(agent.id)}/chat/${newest?.chatId ?? "new"}${waiting === "1" ? "?waiting=1" : ""}`)
}
