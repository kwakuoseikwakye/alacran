"use client"

import { Popover } from "radix-ui"
import { SmilePlus } from "lucide-react"
import { REACTIONS, type Reaction } from "@/lib/chat/thread"
import { burst } from "@/components/os/motion"
import { Tip } from "@/components/os/tip"

/**
 * The smiley on a card: a small popover of the six reactions. They spring up one after another, the one under the
 * pointer lifts, and choosing one closes it with a small burst where it was pressed.
 */
export function ReactionPicker({ onPick }: { onPick: (emoji: Reaction) => void }) {
  return (
    <Popover.Root>
      <Tip text="React to this answer with an emoji">
        <Popover.Trigger asChild>
          <button type="button" className="chat-card-button" aria-label="Add reaction">
            <SmilePlus aria-hidden />
          </button>
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={6} collisionPadding={8} className="glass-menu chat-reaction-picker" aria-label="Reactions">
          {REACTIONS.map((emoji, i) => (
            <Popover.Close key={emoji} asChild>
              <button
                type="button"
                aria-label={`React with ${emoji}`}
                style={{ "--i": i } as React.CSSProperties}
                onClick={(e) => {
                  void burst(e?.currentTarget ?? null, emoji)
                  onPick(emoji)
                }}
              >
                {emoji}
              </button>
            </Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
