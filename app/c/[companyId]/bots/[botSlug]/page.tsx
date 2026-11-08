import { notFound, redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listBots } from "@/lib/bots/bots"
import { listChats } from "@/lib/chat/conversation"

export const dynamic = "force-dynamic"

/** A bot opens on its newest chat, or a new one when it has none (Ruling 6). */
export default async function BotPage({ params }: { params: Promise<{ companyId: string; botSlug: string }> }) {
  const { companyId, botSlug } = await params
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const bot = (await listBots(agent.rootPath)).find((b) => b.slug === botSlug)
  if (!bot) notFound()
  const [newest] = await listChats(agent.id, bot.slug, {}, 1)
  redirect(`/c/${encodeURIComponent(agent.id)}/bots/${bot.slug}/${newest?.chatId ?? "new"}`)
}
