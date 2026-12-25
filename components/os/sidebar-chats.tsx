"use client"

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import Link from "next/link"
import { Archive, ArchiveRestore, Ellipsis, Pin, PinOff, Search, X } from "lucide-react"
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
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { CLEARED_NOTE_KEY } from "@/components/os/chat/chat-controls"
import { ChatSetupDialog } from "@/components/os/chat/chat-setup"
import { renameChat } from "@/lib/chat/meta-actions"
import { archiveChat, deleteChat, pinChat, searchChats, unarchiveChat } from "@/lib/chat/chat-actions"
import type { ChatSearchResult } from "@/lib/chat/chat-files"
import { SEARCH_MAX_QUERY } from "@/lib/chat/limits"
import { draftKey } from "@/lib/chat/thread"
import { prefersReducedMotion } from "@/components/os/motion"
import { Tip } from "@/components/os/tip"
import { panelQuery } from "@/lib/os/company-panel"

/**
 * The sidebar's chat actions: each chat row's menu (Pin to top, Set up…, Rename…, Archive or Unarchive, then Delete…) and Search chats. In both
 * modes, under the assistant's chat exception in AGENTS.md. App data only: nothing here touches a company folder.
 */

export const DELETE_COPY = "It moves to Alacrán's trash. Your company's files and anything you already kept or approved are not changed."
/** Carried across the full load a delete of the chat on screen makes, and announced once by the new chat. */
export const DELETED_NOTE = "Chat deleted. This is a new chat."
const FAILED = "That didn't go through. Try again in a moment."

type Chat = { chatId: string; title: string; pinned?: boolean }

export type ChatRowMenuProps = {
  companyId: string
  chat: Chat
  /** The row is in "Archived": the menu offers Unarchive instead of Archive. */
  archived?: boolean
  /** This chat is the one open on screen: a delete moves to a new chat, the way Clear does. */
  onScreen: boolean
  /** A one-line result for the sidebar's status line; `changed` when the lists need reading again. */
  onChanged: (message: string, changed: boolean) => void
  /** Where keyboard focus goes after Archive, Unarchive or Delete, since this row is about to vanish (New chat). */
  focusElsewhere: () => void
  /** Opens this chat beside others; the sidebar gives it only where that screen is offered. */
  besideHref?: string
  /** The row's link. */
  children: ReactNode
}

/** How far a row is swiped before letting go acts, in px; short of it the row springs back. */
export const SWIPE_COMMIT_PX = 72
/** Past this the row follows at a quarter of the finger's pace, so it never runs off the sidebar. */
const SWIPE_MAX_PX = 150
/** A trackpad swipe has no "let go" event: the gesture has ended once its wheel events pause this long. */
const WHEEL_END_MS = 140

/** Where the row sits for a finger `dx` from where it started: rubber-banded past the stop, and on a side with no
 *  action it barely gives at all. */
export function swipeOffset(dx: number, startAllowed: boolean): number {
  if (dx > 0 && !startAllowed) return Math.min(dx / 6, 12)
  const sign = Math.sign(dx)
  const d = Math.abs(dx)
  return sign * (d <= SWIPE_MAX_PX ? d : SWIPE_MAX_PX + (d - SWIPE_MAX_PX) / 4)
}

/** What letting go at `offset` does: the start action (swiped right), the end action (left), or nothing. */
export function swipeOutcome(offset: number, startAllowed: boolean): "start" | "end" | null {
  if (offset <= -SWIPE_COMMIT_PX) return "end"
  if (offset >= SWIPE_COMMIT_PX && startAllowed) return "start"
  return null
}

/**
 * Swipe a chat like a message in Mail (owner, 2026-12-18): left to archive (or unarchive, in Archived), right to pin
 * or unpin. A two-finger trackpad swipe or a finger on a touch screen; a mouse drag is left alone, since it selects
 * and drags links. The row follows the gesture, a colour fills the gap it opens, and the icon swells once letting go
 * would act. Short of that it springs back. The ⋯ menu offers the same actions, for the keyboard and screen readers.
 */
