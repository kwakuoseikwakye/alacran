"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { ImportDialog } from "@/components/os/import/import-dialog"
import { ColorPicker } from "@/components/os/departments/color-picker"
import { retryBotCommit, setBotReadAloud, setBotSkill, setBotTool, updateBot } from "@/lib/bots/actions"
import { SOUL_MAX_CHARS } from "@/lib/bots/types"
import type { AgentChoices } from "@/lib/bots/agent-choice"
import type { AiExecutorId } from "@/lib/ai-executors"
import type { SkillChoice } from "@/lib/bots/skills"
import type { ConnectedTool } from "@/lib/tools/connected"

export const SOUL_HINT = "You can edit this freely. If the bot ever suggests changing its own instructions, that goes to Approvals first."

type ActionResult = { ok: true; retry?: true; message?: string } | { ok: false; message: string }
export type Outcome = { kind: "saved" } | { kind: "local"; message: string } | { kind: "error"; message: string }

export const asOutcome = (res: ActionResult): Outcome =>
  !res.ok ? { kind: "error", message: res.message } : res.retry ? { kind: "local", message: res.message ?? "Saved locally." } : { kind: "saved" }

const capMessage = `That's longer than ${SOUL_MAX_CHARS.toLocaleString("en-US")} characters. Shorten it to save.`

type Draft = { name: string; color: string; soul: string }

export async function saveInstructions(
  update: (companyId: string, slug: string, input: Draft) => Promise<ActionResult>,
  companyId: string,
  slug: string,
  draft: Draft,
): Promise<Outcome> {
  if (draft.soul.length > SOUL_MAX_CHARS) return { kind: "error", message: capMessage }
  return asOutcome(await update(companyId, slug, draft))
}

/** What a save came to: "Saved", a refusal, or "saved here but not in history" with a retry. */
export function OutcomeLine({ outcome, companyId, slug, onDone }: { outcome: Outcome | null; companyId: string; slug: string; onDone?: () => void }) {
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<string | null>(null)
  if (!outcome) return null
  if (outcome.kind === "saved") return <span role="status" className="text-sm text-muted-foreground">Saved</span>
  if (outcome.kind === "error") return <p role="alert" className="text-sm text-destructive">{outcome.message}</p>
  return (
    <div role="status" className="grid gap-2 text-sm">
      <p>Saved on this computer, but not to the company&apos;s history yet.</p>
      {retryError ? <p className="text-destructive">{retryError}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true)
            const res = await retryBotCommit(companyId, slug)
            setRetrying(false)
            if (res.ok) onDone?.()
            else setRetryError(res.message)
          }}
        >
          {retrying ? "Saving…" : "Try saving to history again"}
        </Button>
        {onDone ? <Button type="button" size="sm" variant="outline" onClick={onDone}>Continue</Button> : null}
      </div>
    </div>
  )
}

export function InstructionsForm({ companyId, slug, initial, shownAs }: { companyId: string; slug: string; initial: Draft; shownAs?: string }) {
  const router = useRouter()
  const [draft, setDraft] = useState(initial)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [pending, start] = useTransition()
  const over = draft.soul.length > SOUL_MAX_CHARS
  const dirty = draft.name !== initial.name || draft.color !== initial.color || draft.soul !== initial.soul
  const edit = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }))
    setOutcome(null)
  }

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const res = await saveInstructions(updateBot, companyId, slug, draft)
          setOutcome(res)
          if (res.kind !== "error") router.refresh()
        })
      }}
    >
      <label className="grid gap-1 text-sm">
        <span className="font-medium">Name</span>
        <Input value={draft.name} onChange={(e) => edit({ name: e.target.value })} maxLength={40} required />
        {shownAs ? <span className="text-xs text-muted-foreground">Shown as {shownAs}, the name you gave your assistant in Preferences.</span> : null}
      </label>
      <div className="grid gap-2 text-sm">
        <span id="bot-color-label" className="font-medium">Colour</span>
        <ColorPicker value={draft.color} onChange={(color) => edit({ color })} name="bot-color" labelledBy="bot-color-label" />
      </div>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">How this bot should work</span>
        <span className="text-muted-foreground">It always knows the company memory too.</span>
        <Textarea value={draft.soul} onChange={(e) => edit({ soul: e.target.value })} rows={10} aria-invalid={over || undefined} aria-describedby="bot-soul-count bot-soul-hint" />
        <span id="bot-soul-count" className={`text-xs ${over ? "text-destructive" : "text-muted-foreground"}`}>
          {draft.soul.length.toLocaleString("en-US")} / {SOUL_MAX_CHARS.toLocaleString("en-US")}
          {over ? ` — ${capMessage}` : ""}
        </span>
        <span id="bot-soul-hint" className="text-xs text-muted-foreground">{SOUL_HINT}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || over || !dirty}>{pending ? "Saving…" : "Save"}</Button>
        {dirty && !pending ? <span className="text-sm text-muted-foreground">Unsaved changes</span> : null}
        <OutcomeLine outcome={outcome} companyId={companyId} slug={slug} onDone={() => setOutcome({ kind: "saved" })} />
      </div>
    </form>
  )
}

