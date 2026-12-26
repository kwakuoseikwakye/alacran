"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Ellipsis } from "lucide-react"
import { DropdownMenu } from "radix-ui"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { PureMarkdown } from "@/components/os/pure-markdown"
import { clearChat, rememberOpenChat } from "@/lib/chat/chat-actions"
import { emitMention } from "@/components/os/chat/files-panel"
import { inPane, mentionFrom, PANE_MESSAGE } from "@/lib/os/side-by-side"
import { draftKey, SUMMARIZED_NOTE } from "@/lib/chat/thread"
import { Tip } from "@/components/os/tip"
import { panelQuery } from "@/lib/os/company-panel"

/** Carried across the full navigation Clear makes, and announced once by the new chat. */
export const CLEARED_NOTE_KEY = "alacran.chat.cleared"
export const CLEARED_NOTE = "Chat cleared. This is a new chat."
/** A chat that was set up or pinned stays, empty. */
export const CLEARED_KEPT_NOTE = "Chat cleared. Its name and setup are kept."

/** The empty spot in the chat's top bar (ChatHeader) that the chat's ⋯ menu is drawn into. */
export const CHAT_MENU_SLOT = "chat-menu-slot"

export const MAKE_SKILL_TITLE = "Ask the assistant to draft a reusable skill from this conversation. Nothing is saved until you approve it."
export const SUMMARIZE_TITLE = "Your assistant writes a short summary of the conversation so far and works from it from now on. Every message stays on screen."
export const CLEAR_TITLE = "Removes this chat's messages after you confirm. Your company's files are not changed."

/**
 * Draws the chat's ⋯ menu in the top bar. The chat owns what the menu does, so it
 * renders the menu and this moves it into the header's slot once mounted; with
 * no slot on the page it stays where the chat put it.
 */
export function InTopBar({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | "inline" | null>(null)
  useEffect(() => setSlot(document.getElementById(CHAT_MENU_SLOT) ?? "inline"), [])
  if (slot === null) return null
  return slot === "inline" ? <>{children}</> : createPortal(children, slot)
}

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
  /** "Make a skill from this chat"; absent hides it. */
  onMakeSkill?: () => void
  /** The chat's one live announcement. */
  onAnnounce: (message: string) => void
  /** The one-line message under the log. */
  onNotice: (message: string) => void
}

/**
 * The open chat's ⋯ menu (Make a skill, Summarize, Clear: occasional actions, so out of the way), and the
 * two things a mounted chat does once: remember itself for the next launch, and announce a Clear that
 * brought the person here. Every hook of the chat's new behaviour lives here, never in CompanyChat or
 * ChatView (their hooks are scripted by call index).
 */
export function ChatControls(p: ChatControlsProps) {
  const [clearing, setClearing] = useState(false)
  // Clear's confirmation opens from a menu item, which closes the menu: so it is controlled, not a trigger.
  const [confirming, setConfirming] = useState(false)
  const started = useRef(false)
  const { companyId, chatId, onAnnounce, onNotice } = p
  useEffect(() => {
    if (started.current) return // Strict Mode runs effects twice in dev
    started.current = true
    // Only from a mounted chat: never at render, never on a hover prefetch.
    // A pane of Side by side tells the page around it which chat it shows; the next launch opens one chat, not a pane's.
    if (inPane()) window.parent.postMessage({ type: PANE_MESSAGE, chatId }, window.location.origin)
    else void rememberOpenChat(companyId, chatId).catch(() => {})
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

  // In a pane, the Files panel is the page around it: a file mentioned there arrives as a message, only from that page.
  useEffect(() => {
    if (!inPane()) return
    const onMessage = (event: MessageEvent) => {
      const rel = event.source === window.parent ? mentionFrom(event, window.location.origin) : null
      if (rel) emitMention(rel)
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [])

  async function confirmClear() {
    setClearing(true)
    const res = await clearChat(companyId, chatId).catch((): Awaited<ReturnType<typeof clearChat>> => ({ ok: false, message: "That didn't go through. Try again in a moment." }))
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
      sessionStorage.setItem(CLEARED_NOTE_KEY, res.kept ? CLEARED_KEPT_NOTE : CLEARED_NOTE)
    } catch {
      // The new chat just won't say so.
    }
    // A full load: it rebuilds the sidebar's chat list too, which a router refresh on this page can stall on.
    window.location.replace(`/c/${encodeURIComponent(companyId)}/chat/${res.kept ? chatId : "new"}${panelQuery(new URLSearchParams(window.location.search))}`)
  }

  const canClear = chatId !== "new" && p.count > 0
  const canSummarize = Boolean(p.onSummarize) && p.count > 0
  const canMakeSkill = Boolean(p.onMakeSkill) && p.count > 0
  if (!canClear && !canSummarize && !canMakeSkill) return null
  const waiting = p.busy || clearing
  return (
    <>
      <DropdownMenu.Root>
        <Tip text="More: make a skill from this chat, summarise it, or clear it" side="bottom">
          <DropdownMenu.Trigger asChild>
            <button type="button" className="chat-menu-trigger" aria-label="More for this chat">
              <Ellipsis aria-hidden />
            </button>
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="glass-menu">
            {canMakeSkill ? (
              <DropdownMenu.Item className="glass-menu-item" disabled={waiting} onSelect={p.onMakeSkill} title={MAKE_SKILL_TITLE}>
                Make a skill from this chat
              </DropdownMenu.Item>
            ) : null}
            {canSummarize ? (
              <DropdownMenu.Item className="glass-menu-item" disabled={waiting} onSelect={p.onSummarize} title={SUMMARIZE_TITLE}>
                Summarize earlier messages
              </DropdownMenu.Item>
            ) : null}
            {canClear ? (
              <DropdownMenu.Item className="glass-menu-item" disabled={waiting} onSelect={() => setConfirming(true)} title={CLEAR_TITLE}>
                Clear chat…
              </DropdownMenu.Item>
            ) : null}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {canClear ? (
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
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

