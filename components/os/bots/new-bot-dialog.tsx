"use client"

import { useState, useTransition } from "react"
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

/** Phase C's "+ New bot": a name and a colour. Templates arrive in a later update. */
export function NewBotDialog({ companyId, open, onOpenChange }: { companyId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const [name, setName] = useState("")
  const [color, setColor] = useState<string>(DEPARTMENT_PALETTE[2].hex)
  const [outcome, setOutcome] = useState<NewOutcome | null>(null)
  const [pending, start] = useTransition()

  const change = (o: boolean) => {
    if (pending) return
    if (o) {
      setName("")
      setColor(DEPARTMENT_PALETTE[2].hex)
      setOutcome(null)
    }
    onOpenChange(o)
  }
  const go = (href: string) => {
    onOpenChange(false)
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
              <Input value={name} onChange={(e) => { setName(e.target.value); setOutcome(null) }} maxLength={40} required placeholder="Sales" />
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