function useChatSwipe(startAllowed: boolean, act: (side: "start" | "end") => Promise<boolean>) {
  const row = useRef<HTMLDivElement>(null)
  const [offset, setOffset] = useState(0)
  const [moving, setMoving] = useState<"drag" | "settle" | "out">("settle")
  const latest = useRef({ startAllowed, act })
  latest.current = { startAllowed, act }
  const pointer = useRef<{ id: number; x: number; y: number; dragging: boolean } | null>(null)
  const swallowClick = useRef(false)

  const release = (at: number) => {
    const side = swipeOutcome(at, latest.current.startAllowed)
    if (side === "end") {
      // Archive takes the row away: it slides on out, then the lists are read again. A refusal brings it back.
      setMoving("out")
      setOffset(-(row.current?.offsetWidth ?? 240))
      const wait = prefersReducedMotion() ? 0 : 260
      const back = () => {
        setMoving("settle")
        setOffset(0)
      }
      setTimeout(() => {
        // Done, the lists are read again and this row goes; if it is somehow still here a moment later, it comes back.
        void latest.current.act("end").then((ok) => (ok ? setTimeout(back, 1500) : back()), back)
      }, wait)
      return
    }
    setMoving("settle")
    setOffset(0)
    if (side === "start") void latest.current.act("start")
  }

  useEffect(() => {
    const el = row.current
    if (!el) return
    let total = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const onWheel = (event: WheelEvent) => {
      // A vertical scroll is the sidebar's, unless a sideways swipe is already under way on this row.
      if (total === 0 && Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
      event.preventDefault()
      total -= event.deltaX
      const at = swipeOffset(total, latest.current.startAllowed)
      setMoving("drag")
      setOffset(at)
      clearTimeout(timer)
      timer = setTimeout(() => {
        total = 0
        release(at)
      }, WHEEL_END_MS)
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      el.removeEventListener("wheel", onWheel)
      clearTimeout(timer)
    }
  }, [])

  const handlers = {
    onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.pointerType === "mouse") return
      pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
    },
    onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
      const p = pointer.current
      if (!p || p.id !== event.pointerId) return
      const dx = event.clientX - p.x
      const dy = event.clientY - p.y
      if (!p.dragging) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) pointer.current = null
        else if (Math.abs(dx) > 10) {
          p.dragging = true
          event.currentTarget.setPointerCapture(event.pointerId)
        }
        if (!p.dragging) return
      }
      setMoving("drag")
      setOffset(swipeOffset(dx, latest.current.startAllowed))
    },
    onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
      const p = pointer.current
      pointer.current = null
      if (!p?.dragging) return
      swallowClick.current = true
      release(swipeOffset(event.clientX - p.x, latest.current.startAllowed))
    },
    onPointerCancel() {
      if (pointer.current?.dragging) release(0)
      pointer.current = null
    },
    // The finger that swiped lifts over the link: that is not a click on it.
    onClickCapture(event: ReactMouseEvent) {
      if (!swallowClick.current) return
      swallowClick.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
  return { row, offset, moving, handlers }
}

/**
 * A chat row with its ⋯ menu, opened by the button or by a right-click (the context-menu key and Shift+F10 fire
 * the same event). The button sits beside the link, never inside it, so opening the menu never navigates.
 */
