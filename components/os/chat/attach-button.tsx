"use client"

import { useRef, useState } from "react"
import { Paperclip } from "lucide-react"
import { ATTACH_ACCEPT } from "@/lib/chat/attach-names"
import { Tip } from "@/components/os/tip"

export const ATTACH_LABEL = "Attach a picture or a file"

/** "Attached: state/uploads/a.png" lines after what is already in the box. */
export function withAttached(draft: string, paths: string[]): string {
  const lines = paths.map((p) => `Attached: ${p}`).join("\n")
  return draft.trim() ? `${draft.replace(/\s+$/, "")}\n${lines}` : lines
}

function base64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "")
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/**
 * The message bar's paperclip: saves each picked file inside the company (lib/chat/attach.ts) and adds an
 * "Attached:" line to the message, so the assistant opens it when the message is sent. Pictures, PDFs and text.
 */
export function AttachButton({
  companyId,
  value,
  onChange,
  onNotice,
}: {
  companyId: string
  value: string
  onChange: (value: string) => void
  onNotice: (message: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  // The upload is slow next to typing: add to what is in the box when it lands, not what was there at the click.
  const latest = useRef(value)
  latest.current = value
  const [busy, setBusy] = useState(false)

  async function picked(files: File[]) {
    if (files.length === 0) return
    setBusy(true)
    const saved: string[] = []
    let problem = ""
    for (const file of files) {
      try {
        const res = await fetch(`/api/chat/${encodeURIComponent(companyId)}/attach`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: file.name, data: await base64(file) }),
        })
        const out = (await res.json().catch(() => null)) as { ok?: boolean; path?: string; message?: string } | null
        if (out?.ok && out.path) saved.push(out.path)
        else problem = `${file.name}: ${out?.message ?? "it didn't go through"}`
      } catch {
        problem = `${file.name}: it didn't go through`
      }
    }
    setBusy(false)
    if (input.current) input.current.value = ""
    if (saved.length > 0) onChange(withAttached(latest.current, saved))
    if (problem) onNotice(`Couldn't attach ${problem}.`)
  }

  return (
    <>
      <input ref={input} type="file" multiple hidden accept={ATTACH_ACCEPT} onChange={(e) => void picked([...(e.target.files ?? [])])} />
      <Tip text="Attach a picture or a file for the AI to read">
        <button type="button" className="composer-attach" aria-label={ATTACH_LABEL} disabled={busy} onClick={() => input.current?.click()}>
          <Paperclip aria-hidden />
        </button>
      </Tip>
    </>
  )
}
