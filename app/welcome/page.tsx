import os from "node:os"
import { redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listBots } from "@/lib/bots/bots"
import { resolveWelcome } from "@/lib/welcome/steps"
import { AgentsScreen, BotScreen, CompanyScreen } from "@/components/os/welcome/welcome-screens"

export const dynamic = "force-dynamic"

type Search = { step?: string | string[]; company?: string | string[] }

/**
 * The first run (Ruling 7): agents, then the company, then its first bot, then
 * the chat. Only a fresh install sees screens 1 and 2; an existing user who
 * lands here goes home.
 */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<Search> }) {
  const agents = await getEffectiveAgents()
  const route = resolveWelcome(await searchParams, agents)
  if ("redirect" in route) redirect(route.redirect)

  if (route.step === 3) {
    // The company's FIRST bot, the one its chat opens on: an adopted folder may
    // carry its own bots/ with no assistant in it. listBots falls back to the
    // implicit Assistant when there are none, which updateBot then writes.
    const bots = await listBots(route.company.rootPath).catch(() => [])
    const first = bots[0]
    return (
      <div className="welcome-page dash-content">
        <BotScreen
          key="3"
          companyId={route.company.id}
          companyName={route.company.name}
          botSlug={first?.slug ?? "assistant"}
          initialName={first?.name ?? "Assistant"}
          takenColors={bots.map((b) => b.color)}
        />
      </div>
    )
  }
  return (
    <div className="welcome-page dash-content">
      {route.step === 1 ? <AgentsScreen key="1" /> : <CompanyScreen key="2" homeDir={os.homedir()} />}
    </div>
  )
}
