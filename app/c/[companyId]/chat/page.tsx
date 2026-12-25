import { notFound, redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listChats } from "@/lib/chat/conversation"

export const dynamic = "force-dynamic"

/**
 * The assistant opens on its newest chat, or a new one when it has none. Home,
 * the old bot addresses, the old Approvals page and the old Skills page land
 * here; `?waiting=1`, `?skills=1` and `?files=1` (those literals only) are carried on, so
 * the chat opens with its tray, or its drawer, open.
 */
export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>
  searchParams: Promise<{ waiting?: string | string[]; skills?: string | string[]; files?: string | string[] }>
}) {
  const { companyId } = await params
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const [newest] = await listChats(agent.id, {}, 1)
  const { waiting, skills, files } = await searchParams
  const kept = new URLSearchParams()
  if (waiting === "1") kept.set("waiting", "1")
  if (skills === "1") kept.set("skills", "1")
  else if (files === "1") kept.set("files", "1")
  const query = kept.toString()
  redirect(`/c/${encodeURIComponent(agent.id)}/chat/${newest?.chatId ?? "new"}${query ? `?${query}` : ""}`)
}
