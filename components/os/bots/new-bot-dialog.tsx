"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ColorPicker } from "@/components/os/departments/color-picker"
import { createBot, createBotFromImportedSkill, createBotFromTemplate, loadBotGallery } from "@/lib/bots/actions"
import type { AgentChoices } from "@/lib/bots/agent-choice"
import type { BotTemplate } from "@/lib/bots/templates"
import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"
import { OutcomeLine } from "./bot-settings"
import { TemplateGallery, cardTitle, type GalleryCard, type LibraryEntry } from "./template-gallery"
import { TemplateReview, createdNotes, initialDraft, submitReview, type TemplateActions } from "./template-review"

type CreateResult = { ok: true; slug: string; retry?: true; message?: string } | { ok: false; message: string }
type NewOutcome = { kind: "saved" } | { kind: "error"; message: string } | { kind: "local"; message: string; slug: string }

const chatHref = (companyId: string, slug: string) => `/c/${encodeURIComponent(companyId)}/bots/${slug}/new`

/** Create, then open a new chat with the bot. "Saved locally" holds the dialog so the retry can be offered first. */
export async function createAndOpen(
  create: (companyId: string, input: { name: string; color: string; agent: null }) => Promise<CreateResult>,
  push: (href: string) => void,
  companyId: string,
  input: { name: string; color: string },
): Promise<NewOutcome> {
  // A new bot runs on the company default until someone picks otherwise in its AI tab.
  const res = await create(companyId, { ...input, agent: null })
  if (!res.ok) return { kind: "error", message: res.message }
  if (res.retry) return { kind: "local", message: res.message ?? "Saved locally.", slug: res.slug }
  push(chatHref(companyId, res.slug))
  return { kind: "saved" }
}

/** The first palette colour no bot uses yet, so a new bot never starts looking like an existing one. */
export const freshColor = (taken: string[]) => {
  const used = new Set(taken.map((c) => c.toLowerCase()))
  return (DEPARTMENT_PALETTE.find((p) => !used.has(p.hex)) ?? DEPARTMENT_PALETTE[0]).hex
}

type Step = { kind: "gallery" } | { kind: "blank" } | { kind: "review"; card: GalleryCard }
type Gallery = { ok: true; templates: BotTemplate[]; library: LibraryEntry[]; agents: AgentChoices; botNames: string[] } | { ok: false; message: string }
type Created = { slug: string; notes: string[]; retry: boolean }

// Wrapped rather than referenced so existing tests whose `@/lib/bots/actions` mock lacks these exports keep working.
const ACTIONS: TemplateActions = {
  fromTemplate: (...a) => createBotFromTemplate(...a),
  fromImported: (...a) => createBotFromImportedSkill(...a),
}

/**
 * "+ New bot": the gallery of ready bots first (read when the dialog opens, never on a page render), then a
 * review step that writes nothing until confirmed; "Blank bot" is the plain name-and-colour form.
 * `onOpenChange(false, true)` means the dialog is closing because it is navigating away.
 * `onCreated` runs as soon as a create succeeds, before any partial-result note or the chat (welcome screen 3
 * dismisses its guide there), so closing the dialog afterwards can't leave the guide up.
 */