export function ChatRowMenu({ companyId, chat, archived = false, onScreen, onChanged, focusElsewhere, besideHref, children }: ChatRowMenuProps) {
  const [open, setOpen] = useState(false)
  // Delete's confirmation opens from a menu item, which closes the menu: so it is controlled, not a trigger.
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Rename's dialog likewise; `name` is the field's text while it is open.
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(chat.title)
  const [settingUp, setSettingUp] = useState(false)
  // After a delete the row is about to vanish: focus is not handed back to it.
  const deleted = useRef(false)
  // Archive or Unarchive was picked: the menu's close hands focus on instead of back to this row's ⋯, which the
  // change unmounts (Radix restores focus after any rAF of ours, so it has to be done here).
  const leaving = useRef(false)
  const more = useRef<HTMLButtonElement>(null)

  const swipe = useChatSwipe(!archived, async (side) => (side === "start" ? togglePinned() : toggleArchive()))
  const armed = Math.abs(swipe.offset) >= SWIPE_COMMIT_PX && (swipe.offset < 0 || !archived)

  async function toggleArchive() {
    const res = await (archived ? unarchiveChat : archiveChat)(companyId, chat.chatId).catch(() => ({ ok: false, message: FAILED }))
    onChanged(res.message, res.ok)
    return res.ok
  }

  async function togglePinned() {
    const res = await pinChat(companyId, chat.chatId, !chat.pinned).catch(() => ({ ok: false, message: FAILED }))
    onChanged(res.message, res.ok)
    return res.ok
  }

  async function saveName() {
    setPending(true)
    setError(null)
    const res = await renameChat(companyId, chat.chatId, name).catch(() => ({ ok: false, message: FAILED }))
    setPending(false)
    if (!res.ok) {
      setError(res.message ?? FAILED)
      return
    }
    setRenaming(false)
    onChanged(res.message ?? "Chat renamed.", true)
  }

  async function confirmDelete() {
    setPending(true)
    setError(null)
    const res = await deleteChat(companyId, chat.chatId).catch(() => ({ ok: false, message: FAILED }))
    if (!res.ok) {
      setPending(false)
      setError(res.message)
      return
    }
    try {
      localStorage.removeItem(draftKey({ companyId, chatId: chat.chatId }))
    } catch {
      // Nothing stored to remove.
    }
    if (onScreen) {
      try {
        sessionStorage.setItem(CLEARED_NOTE_KEY, DELETED_NOTE)
      } catch {
        // The new chat just won't say so.
      }
      // A full load, as Clear does: it rebuilds the sidebar's lists too.
      window.location.replace(`/c/${encodeURIComponent(companyId)}/chat/new${panelQuery(new URLSearchParams(window.location.search))}`)
      return
    }
    deleted.current = true
    setPending(false)
    setConfirming(false)
    onChanged(res.message, true)
  }

  return (
    <div
      ref={swipe.row}
      className="app-sidebar-chat-row"
      data-swipe={swipe.offset !== 0 ? swipe.moving : undefined}
      data-armed={armed || undefined}
      {...swipe.handlers}
      onContextMenu={(event) => {
        // A right-click inside the portalled menu or dialog bubbles here through React: not this row's.
        if (!event.currentTarget.contains(event.target as Node)) return
        event.preventDefault()
        setOpen(true)
      }}
    >
      <div className="app-sidebar-chat-slide" style={swipe.offset !== 0 ? { transform: `translateX(${swipe.offset}px)` } : undefined}>
        {/* Decoration that rides beside the row and is pulled into view by the swipe: the ⋯ menu names the same
            actions in words. */}
        {archived ? null : (
          <span aria-hidden className="app-sidebar-swipe" data-side="start">
            {chat.pinned ? <PinOff /> : <Pin />}
          </span>
        )}
        <span aria-hidden className="app-sidebar-swipe" data-side="end">
          {archived ? <ArchiveRestore /> : <Archive />}
        </span>
      {children}
      <DropdownMenu.Root open={open} onOpenChange={setOpen}>
        <Tip text="More for this chat: pin, set up, rename, archive, or delete it" side="right">
          <DropdownMenu.Trigger asChild>
            <button ref={more} type="button" className="app-sidebar-chat-more" aria-label={`More for ${chat.title}`}>
              <Ellipsis aria-hidden strokeWidth={1.8} />
            </button>
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={4}
            className="glass-menu"
            onCloseAutoFocus={(event) => {
              if (!leaving.current) return
              leaving.current = false
              event.preventDefault()
              focusElsewhere()
            }}
          >
            {archived ? null : (
              <DropdownMenu.Item className="glass-menu-item" onSelect={() => void togglePinned()}>
                {chat.pinned ? "Unpin" : "Pin to top"}
              </DropdownMenu.Item>
            )}
            {besideHref ? (
              <DropdownMenu.Item asChild className="glass-menu-item">
                <Link href={besideHref} prefetch={false}>
                  Open side by side
                </Link>
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Item className="glass-menu-item" onSelect={() => setSettingUp(true)}>
              Set up…
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="glass-menu-item"
              onSelect={() => {
                setName(chat.title)
                setError(null)
                setRenaming(true)
              }}
            >
              Rename…
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="glass-menu-item"
              onSelect={() => {
                leaving.current = true
                void toggleArchive()
              }}
            >
              {archived ? "Unarchive" : "Archive"}
            </DropdownMenu.Item>
            <DropdownMenu.Item className="glass-menu-item" data-destructive="" onSelect={() => setConfirming(true)}>
              Delete…
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      </div>
      <Dialog
        open={renaming}
        onOpenChange={(next) => {
          if (pending) return
          setRenaming(next)
          if (!next) setError(null)
        }}
      >
        <DialogContent>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void saveName()
            }}
            className="grid gap-4"
          >
            <DialogHeader>
              <DialogTitle className="px-8 sm:pl-0">Rename chat</DialogTitle>
              <DialogDescription>Leave it empty to name the chat after its first message again.</DialogDescription>
            </DialogHeader>
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} aria-label="Chat name" autoFocus disabled={pending} />
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
            <DialogFooter className="pb-0.5">
              <Button type="button" variant="outline" onClick={() => setRenaming(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ChatSetupDialog companyId={companyId} chatId={chat.chatId} open={settingUp} onOpenChange={setSettingUp} opener={more} onSaved={(saved) => onChanged(saved.message, true)} />
      <AlertDialog
        open={confirming}
        onOpenChange={(next) => {
          if (pending) return
          setConfirming(next)
          if (!next) setError(null)
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            if (!deleted.current) return
            deleted.current = false
            event.preventDefault()
            focusElsewhere()
          }}
        >
          <AlertDialogHeader>
            {/* Clear of the corner close button: a long chat title ran under it on a phone. */}
            <AlertDialogTitle className="px-8 sm:pl-0">{`Delete “${chat.title}”?`}</AlertDialogTitle>
            <AlertDialogDescription>{DELETE_COPY}</AlertDialogDescription>
          </AlertDialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {/* pb-0.5: room for the primary button's 2px press halo (see chat-controls' Clear dialog). */}
          <AlertDialogFooter className="pb-0.5">
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(event) => {
                // The primitive closes on click; a refusal has to stay in the dialog.
                event.preventDefault()
                void confirmDelete()
              }}
            >
              {pending ? "Deleting…" : "Delete chat"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** "Search chats": Esc with text clears it (and stays in the drawer); with no text, Esc is the drawer's. */
export function ChatSearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="app-sidebar-search">
      <Search aria-hidden strokeWidth={1.8} />
      <input
        ref={input}
        type="search"
        className="glass-menu-search"
        aria-label="Search chats"
        placeholder="Search chats"
        maxLength={SEARCH_MAX_QUERY}
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return
          event.preventDefault()
          event.stopPropagation()
          onChange("")
        }}
      />
      {value ? (
        <Tip text="Clear the search and show every chat (Esc)" side="bottom">
          <button
            type="button"
            className="app-sidebar-search-clear"
            aria-label="Clear search"
            onClick={() => {
              onChange("")
              input.current?.focus()
            }}
          >
            <X aria-hidden strokeWidth={1.8} />
          </button>
        </Tip>
      ) : null}
    </div>
  )
}

