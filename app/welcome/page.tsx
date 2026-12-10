import os from "node:os"
import { redirect } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { resolveWelcome } from "@/lib/welcome/steps"
import { AgentsScreen, CompanyScreen } from "@/components/os/welcome/welcome-screens"

export const dynamic = "force-dynamic"

type Search = { step?: string | string[] }

/**
 * The first run (Ruling 7): agents, then the company, then its assistant's
 * chat. Only a fresh install sees these screens; an existing user who lands
 * here goes home.
 */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<Search> }) {
  const agents = await getEffectiveAgents()
  const route = resolveWelcome(await searchParams, agents)
  if ("redirect" in route) redirect(route.redirect)
  return (
    <div className="welcome-page dash-content">
      {route.step === 1 ? <AgentsScreen key="1" /> : <CompanyScreen key="2" homeDir={os.homedir()} />}
    </div>
  )
}
