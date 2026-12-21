"use client"

import { useEffect, useRef } from "react"
import type { FormEvent, KeyboardEvent, ReactNode } from "react"
import { ArrowUp, Square, VolumeX } from "lucide-react"
import { Tip } from "@/components/os/tip"

/** Past this the box scrolls instead of growing. */
export const COMPOSER_MAX_H = 168

export function composerHeight(scrollHeight: number): number {
  return Math.min(scrollHeight, COMPOSER_MAX_H)
}

/**
 * What a key does in the box. Enter sends (not with Shift, which is a new
 * line, and not while an input method is composing — that Enter picks a
 * candidate); Escape stops an answer being written. Nothing sends while one is.
 */
export function composerKeyAction(
  e: { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number },
  busy: boolean
): "send" | "stop" | null {
  if (e.key === "Escape") return busy ? "stop" : null
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return null
  return busy ? null : "send"
}

/**
 * The chat box on Home: glass (one of the four places it is allowed), one line
 * that grows as you type, and a button that sends — or, while an answer is
 * being written, stops it. Controlled, so the chat owns the text and can put
 * a refused message back.
 */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  placeholder,
  label,
  dictation,
  onStopReading,
  attach,
  skills,
  team,
  level,
  picker,
  files,
}: {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
  busy: boolean
  placeholder: string
  label: string
  /** The mic, when the chat has one; it sits just before Send/Stop. */
  dictation?: ReactNode
  /** Present only while a reply is being read aloud: shows "Stop reading". */
  onStopReading?: () => void
  /** The paperclip, when the chat has one; it sits before the text field. */
  attach?: ReactNode
  /** The Skills button, when the chat has one; it sits just before the mic. */
  skills?: ReactNode
  /** The team toggle, when the chat has one; it sits just before the Skills button. */
  team?: ReactNode
  /** The approval level pill, when the chat has one; it sits just before the team toggle and the Skills button. */
  level?: ReactNode
  /** The chat's agent and model picker. With it the words get the whole first line and the controls sit under them. */
  picker?: ReactNode
  /** The Files button, when the chat has one; it sits just before the Skills button. */
  files?: ReactNode
}) {
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${composerHeight(el.scrollHeight)}px`
    // Typing at the end keeps the newest line in view, its padding included
    // (the browser's own caret scroll stops a few pixels short).
    if (el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight
  }, [value])

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (busy || !value.trim()) return
    onSend()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const action = composerKeyAction(
      { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode },
      busy
    )
    if (action === "send") {
      event.preventDefault()
      submit()
    } else if (action === "stop") {
      event.preventDefault()
      onStop()
    }
  }

  return (
    <form className="composer" onSubmit={submit}>
      {attach}
      <textarea
        ref={field}
        rows={1}
        value={value}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {picker ? <span className="composer-picker">{picker}</span> : null}
      {onStopReading ? (
        <Tip text="Stop reading the answer aloud">
          <button type="button" onClick={onStopReading} aria-label="Stop reading">
            <VolumeX aria-hidden />
          </button>
        </Tip>
      ) : null}
      {level}
      {team}
      {files}
      {skills}
      {dictation}
      {busy ? (
        <Tip text="Stop the answer">
          <button type="button" onClick={onStop} aria-label="Stop the answer">
            <Square aria-hidden />
          </button>
        </Tip>
      ) : (
        <Tip text="Send your message (Enter). Shift+Enter starts a new line">
          <button type="submit" disabled={!value.trim()} aria-label="Send">
            <ArrowUp aria-hidden />
          </button>
        </Tip>
      )}
    </form>
  )
}
