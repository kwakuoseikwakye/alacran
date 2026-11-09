import Link from "next/link"
import { notFound } from "next/navigation"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { botDisplayName, listBots, type BotDef } from "@/lib/bots/bots"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { getAiExecutorIdForAgent } from "@/lib/ai-executor-registry"
import { AI_EXECUTORS } from "@/lib/ai-executors"
import { aiExecutorStatusesImpl } from "@/lib/connect/connect-status-impl"
import { botAgentChoices } from "@/lib/bots/agent-choice"
import { botSkillChoices } from "@/lib/bots/skills"
import { listBotTemplates } from "@/lib/bots/templates"
import { AgentPicker, InstructionsForm, SkillsPanel } from "@/components/os/bots/bot-settings"
import { RoutinesPanel } from "@/components/os/bots/routines-panel"
import { isRoutineOn, readRoutineState } from "@/lib/bots/routines"
import { localStamp } from "@/lib/schedules/schedules-impl"
import { DeleteBotDialog } from "@/components/os/bots/delete-bot-dialog"

export const dynamic = "force-dynamic"

const TABS = [
  { id: "instructions", label: "Instructions" },
  { id: "ai", label: "AI" },
  { id: "skills", label: "Skills" },
  { id: "tools", label: "Tools" },
  { id: "routines", label: "Routines" },
  { id: "voice", label: "Voice" },
] as const
type Tab = (typeof TABS)[number]["id"]

const LATER = "You’ll be able to change this in a later update."

/** Phase C stores these and shows them; later phases edit them (Ruling 11). */
function readOnlyValues(bot: BotDef, tab: Exclude<Tab, "instructions" | "ai" | "skills" | "routines">): string[] {
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : null)
  if (tab === "tools") return bot.tools
  return Object.entries(bot.voice).flatMap(([k, v]) => (text(v) === null ? [] : [`${k}: ${text(v)}`]))
}

const EMPTY: Record<Exclude<Tab, "instructions" | "ai" | "skills" | "routines">, string> = {
  tools: "No connected tools given to this bot yet.",
  voice: "Uses the default voice.",
}