export const SEARCH_DELAY_MS = 200

/** The matches for `query`, read after a short pause; the last ones stay up while the next search runs. */
export function ChatSearchResults({ companyId, query, panel = "" }: { companyId: string; query: string; /** The drawer to keep open (panelQuery). */ panel?: string }) {
  const [found, setFound] = useState<{ results: ChatSearchResult[] } | { message: string } | null>(null)
  const [searching, setSearching] = useState(true)

  useEffect(() => {
    let live = true
    setSearching(true)
    const timer = setTimeout(() => {
      searchChats(companyId, query).then(
        (res) => {
          if (!live) return
          setFound(res.ok ? { results: res.results } : { message: res.message })
          setSearching(false)
        },
        () => {
          if (!live) return
          setFound({ message: "Couldn't search your chats. Try again." })
          setSearching(false)
        }
      )
    }, SEARCH_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [companyId, query])

  const results = found && "results" in found ? found.results : []
  const status = searching
    ? "Searching…"
    : found && "message" in found
      ? found.message
      : results.length === 0
        ? "No chats match"
        : `${results.length} ${results.length === 1 ? "chat matches" : "chats match"}`
  return (
    <div className="app-sidebar-results" role="group" aria-label="Search results">
      {results.map((r) => (
        // Plain text children only: a title or snippet is never read as markdown or HTML.
        <Link key={r.chatId} href={`/c/${companyId}/chat/${r.chatId}${panel}`} prefetch={false} className="app-sidebar-result">
          <span className="app-sidebar-result-title">
            <span className="app-sidebar-label">{r.title}</span>
          </span>
          {/* The tag rides the snippet line, so it never takes width from the title. */}
          {r.snippet || r.archived ? (
            <span className="app-sidebar-snippet">
              {r.archived ? <span className="app-sidebar-tag">Archived</span> : null}
              {r.snippet}
            </span>
          ) : null}
        </Link>
      ))}
      <p className={results.length > 0 && !searching ? "sr-only" : "app-sidebar-chat-note"} role="status">
        {status}
      </p>
    </div>
  )
}
