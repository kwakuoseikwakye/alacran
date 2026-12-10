"use client"

import { useEffect, useRef, useState } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { PureMarkdown } from "@/components/os/pure-markdown"
import { clearChat, rememberOpenChat } from "@/lib/chat/chat-actions"
import { draftKey, SUMMARIZED_NOTE } from "@/lib/chat/thread"

/** Carried across the full navigation Clear makes, and announced once by the new chat. */
export const CLEARED_NOTE_KEY = "alacran.chat.cleared"
export const CLEARED_NOTE = "Chat cleared. This is a new chat."

/**
 * What the confirmation says goes and what stays. N is the person's own messages on screen, the number they
 * can count; the replies (a summary included) are named, not counted. `earlier`: some of the chat isn't
 * loaded, so N is only what shows.
 */
export function clearCopy(count: number, earlier: boolean): string {
  const n = `${count} ${count === 1 ? "message" : "messages"}`
  const goes = earlier ? `Removes your ${n} shown here and every earlier one in this chat, with every reply.` : `Removes your ${n} and every reply in this chat.`
  return `${goes} Your company's files and anything you already kept or approved are not changed.`
}

export type ChatControlsProps = {
  companyId: string
  /** "new" for a chat with no messages yet: remembered for the next launch, with nothing to clear. */
  chatId: string
  /** The person's own messages on screen (a summary's request is not one). */
  count: number
  /** More of this chat is saved than is shown. */
  earlier: boolean
  /** An answer is being written: both controls wait. */
  busy: boolean
  /** "Summarize earlier messages"; absent hides it. */
  onSummarize?: () => void
  /** The chat's one live announcement. */
  onAnnounce: (message: string) => void
  /** The one-line message under the log. */
  onNotice: (message: string) => void
}

/**
 * The open chat's Summarize and Clear controls, and the two things a mounted chat does once: remember
 * itself for the next launch, and announce a Clear that brought the person here. Every hook of the chat's
 * new behaviour lives here, never in CompanyChat or ChatView (their hooks are scripted by call index).
 */
export function ChatControls(p: ChatControlsProps) {
  const [clearing, setClearing] = useState(false)
  const started = useRef(false)
  const { companyId, chatId, onAnnounce, onNotice } = p
  useEffect(() => {
    if (started.current) return // Strict Mode runs effects twice in dev
    started.current = true
    // Only from a mounted chat: never at render, never on a hover prefetch.
    void rememberOpenChat(companyId, chatId).catch(() => {})
    try {
      const note = sessionStorage.getItem(CLEARED_NOTE_KEY)
      if (note) {
        sessionStorage.removeItem(CLEARED_NOTE_KEY)
        onAnnounce(note)
        onNotice(note)
      }
    } catch {
      // Storage can be off; there is just no note.
    }
  }, [companyId, chatId, onAnnounce, onNotice])

  async function confirmClear() {
    setClearing(true)
    const res = await clearChat(companyId, chatId).catch(() => ({ ok: false, message: "That didn't go through. Try again in a moment." }))
    if (!res.ok) {
      setClearing(false)
      onAnnounce(res.message)
      onNotice(res.message)
      return
    }
    try {
      localStorage.removeItem(draftKey({ companyId, chatId }))
    } catch {
      // Nothing stored to remove.
    }
    try {
      sessionStorage.setItem(CLEARED_NOTE_KEY, CLEARED_NOTE)
    } catch {
      // The new chat just won't say so.
    }
    // A full load: it rebuilds the sidebar's chat list too, which a router refresh on this page can stall on.
    window.location.replace(`/c/${encodeURIComponent(companyId)}/chat/new`)
  }

  const canClear = chatId !== "new" && p.count > 0
  const canSummarize = Boolean(p.onSummarize) && p.count > 0
  if (!canClear && !canSummarize) return null
  // A fragment: ChatView puts these in one row with Make a skill.
  return (
    <>
      {canSummarize ? (
        <button
          type="button"
          onClick={p.onSummarize}
          disabled={p.busy || clearing}
          title="Your assistant writes a short summary of the conversation so far and works from it from now on. Every message stays on screen."
        >
          Summarize earlier messages
        </button>
      ) : null}
      {canClear ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button type="button" disabled={p.busy || clearing} title="Removes this chat's messages after you confirm. Your company's files are not changed.">
              Clear chat
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Clear this chat?</AlertDialogTitle>
              <AlertDialogDescription>{clearCopy(p.count, p.earlier)}</AlertDialogDescription>
            </AlertDialogHeader>
            {/* pb-0.5: the primary button's 2px press halo (globals.css, data-variant="default") otherwise
                overflows the dialog's scroll area by a pixel and shows a scrollbar track at desktop widths. */}
            <AlertDialogFooter className="pb-0.5">
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => void confirmClear()}>Clear chat</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}

/** A summary in the chat: a note where it was made, opening to the summary itself. */
export function SummaryNote({ text }: { text: string }) {
  return (
    <details className="chat-summary-note">
      <summary>{SUMMARIZED_NOTE}</summary>
      <PureMarkdown src={text} variant="reading" />
    </details>
  )
}

