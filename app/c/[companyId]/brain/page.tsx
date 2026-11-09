import os from "node:os"
import { notFound } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { PageHeader } from "@/components/os/dashboard/page-header"
import { BrainDump } from "@/components/os/brain/brain-dump"
import { BrainViewSwitch } from "@/components/os/brain/brain-view-switch"
import { MemoryHealthCard } from "@/components/os/memory-health-card"
import { loadMemoryHealth } from "@/lib/os/memory-health/load"
import { listBots } from "@/lib/bots/bots"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { MemoryMap } from "@/components/os/brain/memory-map"
import { readMemoryGraph } from "@/lib/os/brain/memory-graph-read"
import { MemoryList } from "@/components/os/brain/memory-list"
import { measureAlwaysLoaded, ALWAYS_LOADED_MAX_LINES, ALWAYS_LOADED_MAX_BYTES } from "@/lib/memory/context-budget"
import { listMemoryItems, thisWeek, weekSummary } from "@/lib/os/memory-items"

export const dynamic = "force-dynamic"

function contextWarning(budget: Awaited<ReturnType<typeof measureAlwaysLoaded>>) {
  if (!budget.over) return null
  return (
    <div role="status" className="mb-4 rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
      <p>
        {budget.lines > ALWAYS_LOADED_MAX_LINES
          ? `Your AI reads ${budget.lines} lines from these files before every answer. Keeping it under ${ALWAYS_LOADED_MAX_LINES} makes answers faster and more focused.`
          : `Your AI reads about ${Math.round(budget.bytes / 1024)} KB of text from these files before every answer. Keeping it under ${ALWAYS_LOADED_MAX_BYTES / 1024} KB makes answers faster and more focused.`}
      </p>
      <ul className="mt-2 space-y-1">
        {budget.files.map((f) => (
          <li key={f.path} className="break-all">
            {`${f.path} (${f.lines} lines${f.inParentFolder ? ", outside this company" : ""})`}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * What Alacrán knows. Opens on the memory map of the company's committed
 * content; the plain list is one link away (`?view=list`). Any other `view`
 * value, including the old `map`, shows the map.
 */
export default async function BrainPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string }>
  searchParams: Promise<{ view?: string }>
}) {
  const { companyId } = await params
  const { view } = await searchParams
  const agents = await getEffectiveAgents()
  const agent = agents.find((a) => a.id === companyId)
  if (!agent) notFound()

  const [budget, persona] = await Promise.all([
    measureAlwaysLoaded(agent.rootPath, os.homedir()),
    readPersonaForCompany(agent.rootPath).catch(() => null),
  ])
  const dump = <BrainDump compact companyId={companyId} dictationLocale={persona?.spokenLanguage} />

  if (view !== "list") {
    const graph = await readMemoryGraph(agent.rootPath, agent.name || companyId)
    const [firstBot] = await listBots(agent.rootPath)
    return (
      <div className="dash-content brain-page flex h-[calc(100dvh-52px)] min-h-[560px] flex-col pb-6">
        <PageHeader title="What Alacrán knows" rightWide right={dump} />
        {contextWarning(budget)}
        <BrainViewSwitch companyId={companyId} active="map" />
        <div className="min-h-0 flex-1">
          <MemoryMap companyId={companyId} firstBotSlug={firstBot.slug} graph={graph} />
        </div>
      </div>
    )
  }

  const [items, health] = await Promise.all([listMemoryItems(agent.rootPath), loadMemoryHealth(agent.rootPath)])
  const week = thisWeek(items, new Date())
  const subtext = items.length === 0 ? "Nothing saved yet." : week.length ? `This week: ${weekSummary(week)}` : "Nothing new this week."
  return (
    <div className="dash-content pb-10">
      <PageHeader title="What Alacrán knows" rightWide right={dump} subtext={subtext} />
      {contextWarning(budget)}
      <BrainViewSwitch companyId={companyId} active="list" />
      <MemoryHealthCard companyId={companyId} health={health} />
      <MemoryList items={items} />
    </div>
  )
}
