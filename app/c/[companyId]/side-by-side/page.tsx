import { notFound } from "next/navigation"
import { FilesPanel } from "@/components/os/chat/files-panel"
import { SideBySide } from "@/components/os/side-by-side"
import { SkillsPanel } from "@/components/os/skills/skills-panel"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listChats } from "@/lib/chat/conversation"
import { readSkillsPanel } from "@/lib/os/skills/panel"

export const dynamic = "force-dynamic"

/** Several of the company's chats at once. Which ones is this window's own business (localStorage), so the page only
 *  supplies their names. In the sidebar in advanced mode.
 *
 *  `?files=1` and `?skills=1` open the company's files or skills beside all the chats, as on the chat page, and like
 *  there `<main>` stays first in one shape: opening or closing a panel must never reload the frames. */
export default async function SideBySidePage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>
  searchParams: Promise<{ files?: string | string[]; skills?: string | string[] }>
}) {
  const { companyId } = await params
  const agent = (await getEffectiveAgents()).find((a) => a.id === companyId)
  if (!agent) notFound()
  const { files, skills } = await searchParams
  const panel = skills === "1" ? "skills" : files === "1" ? "files" : null
  const [chats, skillsData] = await Promise.all([listChats(agent.id, {}, 50, false, true), panel === "skills" ? readSkillsPanel(agent) : null])
  const beside = { companyRoot: agent.rootPath, companyName: agent.name, closeHref: `/c/${encodeURIComponent(agent.id)}/side-by-side` }
  return (
    <div className="chat-split">
      <SideBySide key={agent.id} companyId={agent.id} companyRoot={agent.rootPath} chats={chats.map(({ chatId, title }) => ({ chatId, title }))} panel={panel} />
      {skillsData ? <SkillsPanel companyId={agent.id} canWrite={agent.kind === "command-set"} {...beside} {...skillsData} /> : panel === "files" ? <FilesPanel {...beside} /> : null}
    </div>
  )
}