export function AgentPicker({ companyId, slug, choices }: { companyId: string; slug: string; choices: AgentChoices }) {
  const router = useRouter()
  const [saved, setSaved] = useState(choices.selected)
  const [choice, setChoice] = useState(choices.selected)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [pending, start] = useTransition()
  const options: Array<{ id: AiExecutorId | "default"; label: string; note?: string | null }> = [
    { id: "default", label: `Use the company default (${choices.defaultLabel})`, note: choices.defaultNote },
    ...choices.eligible,
  ]

  // Native radios (arrow keys move the choice); Save applies it, so trying options never writes history.
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!choice) return
        start(async () => {
          const res = asOutcome(await updateBot(companyId, slug, { agent: choice === "default" ? null : choice }))
          setOutcome(res)
          if (res.kind !== "error") {
            setSaved(choice)
            router.refresh()
          }
        })
      }}
    >
      {choices.note ? <p role="status" className="text-sm">{choices.note}</p> : null}
      <fieldset className="grid gap-2" disabled={pending}>
        <legend className="mb-2 text-sm font-medium">AI for this bot</legend>
        <div className="ai-tiles">
          {options.map((o) => {
            const on = o.id === choice
            return (
              <label key={o.id} className="ai-tile cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2" data-on={on ? "" : undefined}>
                <input type="radio" name="bot-agent" value={o.id} checked={on} onChange={() => { setChoice(o.id); setOutcome(null) }} className="sr-only" />
                <span className="ai-tile-name">{o.label}</span>
                {o.note ? <span className="ai-tile-status">{o.note}</span> : null}
                {on ? <Check className="ai-tile-check" aria-hidden /> : null}
              </label>
            )
          })}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || !choice || choice === saved}>{pending ? "Saving…" : "Save"}</Button>
        {choice && choice !== saved && !pending ? <span className="text-sm text-muted-foreground">Unsaved changes</span> : null}
        <OutcomeLine outcome={outcome} companyId={companyId} slug={slug} onDone={() => setOutcome({ kind: "saved" })} />
      </div>
      {choices.others.length ? (
        <section className="grid gap-2 text-sm">
          <h3 className="font-medium">Add another agent</h3>
          <ul className="grid gap-1">
            {choices.others.map((o) => (
              <li key={o.id}>
                <span className="font-medium">{o.label}</span> — <span className="text-muted-foreground">{o.reason}</span>
                {o.link ? <> <a className="underline underline-offset-2" href={o.link} target="_blank" rel="noreferrer">How to install {o.label}</a></> : null}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            Set agents up in <Link className="underline underline-offset-2" href="/system/connectors">Connected tools</Link>.
          </p>
        </section>
      ) : null}
    </form>
  )
}

export const SKILLS_HINT = "Switch on the skills this bot should know about. It reads a skill when a question needs it."
export const MANAGED_MARK = "Included with Alacrán"

function SkillRow({ skill, on, disabled, onToggle }: { skill: SkillChoice; on: boolean; disabled: boolean; onToggle?: (on: boolean) => void }) {
  const id = `bot-skill-${skill.name}`
  return (
    <li className="flex items-start justify-between gap-4 rounded-md border border-os-border px-3 py-2">
      <label htmlFor={id} className="grid min-w-0 gap-0.5 text-sm">
        <span className="font-medium">
          {skill.name}
          {skill.managed ? <span className="ml-2 text-xs font-normal text-muted-foreground">{MANAGED_MARK}</span> : null}
        </span>
        {skill.missing ? (
          <span className="text-muted-foreground">Not in this company any more.</span>
        ) : skill.description ? (
          <span className="text-muted-foreground">{skill.description}</span>
        ) : null}
      </label>
      {onToggle ? <Switch id={id} checked={on} disabled={disabled} onCheckedChange={onToggle} /> : <span className="text-sm text-muted-foreground">{on ? "On" : "Off"}</span>}
    </li>
  )
}

/** The Skills tab (Ruling 5). Read-only when `editable` is false: an external company is never written to. */
export function SkillsPanel({
  companyId,
  slug,
  company,
  library,
  enabled,
  editable,
}: {
  companyId: string
  slug: string
  company: SkillChoice[]
  library: SkillChoice[]
  enabled: string[]
  editable: boolean
}) {
  const router = useRouter()
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [importing, setImporting] = useState(false)
  const [pending, start] = useTransition()
  const on = new Set(enabled)
  const toggle = editable
    ? (name: string) => (next: boolean) =>
        start(async () => {
          const res = asOutcome(await setBotSkill(companyId, slug, name, next))
          setOutcome(res)
          if (res.kind !== "error") router.refresh()
        })
    : undefined

  if (!editable) {
    const listed = company.filter((s) => on.has(s.name))
    return listed.length ? (
      <ul className="grid gap-2">{listed.map((s) => <SkillRow key={s.name} skill={s} on disabled />)}</ul>
    ) : (
      <p className="text-sm">No skills switched on for this bot.</p>
    )
  }

  return (
    <div className="grid gap-6">
      <p className="text-sm text-muted-foreground">{SKILLS_HINT}</p>
      <section className="grid gap-2">
        <h3 className="text-sm font-medium">This company&apos;s skills</h3>
        {company.length ? (
          <ul className="grid gap-2">{company.map((s) => <SkillRow key={s.name} skill={s} on={on.has(s.name)} disabled={pending} onToggle={toggle?.(s.name)} />)}</ul>
        ) : (
          <p className="text-sm text-muted-foreground">This company has no skills yet.</p>
        )}
      </section>
      {library.length ? (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">Imported to Alacrán</h3>
          <p className="text-sm text-muted-foreground">Switching one on adds it to this company.</p>
          <ul className="grid gap-2">{library.map((s) => <SkillRow key={s.name} skill={s} on={on.has(s.name)} disabled={pending} onToggle={toggle?.(s.name)} />)}</ul>
        </section>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" onClick={() => setImporting(true)}>Bring in skills from this computer</Button>
        {pending ? <span role="status" className="text-sm text-muted-foreground">Saving…</span> : null}
        <OutcomeLine outcome={outcome} companyId={companyId} slug={slug} onDone={() => { setOutcome({ kind: "saved" }); router.refresh() }} />
      </div>
      {/* Mounted only while open: the dialog scans this Mac when it mounts. */}
      {importing ? (
        <ImportDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setImporting(false)
              router.refresh()
            }
          }}
          onImported={() => router.refresh()}
        />
      ) : null}
    </div>
  )
}

