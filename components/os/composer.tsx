"use client"

import { useEffect, useId, useRef, useState } from "react"
import type { FormEvent, KeyboardEvent, ReactNode } from "react"
import { ArrowUp, Square, VolumeX } from "lucide-react"
import { Tip } from "@/components/os/tip"
import type { ChatSuggestions, SlashItem } from "@/lib/chat/mentions"

/** Past this the box scrolls instead of growing. */
export const COMPOSER_MAX_H = 168

export function composerHeight(scrollHeight: number): number {
  return Math.min(scrollHeight, COMPOSER_MAX_H)
}

/**
 * What a key does in the box. Enter sends (not with Shift, which is a new
 * line, and not while an input method is composing — that Enter picks a
 * candidate); Escape stops an answer being written. While one is, Enter sends only where messages can queue.
 */
export function composerKeyAction(
  e: { key: string; shiftKey: boolean; isComposing: boolean; keyCode: number },
  busy: boolean,
  queues = false
): "send" | "stop" | null {
  if (e.key === "Escape") return busy ? "stop" : null
  if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return null
  return busy && !queues ? null : "send"
}

/** An `@` or `/` being typed at the caret: `start` is where it begins, `query` what follows it. */
export type Trigger = { kind: "file" | "command"; start: number; query: string }

