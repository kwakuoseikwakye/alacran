"use client"

import { PinOff } from "lucide-react"
import type { ThreadEntry } from "@/lib/chat/thread"
import { cardDomId, findCard, snippet } from "./chat-card"
import { Tip } from "@/components/os/tip"

export type PinnedCard = { cardId: string; label: string }

/** The chat's pins in the order they were pinned, each labelled by its card; a pin not in this chat is left out. */
export function pinnedCards(pins: string[], thread: ThreadEntry[]): PinnedCard[] {
  return pins.flatMap((cardId) => {
    const card = findCard(thread, cardId)
    return card ? [{ cardId, label: snippet(card.text) }] : []
  })
}

/** Scrolls to a card and flashes it once; jumps without the flash under reduced motion. Read on the click, never in render. */
export function goToCard(
  cardId: string,
  deps: { doc: Document; reduced: boolean } = { doc: document, reduced: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false }
): void {
  const el = deps.doc.getElementById(cardDomId(cardId))
  if (!el) return
  el.scrollIntoView({ behavior: deps.reduced ? "auto" : "smooth", block: "center" })
  if (deps.reduced) return
  el.setAttribute("data-flash", "")
  el.addEventListener("animationend", () => el.removeAttribute("data-flash"), { once: true })
}

/** "📌 2 pinned" at the top of the chat, opening to the pins; choosing one goes to it. Nothing when there are none. */
export function PinnedStrip({ pins, onGo, onUnpin }: { pins: PinnedCard[]; onGo: (cardId: string) => void; onUnpin: (cardId: string) => void }) {
  if (pins.length === 0) return null
  return (
    <details className="pinned-strip">
      <summary>{`📌 ${pins.length} pinned`}</summary>
      <ul>
        {pins.map((pin) => (
          <li key={pin.cardId}>
            <button type="button" onClick={() => onGo(pin.cardId)}>
              {pin.label}
            </button>
            <Tip text="Unpin: take this off the strip. The message stays in the chat">
              <button type="button" aria-label="Unpin" onClick={() => onUnpin(pin.cardId)}>
                <PinOff aria-hidden />
              </button>
            </Tip>
          </li>
        ))}
      </ul>
    </details>
  )
}