export type ReadAloudChoice = "default" | "on" | "off"
export const readAloudChoice = (v: boolean | undefined): ReadAloudChoice => (v === undefined ? "default" : v ? "on" : "off")

/** The bot's own read-aloud choice; "default" follows Preferences, whose current state the first label names. */
export function VoicePanel({ companyId, slug, initial, preferencesOn }: { companyId: string; slug: string; initial: boolean | undefined; preferencesOn: boolean }) {
  const router = useRouter()
  const [saved, setSaved] = useState<ReadAloudChoice>(readAloudChoice(initial))
  const [choice, setChoice] = useState<ReadAloudChoice>(saved)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [pending, start] = useTransition()
  const options: Array<{ id: ReadAloudChoice; label: string }> = [
    { id: "default", label: `Use my Preferences setting (currently ${preferencesOn ? "on" : "off"})` },
    { id: "on", label: "Always read replies aloud" },
    { id: "off", label: "Never read replies aloud" },
  ]
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        start(async () => {
          const res = asOutcome(await setBotReadAloud(companyId, slug, choice === "default" ? null : choice === "on"))
          setOutcome(res)
          if (res.kind !== "error") {
            setSaved(choice)
            router.refresh()
          }
        })
      }}
    >
      <fieldset className="grid gap-2" disabled={pending}>
        <legend className="mb-2 text-sm font-medium">Reading replies aloud</legend>
        {options.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="radio" name="bot-read-aloud" value={o.id} checked={o.id === choice} onChange={() => { setChoice(o.id); setOutcome(null) }} />
            {o.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || choice === saved}>{pending ? "Saving…" : "Save"}</Button>
        {choice !== saved && !pending ? <span className="text-sm text-muted-foreground">Unsaved changes</span> : null}
        <OutcomeLine outcome={outcome} companyId={companyId} slug={slug} onDone={() => setOutcome({ kind: "saved" })} />
      </div>
    </form>
  )
}


