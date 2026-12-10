"use client"

import { cloneElement, createContext, isValidElement, useContext, useEffect, useState, type ReactNode, type SyntheticEvent } from "react"
import Link from "next/link"
import { Check, ChevronDown } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import { chatPickerExecutors, getAiExecutor } from "@/lib/ai-executors"
import { FINISH_SETUP, NOT_READY_TEXT, READINESS_TEXT, type Readiness } from "@/lib/executor-readiness"
import { hasReset, LIMIT_LABEL, LIMIT_STATUS_TEXT, type LimitWindow } from "@/lib/chat/ai-limits"
import { setAiExecutor, setChatModel } from "@/lib/set-ai-executor"
import { getAiReadiness } from "@/lib/ai-readiness"

/**
 * The chat's AI chip as a menu: switch the company's AI (the same one setting as the profile's "Your AI"), pick
 * Claude Code's model for the chat, and read the usage Claude Code last printed. Ships in both modes, with the
 * chat (AGENTS.md's both-modes exception).
 *
 * The page shares one open/busy state between the chip and the chat below it (Switch AI on a failure opens this
 * menu; a running answer disables switching). The provider renders no element, so the chat stays a direct child
 * of `<main>`.
 */
type MenuState = { busy: boolean; setBusy: (busy: boolean) => void; open: boolean; setOpen: (open: boolean) => void }
export const AiMenuContext = createContext<MenuState | null>(null)