/** One bot's settings (Ruling 11): Instructions, AI and Skills work now; the other three are shown read-only. */
export default async function BotSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; botSlug: string }>
  searchParams: Promise<{ tab?: string | string[] }>
}) {
  const { companyId, botSlug } = await params
  const agent = (await getEffectiveAgents()).find((candidate) => candidate.id === companyId)
  if (!agent) notFound()
  const [bots, persona] = await Promise.all([listBots(agent.rootPath), readPersonaForCompany(agent.rootPath).catch(() => null)])
  const bot = bots.find((b) => b.slug === botSlug)
  if (!bot) notFound()

  const { tab: rawTab } = await searchParams
  const tab: Tab = TABS.find((t) => t.id === rawTab)?.id ?? "instructions"
  // Nothing is ever written to a folder the app only opens.
  const editable = agent.kind === "command-set"
  const name = botDisplayName(bot, persona)
  const base = `/c/${encodeURIComponent(agent.id)}/bots/${bot.slug}/settings`
  const defaultId = await getAiExecutorIdForAgent(agent.id)
  // Only a bot saved in the company can be removed, and never the last one.
  const lastBot = bot.implicit || bots.filter((b) => !b.implicit).length <= 1
  // `from:` is only ever looked up by id among the bundled templates and shown as that template's own name.
  const fromName = bot.from ? (await listBotTemplates().catch(() => [])).find((t) => t.id === bot.from)?.name : undefined

  let body: React.ReactNode
  if (tab === "instructions") {
    body = editable ? (
      <>
        <InstructionsForm companyId={agent.id} slug={bot.slug} initial={{ name: bot.name, color: bot.color, soul: bot.soul }} shownAs={name !== bot.name ? name : undefined} />
        <DeleteBotDialog
          companyId={agent.id}
          slug={bot.slug}
          name={name}
          disabledReason={lastBot ? "This is the company’s only bot, so it can’t be removed. Add another bot first." : undefined}
        />
      </>
    ) : (
      <div className="grid gap-3 text-sm">
        <p><span className="font-medium">Name:</span> {name}</p>
        <p className="font-medium">How this bot should work</p>
        <p className="whitespace-pre-wrap text-muted-foreground">{bot.soul || "No instructions yet."}</p>
      </div>
    )
  } else if (tab === "ai") {
    if (editable) {
      const statuses = (await aiExecutorStatusesImpl().catch(() => [])).filter((s) => Object.hasOwn(AI_EXECUTORS, s.id))
      const choices = botAgentChoices({ statuses, agent: bot.agent, retiredAgent: bot.retiredAgent, defaultId })
      body = <AgentPicker companyId={agent.id} slug={bot.slug} choices={choices} />
    } else {
      body = <p className="text-sm">Runs on {bot.agent && AI_EXECUTORS[bot.agent].chatArgs ? AI_EXECUTORS[bot.agent].label : AI_EXECUTORS[defaultId].label}.</p>
    }
  } else if (tab === "skills") {
    const { company, library } = await botSkillChoices(agent, bot.skills)
    body = <SkillsPanel companyId={agent.id} slug={bot.slug} company={company} library={library} enabled={bot.skills} editable={editable} />
  } else if (tab === "routines") {
    const state = await readRoutineState()
    const onIds = bot.routines.filter((r) => isRoutineOn(state, agent.id, bot.slug, r.id)).map((r) => r.id)
    const today = localStamp(new Date()).date
    const tomorrowIds = onIds.filter((id) => {
      const on = state.on[`${agent.id}:${bot.slug}:${id}`]
      return typeof on === "object" && on.skipDate === today
    })
    body = <RoutinesPanel companyId={agent.id} botSlug={bot.slug} routines={bot.routines} onIds={onIds} tomorrowIds={tomorrowIds} skipped={bot.routinesSkipped} editable={editable} />
  } else {
    const values = readOnlyValues(bot, tab)
    body = (
      <div className="grid gap-3 text-sm">
        {values.length ? (
          <ul className="grid gap-1">{values.map((v, i) => <li key={i}>{v}</li>)}</ul>
        ) : (
          <p>{EMPTY[tab]}</p>
        )}
        <p className="text-muted-foreground">{LATER}</p>
      </div>
    )
  }

  return (
    <>
      {/* No a-rise here: a tab switch re-renders this page, and the fade would replay every time. */}
      <header className="dash-topbar">
        <div className="flex items-center gap-3">
          {/* The chat header's glyph, so the bot looks the same in both places. */}
          <span className="home-chat-glyph shrink-0" style={{ borderColor: bot.color, color: bot.color }} aria-hidden>
            {(Array.from(name)[0] ?? "?").toUpperCase()}
          </span>
          <div>
            <h1>{name}</h1>
            <p>{fromName ? `${agent.name} · from template ${fromName}` : agent.name}</p>
          </div>
        </div>
      </header>
      <div className="dash-content grid max-w-3xl gap-6">
        {editable ? null : (
          <p role="note" className="text-sm text-muted-foreground">
            Alacrán only opens this folder and doesn’t manage it, so this bot can’t be changed here.
          </p>
        )}
        {/* One row at any width: a phone scrolls the strip sideways rather than wrapping it. */}
        <nav aria-label="Bot settings" className="flex gap-1 overflow-x-auto border-b border-os-border">
          {TABS.map((t) => (
            <Link
              key={t.id}
              href={t.id === "instructions" ? base : `${base}?tab=${t.id}`}
              prefetch={false}
              aria-current={t.id === tab ? "page" : undefined}
              className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm ${t.id === tab ? "border-foreground font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <section aria-label={TABS.find((t) => t.id === tab)!.label}>{body}</section>
      </div>
    </>
  )
}