export const TERMINAL_ONLY_NOTE = "This bot’s AI can’t use connected tools in chat yet. Tools work from Terminal only."

/** What a tool's row says under its name. Pure, so it is testable without a DOM. */
export function toolRowState(tool: ConnectedTool | undefined, canUseInChat: boolean): { note: string; stale: boolean } {
  if (!tool) return { note: "No longer connected. It is ignored in chat.", stale: true }
  if (tool.inChat === "custom") return { note: "Custom tool: it can’t read in chat yet; actions it drafts wait in Approvals.", stale: false }
  if (!canUseInChat) return { note: TERMINAL_ONLY_NOTE, stale: false }
  return { note: `Reads in chat: ${tool.readTools.length} tools · Anything that sends or changes waits in Approvals`, stale: false }
}

/** One toggle per connected tool, plus a Remove for a grant whose tool has gone. Each switch saves at once. */
export function ToolsPanel({ companyId, slug, tools, granted, canUseInChat, editable }: { companyId: string; slug: string; tools: ConnectedTool[]; granted: string[]; canUseInChat: boolean; editable: boolean }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const stale = granted.filter((id) => !tools.some((t) => t.id === id))
  const rows = [...tools.map((t) => ({ id: t.id, tool: t as ConnectedTool | undefined })), ...stale.map((id) => ({ id, tool: undefined }))]
  const set = (id: string, on: boolean) =>
    start(async () => {
      const res = await setBotTool(companyId, slug, id, on)
      setError(res.ok ? null : res.message)
      if (res.ok) router.refresh()
    })
  if (!rows.length) return <p className="text-sm">No connected tools yet. Add one under Connectors, then give it to this bot here.</p>
  return (
    <div className="grid gap-3">
      <ul className="grid gap-2">
        {rows.map(({ id, tool }) => {
          const state = toolRowState(tool, canUseInChat)
          return (
            <li key={id} className="flex items-center justify-between gap-3 rounded-md border border-os-border p-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{tool?.label ?? id}</p>
                <p className="text-muted-foreground">{state.note}</p>
              </div>
              {state.stale ? (
                <Button type="button" variant="outline" disabled={pending || !editable} onClick={() => set(id, false)}>Remove</Button>
              ) : (
                <Switch checked={granted.includes(id)} disabled={pending || !editable} aria-label={`Give this bot ${tool?.label ?? id}`} onCheckedChange={(on) => set(id, on)} />
              )}
            </li>
          )
        })}
      </ul>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  )
}
