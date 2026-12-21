"use client"

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { Bot, Check, ChevronDown, ChevronLeft, ChevronRight, Lightbulb, Sparkles } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { BrandIcon } from "@/components/brand-icon"
import { TOOL_BRAND } from "@/components/connect-panel"
import { getAiExecutor } from "@/lib/ai-executors"
import { FINISH_SETUP, NOT_READY_TEXT, type Readiness } from "@/lib/executor-readiness"
import { hasReset, LIMIT_LABEL, LIMIT_STATUS_TEXT, percentLeft, type LimitWindow } from "@/lib/chat/ai-limits"
import { getAgentUsage } from "@/lib/chat/agent-usage-action"
import { getAiReadiness } from "@/lib/ai-readiness"
import { saveChatSelection } from "@/lib/chat-engine/selection-actions"
import type { AgentCatalog, ModelOption } from "@/lib/chat-engine/catalog"
import { splitEffort } from "@/lib/chat-engine/efforts"
import { DEFAULT_LEVEL, type Level, type Selection } from "@/lib/chat-engine/types"
import type { ChatRef } from "@/lib/chat/conversation"
import { Tip } from "@/components/os/tip"

/**
 * The chat's agent, model and effort picker, in the message box beside Send (it sat top right until 2026-12-21). It replaced the AI chip's menu (v267): the
 * chat's choice is its own (`<chat>.meta.json`, or the company's chat default), never the company's AI for jobs and
 * routines, so switching that is no longer the chip's to do. Ships in both modes, with the chat (AGENTS.md's
 * both-modes exception), and carries the old menu's readiness dot, "% left", not-ready line and usage.
 *
 * The page shares one open/busy state between the picker and the chat below it (Switch AI on a failure opens this
 * menu; a running answer locks it). The provider renders no element, so the chat stays a direct child of `<main>`.
 */
type MenuState = {
  busy: boolean
  setBusy: (busy: boolean) => void
  open: boolean
  setOpen: (open: boolean) => void
  /** A new chat's id, made once and shared: the picker can save "only this chat" before the first send. */
  newChatId: () => string
  /** The agents, the company's default and this chat's choice, once loaded: the picker, the level pill and each
   *  answer's "Answered by" line read the same copy. Absent where nothing loads them (tests, a bare context). */
  loaded?: Loaded
  setLoaded?: (update: (d: Loaded) => Loaded) => void
}
export const AiMenuContext = createContext<MenuState | null>(null)

export type Loaded = { agents: PickerAgent[]; companyDefault: Selection | null; selection: Selection | null; source: "chat" | "company" | "fallback" | null }
const NOTHING_LOADED: Loaded = { agents: [], companyDefault: null, selection: null, source: null }

/**
 * Keyed by chat on the page, so a new chat's id never outlives it. Reads the picker's data from
 * POST /api/chat-agents once on mount (which runs the agent's `initialize`, cached for an hour, never a model call).
 */
export function AiMenuProvider({ companyId, chatId, children }: { companyId: string; chatId: string; children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<Loaded>(NOTHING_LOADED)
  const idRef = useRef<string | null>(null)
  const newChatId = () => (idRef.current ??= crypto.randomUUID())
  // Strict Mode mounts twice: the probe it may start is cached and shared, but one request is all it needs.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void fetch("/api/chat-agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, ...(chatId === "new" ? {} : { chatId }) }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: (Loaded & { ok?: boolean }) | null) => {
        if (body?.ok) setLoaded({ agents: body.agents, companyDefault: body.companyDefault, selection: body.selection, source: body.source })
      })
      .catch(() => {})
  }, [companyId, chatId])
  return <AiMenuContext.Provider value={{ busy, setBusy, open, setOpen, newChatId, loaded, setLoaded }}>{children}</AiMenuContext.Provider>
}

/** Rendered by the chat (a component, not a hook in CompanyChat): tells the picker an answer is being written. Renders nothing. */
export function AiMenuBusy({ busy }: { busy: boolean }) {
  const setBusy = useContext(AiMenuContext)?.setBusy
  useEffect(() => {
    if (!setBusy) return
    setBusy(busy)
    return () => setBusy(false)
  }, [setBusy, busy])
  return null
}

/** A failure's "Switch AI": opens the picker where the page has one, otherwise goes to the company profile's AI. */
export function SwitchAiAction({ href }: { href: string }) {
  const menu = useContext(AiMenuContext)
  return <SwitchAiView href={href} open={menu ? () => menu.setOpen(true) : undefined} />
}

