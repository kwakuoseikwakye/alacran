"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Mic } from "lucide-react"
import {
  cancelDictation,
  desktopDictation,
  dictationGeneration,
  dictationMicShown,
  type DesktopDictation,
} from "@/lib/desktop-dictation"
import { DICTATION_SETTINGS_HREF, DICTATION_SETTINGS_PHRASE, dictationMessage } from "@/lib/voice/dictation-messages"
import { Tip } from "@/components/os/tip"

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

export type Session = {
  /** The box's text the dictated words go after. */
  base: string
  /** What dictation last put in the box. */
  written: string
  /** The latest cumulative transcript. */
  heard: string
  /** How much of the transcript was already in the box when `base` was taken. */
  offset: number
  generation: number
  /** Pressed, and the shell hasn't answered start() yet. */
  pending: boolean
}

/**
 * The box after a transcript event. If the box no longer holds what dictation
 * last wrote, the person typed: their text becomes the base and only the part
 * of the transcript heard since then follows it. Mutates the session.
 */
export function nextDraft(s: Session, current: string, text: string): string {
  if (current !== s.written) {
    s.base = current
    s.offset = s.heard.length
  } else if (restarted(s.heard, text)) {
    // What was heard is already in the box, and the new transcript is all new words.
    s.base = current
    s.offset = 0
    s.heard = ""
  }
  // The recognizer revises earlier words ("buy milk now" → "buy milk know
  // please"), so only what the new transcript still shares with the last one
  // — cut back to a word boundary — counts as already in the box.
  if (s.offset > 0) s.offset = Math.min(s.offset, sharedWordPrefix(s.heard, text))
  s.heard = text
  s.written = appendDictation(s.base, text.slice(s.offset).trimStart())
  return s.written
}

const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length

/**
 * macOS's on-device recognizer can start its transcript over after a pause without ever marking the old one
 * final, so the next event holds only the words since the pause. Taken as the whole transcript, it would replace
 * everything dictated before the pause, which is the words "vanishing" mid-sentence. A transcript at half the
 * words or fewer is read as that restart; a revision only rewords what was heard.
 *
 * ponytail: a word-count heuristic. A revision that drops half its words reads as a restart and repeats them;
 * if that shows, have the helper mark restarts itself (it can see segment timestamps).
 */
export function restarted(heard: string, text: string): boolean {
  const before = wordCount(heard)
  return before >= 2 && wordCount(text) * 2 <= before
}

/** Length of the common prefix of two transcripts, cut back to where a word starts in `b`. */
export function sharedWordPrefix(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  if (n === b.length || /\s/.test(b[n]) || (n > 0 && /\s/.test(b[n - 1]))) return n
  while (n > 0 && !/\s/.test(b[n - 1])) n--
  return n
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

/** How long a message stays before it clears itself. */
export const MESSAGE_MS = 8000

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
      <Tip text={listening ? "Stop dictating" : "Dictate: speak your message instead of typing it"}>
        <button
          type="button"
          className="dictation-button"
          data-listening={listening ? "" : undefined}
          aria-pressed={listening}
          aria-label={listening ? "Stop dictating" : "Dictate"}
          // A mouse press doesn't take focus, so the caret stays in the box and Enter sends.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
        >
          {listening ? <span className="dictation-dot" aria-hidden /> : <Mic aria-hidden />}
        </button>
      </Tip>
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
 * The mic. Shown per `dictationMicShown` (read in an effect so the server
 * render and the first client render agree): with the shell's dictation
 * bridge it dictates on this Mac; a Mac shell without it gets the Fn-Fn
 * explanation. No shell — a browser, Linux — no button at all.
 *
 * Its message clears when the person types, when a new dictation starts, or
 * after MESSAGE_MS.
 *
 * Owns the session: what was in the box at the press, the latest transcript,
 * and cancelling on unmount. Send and Stop cancel from outside through
 * `cancelDictation`, whose generation bump makes any late transcript stale.
 *
 * Typing while dictating is kept: when the box no longer holds what dictation
 * last wrote, the person's edit becomes the new base and only words heard
 * after it are added.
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
  const session = useRef<Session | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const valueRef = useRef(value)
  valueRef.current = value
  const localeRef = useRef(locale)
  localeRef.current = locale
  // The box's text when the message appeared; any other text means they typed.
  const messageAt = useRef(value)

  useEffect(() => {
    setShown(dictationMicShown())
    const bridge = desktopDictation()
    if (!bridge) return
    const live = () => session.current !== null && session.current.generation === dictationGeneration()
    const offText = bridge.onTranscript((t) => {
      if (!live()) return
      const next = nextDraft(session.current!, valueRef.current, t.text)
      // Ahead of the re-render, so a second event before it isn't read as an edit.
      valueRef.current = next
      onChangeRef.current(next)
    })
    const offEnd = bridge.onEnd((e) => {
      // Starting cancels the shell's previous session, and its "cancelled"
      // arrives before start() answers: that end is not this session's.
      if (session.current?.pending) return
      const mine = live()
      session.current = null
      setListening(false)
      if (mine) {
        messageAt.current = valueRef.current
        setMessage(dictationMessage(e.reason, localeRef.current))
      }
    })
    return () => {
      offText()
      offEnd()
      // Leaving the chat ends the session; nobody would see the text land.
      if (session.current) cancelDictation(bridge)
      session.current = null
    }
  }, [])

  useEffect(() => {
    if (message !== null && value !== messageAt.current) setMessage(null)
  }, [value, message])

  useEffect(() => {
    if (message === null) return
    const timer = setTimeout(() => setMessage(null), MESSAGE_MS)
    return () => clearTimeout(timer)
  }, [message])

  if (!shown) return null

  async function toggle() {
    const bridge = desktopDictation()
    if (listening) {
      await bridge?.stop().catch(() => {})
      return
    }
    setMessage(null)
    onStart?.()
    const s: Session = { base: value, written: value, heard: "", offset: 0, generation: dictationGeneration(), pending: true }
    session.current = s
    setListening(true)
    const result = await pressDictation(bridge, locale)
    s.pending = false
    if (result.ok && s.generation !== dictationGeneration()) {
      // Sent or stopped while it was starting: the cancel already went out.
      if (session.current === s) session.current = null
      setListening(false)
      return
    }
    if (!result.ok) {
      session.current = null
      setListening(false)
      messageAt.current = valueRef.current
      setMessage(dictationMessage(result.reason, locale))
    }
  }

  return <DictationButtonView listening={listening} message={message} onClick={() => void toggle()} />
}