/** What the caret is in the middle of: `/` only at the very start of the message, `@` at the start of any word. */
export function triggerAt(value: string, caret: number): Trigger | null {
  const before = value.slice(0, caret)
  const slash = /^\/([\w.-]*)$/.exec(before)
  if (slash) return { kind: "command", start: 0, query: slash[1] }
  const at = /(?:^|[\s(["'])@([^\s@]*)$/.exec(before)
  return at ? { kind: "file", start: caret - at[1].length - 1, query: at[1] } : null
}

/** The first `limit` matches for `query`: a name (or a file's own name) that starts with it first, then any that contain it. */
export function rankMatches<T>(items: T[], query: string, key: (item: T) => string, limit = 8): T[] {
  const q = query.toLowerCase()
  const first: T[] = []
  const then: T[] = []
  for (const item of items) {
    const k = key(item).toLowerCase()
    if (k.startsWith(q) || k.slice(k.lastIndexOf("/") + 1).startsWith(q)) first.push(item)
    else if (k.includes(q)) then.push(item)
    if (first.length >= limit) break
  }
  return [...first, ...then].slice(0, limit)
}

/** The text with what was being typed replaced by the pick and a space, and where the caret goes. */
export function applyPick(value: string, trigger: Trigger, caret: number, insert: string): { value: string; caret: number } {
  const rest = value.slice(caret).replace(/^\S*/, "")
  const lead = `${insert}${rest.startsWith(" ") ? "" : " "}`
  return { value: value.slice(0, trigger.start) + lead + rest, caret: trigger.start + insert.length + 1 }
}

type Pick = { id: string; insert: string; name: string; detail: string; tag?: string }
/** How many a list holds; past about eight it scrolls. */
const LIST_MAX = 50

const picks = (trigger: Trigger, data: ChatSuggestions): Pick[] =>
  trigger.kind === "command"
    ? rankMatches(data.commands, trigger.query, (c: SlashItem) => c.name, LIST_MAX).map((c) => ({
        id: `c-${c.name}`,
        insert: `/${c.name}`,
        name: `/${c.name}`,
        detail: c.description,
        tag: c.kind === "skill" ? "Skill" : "Command",
      }))
    : rankMatches(data.files, trigger.query, (f) => f, LIST_MAX).map((f) => ({
        id: `f-${f}`,
        insert: `@${f}`,
        name: f.slice(f.lastIndexOf("/") + 1),
        detail: f.includes("/") ? f.slice(0, f.lastIndexOf("/") + 1) : "",
      }))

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
  onQueue,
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
  suggest,
}: {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
  /** While an answer is being written, Send queues the message instead. Without it, nothing sends until the answer is done. */
  onQueue?: () => void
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
  /** What `@` (the company's files) and `/` (its commands and skills) offer; read again each time a list opens. */
  suggest?: () => Promise<ChatSuggestions>
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  const [caret, setCaret] = useState(0)
  const [data, setData] = useState<ChatSuggestions | null>(null)
  const [active, setActive] = useState(0)
  // Escape closes the list until something else is typed: the trigger it closed is remembered by where it started.
  const [closedAt, setClosedAt] = useState<string | null>(null)
  const nextCaret = useRef<number | null>(null)
  const trigger = suggest ? triggerAt(value, caret) : null
  const openKey = trigger ? `${trigger.kind}:${trigger.start}` : null
  const shown = trigger && data && openKey !== closedAt ? picks(trigger, data) : []

  // A new `@` or `/` reads the lists again, so a file the AI just made is there.
  useEffect(() => {
    if (!openKey || !suggest) return
    let live = true
    suggest()
      .then((d) => live && setData(d))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [openKey, suggest])
  useEffect(() => setActive(0), [trigger?.query, openKey])
  // The arrow keys can move past what the list shows: the highlighted row stays in view.
  const open = shown.length > 0
  useEffect(() => {
    if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" })
  }, [active, listId, open])

  useEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${composerHeight(el.scrollHeight)}px`
    // Typing at the end keeps the newest line in view, its padding included
    // (the browser's own caret scroll stops a few pixels short).
    if (el.selectionEnd === el.value.length) el.scrollTop = el.scrollHeight
    if (nextCaret.current !== null) {
      el.setSelectionRange(nextCaret.current, nextCaret.current)
      setCaret(nextCaret.current)
      nextCaret.current = null
    }
  }, [value])

  function choose(pick: Pick) {
    if (!trigger) return
    const next = applyPick(value, trigger, caret, pick.insert)
    nextCaret.current = next.caret
    onChange(next.value)
    field.current?.focus()
  }

  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!value.trim() || (busy && !onQueue)) return
    if (busy) onQueue?.()
    else onSend()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (shown.length > 0 && !event.nativeEvent.isComposing) {
      const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
      if (move) {
        event.preventDefault()
        setActive((i) => (i + move + shown.length) % shown.length)
        return
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault()
        choose(shown[Math.min(active, shown.length - 1)])
        return
      }
      if (event.key === "Escape") {
        event.preventDefault()
        setClosedAt(openKey)
        return
      }
    }
    const action = composerKeyAction(
      { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing, keyCode: event.nativeEvent.keyCode },
      busy,
      Boolean(onQueue)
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
      {shown.length > 0 ? (
        <ul id={listId} role="listbox" className="glass-menu composer-suggest" aria-label={trigger?.kind === "command" ? "Commands and skills" : "Files"}>
          {shown.map((pick, i) => (
            <li
              key={pick.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className="glass-menu-item"
              // Keeps the caret in the box: a click picks without the box losing focus first.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(pick)}
              onMouseEnter={() => setActive(i)}
            >
              <span className="composer-suggest-name">{pick.name}</span>
              {pick.detail ? <span className="composer-suggest-detail">{pick.detail}</span> : null}
              {pick.tag ? <span className="composer-suggest-tag">{pick.tag}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {attach}
      <textarea
        ref={field}
        rows={1}
        value={value}
        placeholder={placeholder}
        aria-label={label}
        aria-autocomplete={suggest ? "list" : undefined}
        aria-controls={shown.length > 0 ? listId : undefined}
        aria-activedescendant={shown.length > 0 ? `${listId}-${Math.min(active, shown.length - 1)}` : undefined}
        onChange={(event) => {
          setCaret(event.target.selectionStart)
          setClosedAt(null)
          onChange(event.target.value)
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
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
      ) : null}
      {!busy || (onQueue && value.trim()) ? (
        <Tip text={busy ? "Queue your message (Enter). It goes when this answer is done" : "Send your message (Enter). Shift+Enter starts a new line"}>
          <button type="submit" disabled={!value.trim()} aria-label={busy ? "Queue message" : "Send"}>
            <ArrowUp aria-hidden />
          </button>
        </Tip>
      ) : null}
    </form>
  )
}