export function SwitchAiView({ href, open }: { href: string; open?: () => void }) {
  return open ? (
    <button type="button" onClick={open}>
      Switch AI
    </button>
  ) : (
    <Link href={href}>Switch AI</Link>
  )
}

export const EFFORT_LABEL: Record<string, string> = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "X-High", max: "Max" }
const effortLabel = (effort: string | undefined) => (effort ? (EFFORT_LABEL[effort] ?? effort) : "")
export const BUSY_TIP = "Wait for the answer to finish"
export const PICKER_TIP = "Choose which AI answers, its model, and how hard it thinks"
export const SCOPE_HINT = {
  chat: "This chat only. It keeps this model when the company's default changes.",
  "chat+company": "This chat and the company's default. New chats start with it.",
} as const
type Scope = keyof typeof SCOPE_HINT
export type PickerAgent = AgentCatalog & { levels: Level[] }
type PickerChoice = { selection: Selection | null; how: Scope | "default" }

const DEFAULT_EFFORT = "high"
/** The effort a model runs at when picked: the current one if it has it, else High, else its first. */
const effortFor = (model: ModelOption, current: string | undefined) =>
  current && model.efforts.includes(current) ? current : model.efforts.includes(DEFAULT_EFFORT) ? DEFAULT_EFFORT : model.efforts[0]
const modelOf = (agents: PickerAgent[], s: Selection) => agents.find((a) => a.agentId === s.agentId)?.models.find((m) => m.id === s.model)
/** "Opus 5.5 · High": the model's label and the effort's, or the model alone. */
export function selectionLabel(agents: PickerAgent[], s: Selection): string {
  const model = modelOf(agents, s)?.label ?? s.model
  return s.effort ? `${model} · ${effortLabel(s.effort)}` : model
}
const agentLabel = (agents: PickerAgent[], id: string) => agents.find((a) => a.agentId === id)?.label ?? getAiExecutor(id).label
const markOf = (agentId: string) => TOOL_BRAND[agentId as keyof typeof TOOL_BRAND]

export type AgentPickerProps = {
  /** `chatId` is "new" until the first send. */
  chat: ChatRef
  /** Null until the agents load, or when none is installed: the trigger then reads `fallbackLabel`. */
  selection: Selection | null
  companyDefault: Selection | null
  /** The chat has no choice of its own, so it follows the company's default. */
  followsDefault: boolean
  agents: PickerAgent[]
  busy: boolean
  /** Applied the moment the person picks; may return an undo, called if the save then fails. */
  onChange: (s: Selection, how: Scope | "default") => void | (() => void)
  fallbackLabel: string
  ready?: Readiness
  limits?: LimitWindow[]
  /** "N% left" on the trigger. */
  left?: number | null
}