export function AiMenuProvider({ children }: { children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  return <AiMenuContext.Provider value={{ busy, setBusy, open, setOpen }}>{children}</AiMenuContext.Provider>
}

/** Rendered by the chat (a component, not a hook in CompanyChat): tells the menu an answer is being written. Renders nothing. */
export function AiMenuBusy({ busy }: { busy: boolean }) {
  const setBusy = useContext(AiMenuContext)?.setBusy
  useEffect(() => {
    if (!setBusy) return
    setBusy(busy)
    return () => setBusy(false)
  }, [setBusy, busy])
  return null
}

/** A failure's "Switch AI": opens the chip's menu where the page has one, otherwise goes to the company profile's AI. */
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

/** The chip is an `<a>` to the profile (the no-script way there); in the app it opens the menu and stays in the chat. */
export const stayInChat = (e: SyntheticEvent) => e.preventDefault()

const DEFAULT_MODEL = "default"

type AiMenuProps = {
  companyId: string
  currentId: string
  /** The company's stored chat model, or null for Default. */
  model: string | null
  limits: LimitWindow[]
  /** The current AI's readiness, from the page's memoized status; the others load when the menu opens. */
  ready?: Readiness
  children: ReactNode
}

export function AiMenu({ companyId, currentId, model, limits, ready, children }: AiMenuProps) {
  const shared = useContext(AiMenuContext)
  const [ownOpen, setOwnOpen] = useState(false)
  const open = shared ? shared.open : ownOpen
  const setOpen = shared ? shared.setOpen : setOwnOpen
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<Record<string, Readiness>>({})
  const [now, setNow] = useState<Date | null>(null)

  // Opening reads every AI's readiness (memoized probes) and the time the "Resets" and "as of" lines compare with.
  useEffect(() => {
    if (!open) return
    let live = true
    setNow(new Date())
    setMessage(null)
    void getAiReadiness().then((r) => {
      if (live) setLoaded(r)
    })
    return () => {
      live = false
    }
  }, [open])

  // What the server confirmed, until the page itself catches up. The action revalidates the company's pages, but
  // the router applying a refresh on this page was measured to stall until a later 15-second refresh, about half
  // the time, on the base commit as well (a plain router.refresh(), no menu involved). So the chip and the menu
  // show an answer the server has already accepted instead of waiting for it; on a refusal nothing changes.
  const [seen, setSeen] = useState({ currentId, model })
  const [confirmed, setConfirmed] = useState<{ ai?: string; model?: string | null }>({})
  if (seen.currentId !== currentId || seen.model !== model) {
    setSeen({ currentId, model })
    setConfirmed({})
  }
  const shownId = confirmed.ai ?? currentId
  const shownModel = confirmed.model !== undefined ? confirmed.model : model
  const readiness: Record<string, Readiness | undefined> = { ...(ready ? { [currentId]: ready } : {}), ...loaded }

  const save = async (write: () => Promise<{ ok: true } | { ok: false; message: string }>, next: typeof confirmed) => {
    setPending(true)
    const result = await write().catch(() => ({ ok: false as const, message: "Couldn't switch, so nothing changed. Try again." }))
    setPending(false)
    setMessage(result.ok ? null : result.message)
    if (result.ok) setConfirmed((c) => ({ ...c, ...next }))
  }

  // The chip is the page's own `<a>`; only its contents are redrawn, and only while the page is behind.
  const shownReady = readiness[shownId]
  const chip =
    shownId === currentId || !isValidElement(children)
      ? children
      : cloneElement(
          children,
          undefined,
          shownReady ? <span key="dot" className="ai-chip-dot" data-state={shownReady} aria-hidden /> : null,
          getAiExecutor(shownId).label,
          <ChevronDown key="chevron" aria-hidden />,
        )

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild onClick={stayInChat}>
        {chip}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <AiMenuContent
          currentId={shownId}
          model={shownModel}
          limits={limits}
          readiness={readiness}
          busy={shared?.busy ?? false}
          pending={pending}
          message={message}
          now={now}
          onPickAgent={(id) => (id === shownId ? undefined : void save(() => setAiExecutor(companyId, id), { ai: id }))}
          onPickModel={(id) => void save(() => setChatModel(companyId, id), { model: id })}
        />
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
/** Keeps the menu open on a pick, so the result (or the refusal) shows where the person is looking. */
const keepOpen = (e: Event) => e.preventDefault()

export type AiMenuContentProps = {
  currentId: string
  model: string | null
  limits: LimitWindow[]
  readiness: Record<string, Readiness | undefined>
  /** An answer is being written in this chat. */
  busy: boolean
  pending: boolean
  message: string | null
  now: Date | null
  onPickAgent: (id: string) => void
  onPickModel: (id: string | null) => void
}

/** What the menu shows: presentational, so a test renders it without a portal. */
export function AiMenuContent(p: AiMenuContentProps) {
  const current = getAiExecutor(p.currentId)
  const locked = p.busy || p.pending
  const state = p.readiness[current.id]
  const models = current.chatModels
  const chosen = models?.some((m) => m.id === p.model) ? p.model! : DEFAULT_MODEL
  return (
    <DropdownMenu.Content className="glass-menu ai-menu" align="end" sideOffset={6} collisionPadding={8}>
      {p.busy ? <p className="ai-menu-note">Switches after this answer finishes.</p> : null}
      <DropdownMenu.Label className="ai-menu-label">AI</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={current.id} onValueChange={p.onPickAgent}>
        {chatPickerExecutors(current.id).map((e) => {
          const s = p.readiness[e.id]
          return (
            <DropdownMenu.RadioItem key={e.id} value={e.id} disabled={locked} onSelect={keepOpen} className="glass-menu-item ai-menu-item">
              <span className="ai-menu-name">{e.label}</span>
              {s ? (
                <span className="ai-tile-status ai-menu-state" data-state={s}>
                  {READINESS_TEXT[s]}
                </span>
              ) : null}
              {e.id === current.id ? (
                <span className="ai-menu-current">
                  <Check aria-hidden /> Current
                </span>
              ) : null}
            </DropdownMenu.RadioItem>
          )
        })}
      </DropdownMenu.RadioGroup>
      {state && state !== "ready" ? (
        <div className="ai-menu-note">
          {NOT_READY_TEXT[state]}{" "}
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
      {models ? (
        <>
          <DropdownMenu.Separator className="glass-menu-separator" />
          <DropdownMenu.Label className="ai-menu-label">Model</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={chosen} onValueChange={(id) => p.onPickModel(id === DEFAULT_MODEL ? null : id)}>
            {[{ id: DEFAULT_MODEL, label: "Default" }, ...models].map((m) => (
              <DropdownMenu.RadioItem key={m.id} value={m.id} disabled={locked} onSelect={keepOpen} className="glass-menu-item ai-menu-item">
                <span className="ai-menu-name">{m.label}</span>
                {m.id === chosen ? (
                  <span className="ai-menu-current">
                    <Check aria-hidden /> Current
                  </span>
                ) : null}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </>
      ) : null}
      <DropdownMenu.Separator className="glass-menu-separator" />
      <DropdownMenu.Label className="ai-menu-label">Usage</DropdownMenu.Label>
      <div className="ai-menu-usage">
        {current.chatUsageSource === null ? (
          <p>{current.label} doesn&apos;t report its usage to Alacrán.</p>
        ) : p.limits.length === 0 ? (
          <p>Usage shows here after {current.label} answers in a chat.</p>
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
    </DropdownMenu.Content>
  )
}
