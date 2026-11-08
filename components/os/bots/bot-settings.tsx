"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ColorPicker } from "@/components/os/departments/color-picker"
import { retryBotCommit, updateBot } from "@/lib/bots/actions"
import { SOUL_MAX_CHARS } from "@/lib/bots/types"
import type { AgentChoices } from "@/lib/bots/agent-choice"
import type { AiExecutorId } from "@/lib/ai-executors"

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
