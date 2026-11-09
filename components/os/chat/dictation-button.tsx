"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Mic } from "lucide-react"
import {
  cancelDictation,
  desktopDictation,
  dictationGeneration,
  type DesktopDictation,
} from "@/lib/desktop-dictation"
import { DICTATION_SETTINGS_HREF, DICTATION_SETTINGS_PHRASE, dictationMessage } from "@/lib/voice/dictation-messages"

/**
 * What the box holds while dictating: what was there when the mic was pressed,
 * then the session's transcript. The shell sends the whole transcript every
 * time, so this REPLACES the dictated tail rather than appending to it. One
 * space between, unless the box was empty or already ends in whitespace.
 */
export function appendDictation(base: string, text: string): string {
  if (!text) return base
  if (!base || /\s$/.test(base)) return base + text
  return `${base} ${text}`
}

/** A press: real dictation when the shell has it, the Fn-Fn explanation when it doesn't. */
export async function pressDictation(
  bridge: DesktopDictation | null,
  locale: string
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!bridge) return { ok: false, reason: "unsupported" }
  try {
    return await bridge.start({ locale })
  } catch {
    return { ok: false, reason: "helper-failed" }
  }
}

/** Pure: the button and its message. */
export function DictationButtonView({
  listening,
  message,
  onClick,
}: {
  listening: boolean
  message: string | null
  onClick: () => void
}) {
  const [before, after] = message?.includes(DICTATION_SETTINGS_PHRASE)
    ? message.split(DICTATION_SETTINGS_PHRASE)
    : [message, null]
  return (
    <>
      <button
        type="button"
        className="dictation-button"
        data-listening={listening ? "" : undefined}
        aria-pressed={listening}
        aria-label={listening ? "Stop dictating" : "Dictate"}
        title={listening ? "Stop dictating" : "Dictate"}
        onClick={onClick}
      >
        {listening ? <span className="dictation-dot" aria-hidden /> : <Mic aria-hidden />}
      </button>
      <span className="dictation-message" role="status" aria-live="polite">
        {before}
        {after !== null ? (
          <>
            <Link href={DICTATION_SETTINGS_HREF}>{DICTATION_SETTINGS_PHRASE}</Link>
            {after}
          </>
        ) : null}
      </span>
    </>
  )
}

/**
 * The mic. Rendered only inside the Mac shell (`data-shell`, read in an effect
 * so the server render and the first client render agree): with the shell's
 * dictation bridge it dictates on this Mac; an older shell without it gets the
 * Fn-Fn explanation. No shell — a browser, Linux — no button at all.
 *
 * Owns the session: what was in the box at the press, the latest transcript,
 * and cancelling on unmount. Send and Stop cancel from outside through
 * `cancelDictation`, whose generation bump makes any late transcript stale.
 */
export function DictationButton({
  value,
  onChange,
  locale,
  onStart,
}: {
  value: string
  onChange: (value: string) => void
  locale: string
  /** Called as a session starts — the seam for stopping read-aloud. */
  onStart?: () => void
}) {
  const [shown, setShown] = useState(false)
  const [listening, setListening] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const session = useRef<{ base: string; generation: number } | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    setShown(document.documentElement.hasAttribute("data-shell"))
    const bridge = desktopDictation()
    if (!bridge) return
    const live = () => session.current !== null && session.current.generation === dictationGeneration()
    const offText = bridge.onTranscript((t) => {
      if (live()) onChangeRef.current(appendDictation(session.current!.base, t.text))
    })
    const offEnd = bridge.onEnd((e) => {
      const mine = live()
      session.current = null
      setListening(false)
      if (mine) setMessage(dictationMessage(e.reason))
    })
    return () => {
      offText()
      offEnd()
      // Leaving the chat ends the session; nobody would see the text land.
      if (session.current) cancelDictation(bridge)
      session.current = null
    }
  }, [])

  if (!shown) return null

  async function toggle() {
    const bridge = desktopDictation()
    if (listening) {
      await bridge?.stop().catch(() => {})
      return
    }
    setMessage(null)
    onStart?.()
    session.current = { base: value, generation: dictationGeneration() }
    setListening(true)
    const result = await pressDictation(bridge, locale)
    if (!result.ok) {
      session.current = null
      setListening(false)
      setMessage(dictationMessage(result.reason))
    }
  }

  return <DictationButtonView listening={listening} message={message} onClick={() => void toggle()} />
}
