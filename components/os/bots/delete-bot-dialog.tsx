"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { deleteBot } from "@/lib/bots/actions"
import { OutcomeLine, asOutcome, type Outcome } from "./bot-settings"

/** "Remove this bot": its files leave the company (recoverable from history); its chats stay on this computer. */
export function DeleteBotDialog({ companyId, slug, name, disabledReason }: { companyId: string; slug: string; name: string; disabledReason?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const leave = () => {
    setOpen(false)
    router.push(`/c/${encodeURIComponent(companyId)}/dashboard`)
  }

  async function remove() {
    setBusy(true)
    const res = asOutcome(await deleteBot(companyId, slug))
    setBusy(false)
    if (res.kind === "saved") return leave()
    setOutcome(res)
  }

  return (
    <section className="grid gap-2 border-t border-os-border pt-5 text-sm" aria-labelledby="remove-bot-title">
      <h2 id="remove-bot-title" className="font-medium">Remove this bot</h2>
      <AlertDialog open={open} onOpenChange={(o) => { if (!busy) { setOpen(o); setOutcome(null) } }}>
        <AlertDialogTrigger asChild>
          <Button type="button" variant="outline" className="justify-self-start" disabled={Boolean(disabledReason)} aria-describedby={disabledReason ? "remove-bot-why" : undefined}>
            Remove this bot
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {name} leaves the sidebar. Its chats stay on this computer, and its instructions can be recovered from the company&apos;s history.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {outcome && outcome.kind !== "saved" ? (
            <OutcomeLine outcome={outcome} companyId={companyId} slug={slug} onDone={outcome.kind === "local" ? leave : undefined} />
          ) : null}
          {outcome?.kind === "local" ? null : (
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
              <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>
                {busy ? "Removing…" : "Remove"}
              </Button>
            </AlertDialogFooter>
          )}
        </AlertDialogContent>
      </AlertDialog>
      {disabledReason ? <p id="remove-bot-why" className="text-muted-foreground">{disabledReason}</p> : null}
    </section>
  )
}
