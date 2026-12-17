"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { Ellipsis, Search, X } from "lucide-react"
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
  /** The row's link. */
  children: ReactNode
}

/**
 * A chat row with its ⋯ menu, opened by the button or by a right-click (the context-menu key and Shift+F10 fire
 * the same event). The button sits beside the link, never inside it, so opening the menu never navigates.
 */
export function ChatRowMenu({ companyId, chat, archived = false, onScreen, onChanged, focusElsewhere, children }: ChatRowMenuProps) {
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

  async function toggleArchive() {
    const res = await (archived ? unarchiveChat : archiveChat)(companyId, chat.chatId).catch(() => ({ ok: false, message: FAILED }))
    onChanged(res.message, res.ok)
  }

  async function togglePinned() {
    const res = await pinChat(companyId, chat.chatId, !chat.pinned).catch(() => ({ ok: false, message: FAILED }))
    onChanged(res.message, res.ok)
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
      window.location.replace(`/c/${encodeURIComponent(companyId)}/chat/new`)
      return
    }
    deleted.current = true
    setPending(false)
    setConfirming(false)
    onChanged(res.message, true)
  }

  return (
    <div
      className="app-sidebar-chat-row"
      onContextMenu={(event) => {
        // A right-click inside the portalled menu or dialog bubbles here through React: not this row's.
        if (!event.currentTarget.contains(event.target as Node)) return
        event.preventDefault()
        setOpen(true)
      }}
    >
      {children}
      <DropdownMenu.Root open={open} onOpenChange={setOpen}>
        <DropdownMenu.Trigger asChild>
          <button ref={more} type="button" className="app-sidebar-chat-more" aria-label={`More for ${chat.title}`} title="More actions for this chat">
            <Ellipsis aria-hidden strokeWidth={1.8} />
          </button>
        </DropdownMenu.Trigger>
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
        <button
          type="button"
          className="app-sidebar-search-clear"
          aria-label="Clear search"
          title="Clear search"
          onClick={() => {
            onChange("")
            input.current?.focus()
          }}
        >
          <X aria-hidden strokeWidth={1.8} />
        </button>
      ) : null}
    </div>
  )
}

export const SEARCH_DELAY_MS = 200

/** The matches for `query`, read after a short pause; the last ones stay up while the next search runs. */
export function ChatSearchResults({ companyId, query }: { companyId: string; query: string }) {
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
        <Link key={r.chatId} href={`/c/${companyId}/chat/${r.chatId}`} prefetch={false} className="app-sidebar-result">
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
