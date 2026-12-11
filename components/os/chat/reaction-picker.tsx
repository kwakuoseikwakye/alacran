"use client"

import { Popover } from "radix-ui"
import { SmilePlus } from "lucide-react"
import { REACTIONS, type Reaction } from "@/lib/chat/thread"

/** The smiley on a card: a small popover of the six reactions. Choosing one closes it. */
export function ReactionPicker({ onPick }: { onPick: (emoji: Reaction) => void }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="chat-card-button" aria-label="Add reaction" title="Add reaction">
          <SmilePlus aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={6} collisionPadding={8} className="glass-menu chat-reaction-picker" aria-label="Reactions">
          {REACTIONS.map((emoji) => (
            <Popover.Close key={emoji} asChild>
              <button type="button" aria-label={`React with ${emoji}`} onClick={() => onPick(emoji)}>
                {emoji}
              </button>
            </Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
