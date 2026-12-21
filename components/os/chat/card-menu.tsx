"use client"

import { useRef } from "react"
import { DropdownMenu } from "radix-ui"
import { Code, Copy, Ellipsis, GitFork, Pin, PinOff, Reply as ReplyIcon, Volume2 } from "lucide-react"
import { Tip } from "@/components/os/tip"

export type CardMenuProps = {
  pinned: boolean
  raw: boolean
  onReply: () => void
  onCopy: () => void
  onRead: () => void
  onRaw: () => void
  onPin: () => void
  onFork: () => void
}

/**
 * A card's "…" menu. Keyboard, focus and Escape come from the dropdown primitive, which returns focus to "…" as it
 * closes; after Reply the message box takes it instead (focusing it from onSelect would be undone by that return).
 */
export function CardMenu(p: CardMenuProps) {
  const trigger = useRef<HTMLButtonElement>(null)
  const replied = useRef(false)
  return (
    <DropdownMenu.Root>
      <Tip text="More: reply, copy, read aloud, or fork the chat from here">
        <DropdownMenu.Trigger asChild>
          <button ref={trigger} type="button" className="chat-card-button" aria-label="More">
            <Ellipsis aria-hidden />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="glass-menu"
          onCloseAutoFocus={(event) => {
            if (!replied.current) return
            replied.current = false
            event.preventDefault()
            trigger.current?.closest(".home-chat")?.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus()
          }}
        >
          <DropdownMenu.Item
            className="glass-menu-item"
            onSelect={() => {
              replied.current = true
              p.onReply()
            }}
          >
            <ReplyIcon aria-hidden />
            <span>Reply</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="glass-menu-item" onSelect={p.onCopy}>
            <Copy aria-hidden />
            <span>Copy message</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="glass-menu-item" onSelect={p.onRead}>
            <Volume2 aria-hidden />
            <span>Read this aloud</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="glass-menu-item" onSelect={p.onRaw}>
            <Code aria-hidden />
            <span>{p.raw ? "Show formatted text" : "Show raw markdown"}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="glass-menu-item" onSelect={p.onPin}>
            {p.pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
            <span>{p.pinned ? "Unpin message" : "Pin message"}</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="glass-menu-item" onSelect={p.onFork}>
            <GitFork aria-hidden />
            <span>Fork conversation from here</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
