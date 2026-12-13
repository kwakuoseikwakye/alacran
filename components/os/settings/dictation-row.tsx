"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Row } from "@/components/settings-sections"
import { desktopMic, micResetMessage, type DesktopMic } from "@/lib/voice/desktop-mic"
import { desktopDictation } from "@/lib/desktop-dictation"

export const DICTATION_TEXT =
  "Press the microphone in any chat. Speech is turned into text on this Mac; nothing is sent anywhere."
export const DICTATION_ELSEWHERE = "Dictation works in the Mac app."
export const DICTATION_UPDATE =
  "Update the Alacrán app to dictate here. Until then, press Fn twice for your Mac's own dictation."

/** Which Dictation copy is true here: the shell's bridge, a Mac shell too old to have it, or no shell. */
export type DictationHere = "dictation" | "update" | "none"

export function dictationRowText(here: DictationHere): string {
  if (here === "dictation") return DICTATION_TEXT
  if (here === "update") return DICTATION_UPDATE
  return DICTATION_ELSEWHERE
}

/**
 * Preferences › Help & about › Dictation: what the chat's microphone does here, and the microphone reset a denied
 * dictation links to (the Voice section it lived in was removed, owner 2026-12-13). Detected in an effect: reading
 * `window` during render mismatches hydration.
 */
export function DictationSettingsRow() {
  const [mic, setMic] = useState<DesktopMic | null>(null)
  const [here, setHere] = useState<DictationHere>("none")
  useEffect(() => {
    setMic(desktopMic())
    setHere(desktopDictation() ? "dictation" : document.documentElement.getAttribute("data-shell") === "mac" ? "update" : "none")
  }, [])
  return <DictationRow mic={mic} here={here} />
}

/** A prop rather than its own detection, so which branch renders is testable without a DOM. */
export function DictationRow({ mic, here }: { mic: DesktopMic | null; here: DictationHere }) {
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const description = dictationRowText(here)
  if (!mic) return <Row title="Dictation" description={description} />
  return (
    <>
      <Row title="Dictation" description={description}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              setNote(micResetMessage((await mic.force()).status))
            } catch {
              setNote("Couldn't reset it. Quit Alacrán, open it again, then try once more.")
            } finally {
              setBusy(false)
            }
          }}
        >
          Reset microphone permission
        </Button>
      </Row>
      {note && (
        <p className="text-xs text-muted-foreground" role="status">
          {note}
        </p>
      )}
    </>
  )
}
