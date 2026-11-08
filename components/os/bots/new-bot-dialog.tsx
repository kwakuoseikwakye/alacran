"use client"

import { useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ColorPicker } from "@/components/os/departments/color-picker"
import { createBot } from "@/lib/bots/actions"
import { DEPARTMENT_PALETTE } from "@/lib/os/departments/palette"
import { OutcomeLine } from "./bot-settings"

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

/**
 * Phase C's "+ New bot": a name and a colour. Templates arrive in a later update.
 * `onOpenChange(false, true)` means the dialog is closing because it is navigating away.
 */
export function NewBotDialog({
  companyId,
  open,
  onOpenChange,
  takenColors = [],
}: {
  companyId: string
  open: boolean
  onOpenChange: (open: boolean, leaving?: boolean) => void
  takenColors?: string[]
}) {
  const router = useRouter()
  const [name, setName] = useState("")
  const [color, setColor] = useState<string>(() => freshColor(takenColors))
  const [outcome, setOutcome] = useState<NewOutcome | null>(null)
  const [pending, start] = useTransition()

  // Fresh fields on every opening, however it was opened (the "+" or the palette's ?newBot=1).
  // takenColors is left out on purpose: a re-render while open must not reset what's being typed.
  useEffect(() => {
    if (!open) return
    setName("")
    setColor(freshColor(takenColors))
    setOutcome(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const change = (o: boolean) => {
    if (!pending) onOpenChange(o)
  }
  const go = (href: string) => {
    onOpenChange(false, true)
    router.push(href)
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent aria-describedby="new-bot-desc">
        <DialogHeader>
          <DialogTitle>New bot</DialogTitle>
          <DialogDescription id="new-bot-desc">A bot knows everything about the company. Give it a name and a colour; you can write its instructions next.</DialogDescription>
        </DialogHeader>
        {outcome?.kind === "local" ? (
          <OutcomeLine outcome={outcome} companyId={companyId} slug={outcome.slug} onDone={() => go(chatHref(companyId, outcome.slug))} />
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              start(async () => setOutcome(await createAndOpen(createBot, go, companyId, { name, color })))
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
              <Button type="button" variant="outline" disabled={pending} onClick={() => change(false)}>Cancel</Button>
              <Button type="submit" disabled={pending || !name.trim()}>{pending ? "Adding…" : "Add bot"}</Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
