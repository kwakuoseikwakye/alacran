"use client"

import { useEffect, useState } from "react"
import { FileText } from "lucide-react"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { PureMarkdown } from "@/components/os/pure-markdown"
import { chipLabel, type SourceChip as Chip } from "@/lib/chat/thread"

/**
 * "Pricing decision · 12 Oct": a file the answer used. Opens the committed
 * file read-only, through the same route the brain's note viewer uses.
 */
export function SourceChip({ companyId, chip, now }: { companyId: string; chip: Chip; now: Date }) {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<{ text: string } | { error: string } | null>(null)

  useEffect(() => {
    if (!open || file) return
    let live = true
    fetch(`/api/brain/note?companyId=${encodeURIComponent(companyId)}&path=${encodeURIComponent(chip.path)}`)
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { text?: unknown } | null
        if (!live) return
        setFile(res.ok && typeof body?.text === "string" ? { text: body.text } : { error: "This file can't be shown right now." })
      })
      .catch(() => live && setFile({ error: "This file can't be shown right now." }))
    return () => {
      live = false
    }
  }, [open, file, companyId, chip.path])

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button type="button" className="chat-chip">
          <FileText aria-hidden />
          {chipLabel(chip, now)}
        </button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{chip.name}</SheetTitle>
        </SheetHeader>
        <div className="chat-chip-body">
          {file === null ? (
            <p>Reading…</p>
          ) : "error" in file ? (
            <p>{file.error}</p>
          ) : chip.path.endsWith(".md") ? (
            <PureMarkdown src={file.text} variant="reading" />
          ) : (
            <pre>{file.text}</pre>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