export function NewBotDialog({
  companyId,
  open,
  onOpenChange,
  takenColors = [],
  onCreated,
}: {
  companyId: string
  open: boolean
  onOpenChange: (open: boolean, leaving?: boolean) => void
  takenColors?: string[]
  onCreated?: () => Promise<unknown> | void
}) {
  const router = useRouter()
  const [step, setStep] = useState<Step>({ kind: "gallery" })
  const [gallery, setGallery] = useState<Gallery | null>(null)
  const [name, setName] = useState("")
  const [color, setColor] = useState<string>(() => freshColor(takenColors))
  const [outcome, setOutcome] = useState<NewOutcome | null>(null)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [created, setCreated] = useState<Created | null>(null)
  const [pending, start] = useTransition()
  const request = useRef(0)

  // Fresh state on every opening, however it was opened (the "+", the palette's ?newBot=1, or welcome screen 3).
  // takenColors is left out on purpose: a re-render while open must not reset what's being typed.
  useEffect(() => {
    if (!open) return
    setStep({ kind: "gallery" })
    setName("")
    setColor(freshColor(takenColors))
    setOutcome(null)
    setReviewError(null)
    setCreated(null)
    setGallery(null)
    const mine = ++request.current
    loadBotGallery(companyId)
      .catch((err: unknown) => ({ ok: false as const, message: err instanceof Error ? err.message : String(err) }))
      .then((g) => {
        if (request.current === mine) setGallery(g)
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, companyId])

  const change = (o: boolean) => {
    if (!pending) onOpenChange(o)
  }
  const leave = (href: string) => {
    onOpenChange(false, true)
    router.push(href)
  }
  const go = (slug: string) => leave(chatHref(companyId, slug))

  const wide = step.kind !== "blank"
  const title = step.kind === "review" ? `Add ${cardTitle(step.card)}` : "New bot"
  const intro =
    step.kind === "gallery"
      ? "Start from a ready bot, or a blank one. Every bot knows everything about the company."
      : step.kind === "review"
        ? "Check the details. Nothing is added until you press Add bot."
        : "A bot knows everything about the company. Give it a name and a colour; you can write its instructions next."

  let body: React.ReactNode
  if (created) {
    body = (
      <div role="status" className="grid gap-3 text-sm">
        <p>The bot was added.</p>
        {created.notes.map((n) => <p key={n}>{n}</p>)}
        {created.retry ? (
          <OutcomeLine outcome={{ kind: "local", message: "" }} companyId={companyId} slug={created.slug} onDone={() => go(created.slug)} />
        ) : (
          <div className="flex justify-end"><Button type="button" onClick={() => go(created.slug)}>Open the chat</Button></div>
        )}
      </div>
    )
  } else if (step.kind === "review" && gallery?.ok) {
    body = (
      <TemplateReview
        card={step.card}
        agents={gallery.agents}
        initial={initialDraft(step.card, takenColors, freshColor(takenColors), gallery.botNames)}
        pending={pending}
        error={reviewError}
        onBack={() => { setReviewError(null); setStep({ kind: "gallery" }) }}
        onConfirm={(draft) =>
          start(async () => {
            setReviewError(null)
            const res = await submitReview(ACTIONS, companyId, step.card, draft)
            if (!res.ok) return setReviewError(res.message)
            await onCreated?.()
            const notes = createdNotes(res)
            if (!notes.length && !res.retry) return go(res.slug)
            setCreated({ slug: res.slug, notes, retry: Boolean(res.retry) })
          })
        }
      />
    )
  } else if (step.kind === "blank") {
    body =
      outcome?.kind === "local" ? (
        <OutcomeLine outcome={outcome} companyId={companyId} slug={outcome.slug} onDone={() => go(outcome.slug)} />
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            start(async () => setOutcome(await createAndOpen(
                async (id, input) => {
                  const res = await createBot(id, input)
                  if (res.ok) await onCreated?.()
                  return res
                },
                leave,
                companyId,
                { name, color },
              )))
          }}
        >
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Name</span>
            <Input value={name} onChange={(e) => { setName(e.target.value); setOutcome(null) }} maxLength={40} required placeholder="For example, Bookings" />
          </label>
          <div className="grid gap-2 text-sm">
            <span id="new-bot-color" className="font-medium">Colour</span>
            <ColorPicker value={color} onChange={setColor} name="new-bot-color" labelledBy="new-bot-color" />
          </div>
          {outcome?.kind === "error" ? <p role="alert" className="text-sm text-destructive">{outcome.message}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={() => setStep({ kind: "gallery" })}>Back</Button>
            <Button type="submit" disabled={pending || !name.trim()}>{pending ? "Adding…" : "Add bot"}</Button>
          </div>
        </form>
      )
  } else if (!gallery) {
    body = <p role="status" className="text-sm text-muted-foreground">Loading ready bots…</p>
  } else if (!gallery.ok) {
    body = (
      <div className="grid gap-3 text-sm">
        <p role="alert" className="text-destructive">{gallery.message}</p>
        <div className="flex justify-end"><Button type="button" variant="outline" onClick={() => setStep({ kind: "blank" })}>Start a blank bot</Button></div>
      </div>
    )
  } else {
    body = <TemplateGallery templates={gallery.templates} library={gallery.library} onPick={(card) => setStep({ kind: "review", card })} onBlank={() => setStep({ kind: "blank" })} />
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent aria-describedby="new-bot-desc" className={wide ? "max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] max-w-3xl overflow-y-auto" : undefined}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription id="new-bot-desc">{intro}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  )
}