export function AgentPicker(p: AgentPickerProps) {
  const shared = useContext(AiMenuContext)
  const [ownOpen, setOwnOpen] = useState(false)
  const open = (shared ? shared.open : ownOpen) && !p.busy
  const setOpen = shared ? shared.setOpen : setOwnOpen
  const [scope, setScope] = useState<Scope>("chat")
  const [viewing, setViewing] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [readiness, setReadiness] = useState<Record<string, Readiness>>({})
  const [now, setNow] = useState<Date | null>(null)
  const [page, setPage] = useState<{ at: PickerPage; back: boolean }>({ at: "main", back: false })

  // Opening reads every AI's readiness (memoized probes) and the time the "Resets" and "as of" lines compare with.
  useEffect(() => {
    if (!open) return
    let live = true
    setNow(new Date())
    setMessage(null)
    // Every open starts on the summary, about the chat's own agent.
    setPage({ at: "main", back: false })
    setViewing(null)
    void getAiReadiness()
      .then((r) => live && setReadiness(r))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open])

  const choose = async ({ selection, how }: PickerChoice) => {
    const chatId = p.chat.chatId === "new" ? (shared?.newChatId() ?? crypto.randomUUID()) : p.chat.chatId
    // Shown at once, saved behind it, undone if the save fails: the chip used to wait a round trip (2026-12-14).
    const next = how === "default" ? p.companyDefault : selection
    const undo = next ? p.onChange(next, how) : undefined
    setPending(true)
    const result = await saveChatSelection({ companyId: p.chat.companyId, chatId }, selection, how).catch(() => ({ ok: false as const, message: "Couldn't save that choice, so nothing changed. Try again." }))
    setPending(false)
    if (!result.ok) {
      undo?.()
      return setMessage(result.message)
    }
    setMessage(null)
  }

  const agentId = p.selection?.agentId ?? p.agents[0]?.agentId ?? "claude-code"
  const label = p.selection ? selectionLabel(p.agents, p.selection) : p.fallbackLabel
  const modelName = p.selection ? (modelOf(p.agents, p.selection)?.label ?? p.selection.model) : p.fallbackLabel
  // Every chat agent's own usage reading, so Codex and Antigravity get the same bars and "% left" as Claude Code
  // (owner, 2026-12-18). The page hands over Claude Code's at render; the rest load here, again on every open.
  const source = getAiExecutor(agentId).chatUsageSource
  const [usage, setUsage] = useState<{ key: string; limits: LimitWindow[] } | null>(null)
  const usageKey = `${agentId}\u0000${modelName}`
  useEffect(() => {
    if (!source) return
    let live = true
    void getAgentUsage(agentId, modelName)
      .then((limits) => live && setUsage({ key: usageKey, limits }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [source, agentId, modelName, usageKey, open])
  const fromPage = agentId === "claude-code" ? (p.limits ?? []) : []
  const limits = source ? (usage?.key === usageKey ? usage.limits : fromPage) : []
  const left = !source ? null : usage?.key === usageKey ? percentLeft(limits, new Date(), source === "agy-usage") : agentId === "claude-code" ? (p.left ?? null) : null
  const mark = markOf(agentId)
  const summary = [agentLabel(p.agents, agentId), p.selection ? label : null, left !== null ? `${left}% left` : null].filter(Boolean).join(", ")
  const ready = readiness[agentId] ?? p.ready

  return (
    <DropdownMenu.Root open={open} onOpenChange={(o) => setOpen(p.busy ? false : o)}>
      <Tip text={p.busy ? BUSY_TIP : PICKER_TIP}>
        <DropdownMenu.Trigger asChild>
          {/* aria-disabled, not disabled: the busy tooltip still shows and the trigger keeps its place in the tab order. */}
          <button type="button" className="ai-chip-btn agent-picker-trigger" aria-label={summary} aria-disabled={p.busy || undefined}>
            {p.ready ? <span className="ai-chip-dot" data-state={p.ready} aria-hidden /> : null}
            {mark ? <BrandIcon id={mark} className="agent-picker-mark" /> : null}
            <span className="agent-picker-label">
              {modelName}
              {p.selection?.effort ? <span className="agent-picker-label-effort">{` · ${effortLabel(p.selection.effort)}`}</span> : null}
            </span>
            {left !== null ? <span className="ai-chip-left">{left}% left</span> : null}
            <ChevronDown aria-hidden />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <AgentPickerContent
          agents={p.agents}
          viewing={viewing ?? agentId}
          selection={p.selection}
          companyDefault={p.companyDefault}
          followsDefault={p.followsDefault}
          scope={scope}
          pending={pending}
          message={message}
          ready={ready}
          limits={limits}
          now={now}
          page={page.at}
          back={page.back}
          onPage={(at) => setPage({ at, back: at === "main" })}
          onView={setViewing}
          onScope={setScope}
          onPick={(pick) => void choose(pick)}
        />
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
/** Keeps the menu open on a pick, so the result (or the refusal) shows where the person is looking. */
const keepOpen = (e: Event) => e.preventDefault()

/** One line under the Thinking control for each effort the agents report; an effort not listed shows none. */
export const EFFORT_HINT: Record<string, string> = {
  minimal: "Fastest, for the simplest asks.",
  low: "Quick answers for simple questions.",
  medium: "Balanced, for everyday work.",
  high: "Thinks it through. A good default.",
  xhigh: "Very careful, for tricky multi-step work. Slower still.",
  max: "As careful as it gets. Slowest, and uses the most.",
}
/** The two windows the AI row shows as small bars, as the reference does: what is left of each. */
const BAR_LABEL: Partial<Record<LimitWindow["type"], string>> = { five_hour: "5h", seven_day: "Week", thirty_day: "Month" }

/** The menu has three pages: the summary, the AI list and the model list. Each list slides in from the right. */
export type PickerPage = "main" | "ai" | "model"

export type AgentPickerContentProps = {
  agents: PickerAgent[]
  /** The agent whose models are listed. */
  viewing: string
  selection: Selection | null
  companyDefault: Selection | null
  followsDefault: boolean
  scope: Scope
  pending: boolean
  message: string | null
  ready?: Readiness
  limits: LimitWindow[]
  now: Date | null
  /** Which page shows; the summary when absent. `back` says the summary was reached with Back, so it slides from the left. */
  page?: PickerPage
  back?: boolean
  onPage?: (page: PickerPage) => void
  onView: (agentId: string) => void
  onScope: (scope: Scope) => void
  onPick: (pick: PickerChoice) => void
}

/** What the menu shows: presentational, so a test renders it without a portal. */
export function AgentPickerContent(p: AgentPickerContentProps) {
  const page = p.page ?? "main"
  const go = (next: PickerPage) => (e: Event) => (keepOpen(e), p.onPage?.(next))
  // The summary is about what the chat uses; the model page lists the agent being looked at.
  const chosen = p.agents.find((a) => a.agentId === p.selection?.agentId) ?? p.agents[0]
  const agent = page === "model" ? (p.agents.find((a) => a.agentId === p.viewing) ?? chosen) : chosen
  const current = p.selection && agent && p.selection.agentId === agent.agentId ? p.selection : null
  const model = current ? agent?.models.find((m) => m.id === current.model) : undefined
  const executor = getAiExecutor(chosen?.agentId ?? "claude-code")
  const level = (a: PickerAgent): Level =>
    p.selection && a.levels.includes(p.selection.level) ? p.selection.level : a.levels.includes(DEFAULT_LEVEL) ? DEFAULT_LEVEL : "ask"
  const pickModel = (m: ModelOption) => p.onPick({ selection: { agentId: agent!.agentId, model: m.id, ...(effortFor(m, p.selection?.effort) ? { effort: effortFor(m, p.selection?.effort) } : {}), level: level(agent!) }, how: p.scope })
  const mark = chosen ? markOf(chosen.agentId) : undefined
  const bars = p.limits.flatMap((w) => {
    const name = BAR_LABEL[w.type]
    if (!name || w.utilization === undefined || (p.now !== null && hasReset(w, p.now))) return []
    const left = 1 - w.utilization
    return [
      <span key={w.type} className="agent-picker-bar">
        {name}
        <meter min={0} max={1} low={0.2} high={0.5} optimum={1} value={left} aria-label={`${LIMIT_LABEL[w.type]}: ${Math.round(left * 100)}% left`} />
      </span>,
    ]
  })
  const back = (title: string, extra?: ReactNode) => (
    <DropdownMenu.Item className="agent-picker-back" onSelect={go("main")}>
      <ChevronLeft aria-hidden />
      <span className="agent-picker-back-title">{title}</span>
      {extra}
    </DropdownMenu.Item>
  )

  const summary = agent ? (
    <>
      <DropdownMenu.Item className="agent-picker-row" onSelect={go("ai")}>
        {/* The name follows, so the mark is decoration here. */}
        <span aria-hidden className="agent-picker-row-icon">{mark ? <BrandIcon id={mark} /> : <Bot />}</span>
        <span className="agent-picker-row-label">AI</span>
        <span className="agent-picker-row-value">{chosen.label}</span>
        {bars.length ? <span className="agent-picker-bars">{bars}</span> : null}
        <ChevronRight aria-hidden className="agent-picker-row-chevron" />
      </DropdownMenu.Item>
      <DropdownMenu.Item className="agent-picker-row" onSelect={(e) => (p.onView(chosen.agentId), go("model")(e))}>
        <span aria-hidden className="agent-picker-row-icon"><Sparkles /></span>
        <span className="agent-picker-row-label">Model</span>
        <span className="agent-picker-row-value">{model?.label ?? (p.selection ? p.selection.model : "Choose")}</span>
        <ChevronRight aria-hidden className="agent-picker-row-chevron" />
      </DropdownMenu.Item>
      {current && model && model.efforts.length > 0 ? (
        <>
          <DropdownMenu.Separator className="glass-menu-separator" />
          <DropdownMenu.Label className="agent-picker-thinking">
            <Lightbulb aria-hidden />
            Thinking
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup
            value={current.effort ?? ""}
            onValueChange={(effort) => p.onPick({ selection: { ...current, effort }, how: p.scope })}
            className="agent-picker-efforts"
            aria-label="Thinking"
          >
            {model.efforts.map((e) => (
              <DropdownMenu.RadioItem key={e} value={e} disabled={p.pending} onSelect={keepOpen} className="agent-picker-effort">
                {effortLabel(e)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          {current.effort && EFFORT_HINT[current.effort] ? <p className="agent-picker-effort-hint">{EFFORT_HINT[current.effort]}</p> : null}
        </>
      ) : null}
    </>
  ) : (
    <p className="ai-menu-note">No AI agent is ready to answer here yet.</p>
  )

  const aiPage = (
    <>
      {back("AI")}
      <DropdownMenu.RadioGroup value={chosen?.agentId ?? ""} aria-label="AI agents">
        {p.agents.map((a) => {
          const m = markOf(a.agentId)
          return (
            // Named, not a bare mark: an agent with no mark once showed as a lone letter (owner, 2026-12-14).
            <DropdownMenu.RadioItem key={a.agentId} value={a.agentId} className="glass-menu-item ai-menu-item" onSelect={(e) => (p.onView(a.agentId), go("model")(e))}>
              {/* Always there, empty for an agent with no mark, so every name lines up. */}
              <span aria-hidden className="agent-picker-mark">{m ? <BrandIcon id={m} /> : null}</span>
              <span className="ai-menu-name">{a.label}</span>
              {a.agentId === chosen?.agentId ? <Check aria-hidden className="agent-picker-check" /> : null}
            </DropdownMenu.RadioItem>
          )
        })}
      </DropdownMenu.RadioGroup>
      <DropdownMenu.Separator className="glass-menu-separator" />
      <DropdownMenu.Label className="ai-menu-label">Usage</DropdownMenu.Label>
      <div className="ai-menu-usage">
        {executor.chatUsageSource === null ? (
          <p>{executor.label} doesn&apos;t report its usage to Alacrán.</p>
        ) : p.limits.length === 0 ? (
          <p>{executor.chatUsageSource === "agy-usage" ? `${executor.label} hasn't reported its usage yet.` : `Usage shows here after ${executor.label} answers in a chat.`}</p>
        ) : (
          p.limits.map((w) => {
            const reset = p.now !== null && hasReset(w, p.now)
            return (
              <div key={w.type} className="ai-menu-limit">
                <span className="ai-menu-limit-name">{LIMIT_LABEL[w.type]}</span>
                {reset ? (
                  <span>Reset since this reading.</span>
                ) : w.utilization !== undefined ? (
                  <span className="ai-menu-limit-figure">
                    <meter min={0} max={1} value={w.utilization} aria-label={`${LIMIT_LABEL[w.type]} used`} />
                    {Math.round(w.utilization * 100)}% used
                  </span>
                ) : w.status ? (
                  <span>{LIMIT_STATUS_TEXT[w.status]}</span>
                ) : null}
                {w.resetsAt && !reset ? <span className="ai-menu-limit-when">Resets {time(w.resetsAt)}</span> : null}
                <span className="ai-menu-limit-when">as of {time(w.at)}</span>
              </div>
            )
          })
        )}
      </div>
    </>
  )

  const modelPage = agent ? (
    <>
      {back(agent.label, agent.version ? <span className="agent-picker-version">{agent.version}</span> : null)}
      {p.companyDefault ? (
        <DropdownMenu.CheckboxItem checked={p.followsDefault} disabled={p.pending} onSelect={(e) => (keepOpen(e), p.onPick({ selection: null, how: "default" }))} className="glass-menu-item ai-menu-item">
          <span className="ai-menu-name">Use the company&apos;s default</span>
          {p.followsDefault ? <Check aria-hidden className="agent-picker-check" /> : null}
          <span className="agent-picker-sub">
            {agentLabel(p.agents, p.companyDefault.agentId)} · {selectionLabel(p.agents, p.companyDefault)} <span className="agent-picker-default-mark">(company&apos;s model)</span>
          </span>
        </DropdownMenu.CheckboxItem>
      ) : null}
      <DropdownMenu.Label className="ai-menu-label">Suggested</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={current?.model ?? ""} aria-label="Models">
        {agent.models
          .filter((m) => m.suggested)
          .map((m) => (
            <DropdownMenu.RadioItem key={m.id} value={m.id} disabled={p.pending} onSelect={(e) => (keepOpen(e), pickModel(m))} className="glass-menu-item ai-menu-item">
              <span className="ai-menu-name">{m.label}</span>
              {current?.model === m.id ? <Check aria-hidden className="agent-picker-check" /> : null}
            </DropdownMenu.RadioItem>
          ))}
      </DropdownMenu.RadioGroup>
      <DropdownMenu.Separator className="glass-menu-separator" />
      <DropdownMenu.RadioGroup value={p.scope} onValueChange={(v) => p.onScope(v as Scope)} aria-label="Save the choice for">
        <DropdownMenu.RadioItem value="chat" onSelect={keepOpen} className="glass-menu-item ai-menu-item">
          <span className="ai-menu-name">Only this chat</span>
          {p.scope === "chat" ? <Check aria-hidden className="agent-picker-check" /> : null}
        </DropdownMenu.RadioItem>
        <DropdownMenu.RadioItem value="chat+company" onSelect={keepOpen} className="glass-menu-item ai-menu-item">
          <span className="ai-menu-name">This chat + company default</span>
          {p.scope === "chat+company" ? <Check aria-hidden className="agent-picker-check" /> : null}
        </DropdownMenu.RadioItem>
      </DropdownMenu.RadioGroup>
      <p className="ai-menu-note agent-picker-hint">{SCOPE_HINT[p.scope]}</p>
    </>
  ) : null

  return (
    <DropdownMenu.Content className="glass-menu ai-menu agent-picker" align="end" sideOffset={6} collisionPadding={8}>
      <div key={page} className="agent-picker-page" data-page={page} data-back={(page === "main" && p.back) || undefined}>
        {page === "ai" && agent ? aiPage : page === "model" && agent ? modelPage : summary}
      </div>
      {p.ready && p.ready !== "ready" ? (
        <div className="ai-menu-note">
          {NOT_READY_TEXT[p.ready]}{" "}
          <DropdownMenu.Item asChild className="ai-menu-link">
            <Link href="/system/connectors">{FINISH_SETUP}</Link>
          </DropdownMenu.Item>
        </div>
      ) : null}
      {p.message ? (
        <p className="ai-menu-error" role="alert">
          {p.message}
        </p>
      ) : null}
      {page === "ai" || !agent ? (
        <>
          <DropdownMenu.Separator className="glass-menu-separator" />
          <DropdownMenu.Item asChild className="glass-menu-item ai-menu-link">
            <Link href="/system/connectors">AI agents and sign-in</Link>
          </DropdownMenu.Item>
        </>
      ) : null}
    </DropdownMenu.Content>
  )
}

/** The picker as the page places it, reading what the provider loaded; until then the trigger reads `fallbackLabel`. */
export function ChatAgentMenu(props: { companyId: string; chatId: string; fallbackLabel: string; ready?: Readiness; limits: LimitWindow[]; left: number | null }) {
  const menu = useContext(AiMenuContext)
  const data = menu?.loaded ?? NOTHING_LOADED
  return (
    <AgentPicker
      chat={{ companyId: props.companyId, chatId: props.chatId }}
      selection={data.selection}
      companyDefault={data.companyDefault}
      followsDefault={data.source !== "chat"}
      agents={data.agents}
      busy={menu?.busy ?? false}
      fallbackLabel={props.fallbackLabel}
      ready={props.ready}
      limits={props.limits}
      left={props.left}
      onChange={(selection, how) => {
        const before = data
        menu?.setLoaded?.((d) => ({ ...d, selection, source: how === "default" ? "company" : "chat", companyDefault: how === "chat+company" ? selection : d.companyDefault }))
        return () => menu?.setLoaded?.(() => before)
      }}
    />
  )
}

/**
 * "Opus 5.5" for an answer's model, from the loaded catalog; the registry's label, then the id, when it isn't there.
 * An answer from before Codex and Antigravity levels were grouped names a variant (`gpt-6-luna[low]`): its model's label.
 */
export function modelLabel(agents: PickerAgent[], agentId: string, model: string): string {
  const models = agents.find((a) => a.agentId === agentId)?.models
  const found = models?.find((m) => m.id === model) ?? models?.find((m) => m.id === splitEffort(model)?.model)
  return found?.label ?? getAiExecutor(agentId).chatModels?.find((m) => m.id === model)?.label ?? model
}
