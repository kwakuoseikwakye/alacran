"use client"

import { useRef, useState } from "react"
import { Paperclip } from "lucide-react"
import { ingestDocs } from "@/lib/os/brain/ingest-docs"

export const ATTACH_LABEL = "Add a document to what Alacrán knows"

/**
 * The message bar's paperclip: picks text documents and saves each to what
 * Alacrán knows, through the same route and checks as the Brain page's box.
 * It does not put the file into the message. A picker only; dropping a file
 * stays on the Brain page.
 */
export function AttachButton({ companyId, onNotice }: { companyId: string; onNotice: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function picked(files: File[]) {
    if (files.length === 0) return
    setBusy(true)
    const r = await ingestDocs(files, { companyId })
    setBusy(false)
    if (input.current) input.current.value = ""
    if (!r.ok) return onNotice(`Couldn't add that: ${r.message}.`)
    const skipped = r.skipped ? ` ${r.skipped} skipped (not text).` : ""
    onNotice(`Added ${r.saved} document${r.saved === 1 ? "" : "s"} to what Alacrán knows.${skipped}`)
  }

  return (
    <>
      <input ref={input} type="file" multiple hidden onChange={(e) => void picked([...(e.target.files ?? [])])} />
      <button type="button" className="composer-attach" aria-label={ATTACH_LABEL} title={ATTACH_LABEL} disabled={busy} onClick={() => input.current?.click()}>
        <Paperclip aria-hidden />
      </button>
    </>
  )
}
