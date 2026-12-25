import { notFound } from "next/navigation"
import { SideBySide } from "@/components/os/side-by-side"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listChats } from "@/lib/chat/conversation"

export const dynamic = "force-dynamic"

/** Several of the company's chats at once. Which ones is this window's own business (localStorage), so the page only
 *  supplies their names. In the sidebar in advanced mode. */
export default async function SideBySidePage({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  const agent = (await getEffectiveAgents()).find((a) => a.id === companyId)
  if (!agent) notFound()
  const chats = await listChats(agent.id, {}, 50, false, true)
  return <SideBySide key={agent.id} companyId={agent.id} chats={chats.map(({ chatId, title }) => ({ chatId, title }))} />
}
