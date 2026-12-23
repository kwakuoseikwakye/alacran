"use client"

import { ArrowUp, Pencil, X } from "lucide-react"
import type { QueuedMessage } from "@/lib/chat/thread"
import { Tip } from "@/components/os/tip"

/**
 * The messages typed while the assistant is answering, above the message box in the order they will go. Each can be
 * sent now (the answer in progress stops and this goes next), put back in the box, or removed.
 */
export function QueueStrip({ items, busy, onSendNow, onEdit, onRemove }: { items: QueuedMessage[]; busy: boolean; onSendNow: (id: string) => void; onEdit: (item: QueuedMessage) => void; onRemove: (id: string) => void }) {
  if (items.length === 0) return null
  return (
    <section className="chat-queue" aria-label="Queued messages">
      <p className="chat-queue-head">{busy ? "Up next, once this answer is done" : "Not sent yet"}</p>
      <ol>
        {items.map((m) => (
          <li key={m.id}>
            <span className="chat-queue-text">{m.text}</span>
            <Tip text={busy ? "Stop this answer and send it now" : "Send it now"}>
              <button type="button" aria-label="Send now" onClick={() => onSendNow(m.id)}>
                <ArrowUp aria-hidden />
              </button>
            </Tip>
            <Tip text="Put it back in the box to change it">
              <button type="button" aria-label="Edit" onClick={() => onEdit(m)}>
                <Pencil aria-hidden />
              </button>
            </Tip>
            <Tip text="Don't send it">
              <button type="button" aria-label="Remove" onClick={() => onRemove(m.id)}>
                <X aria-hidden />
              </button>
            </Tip>
          </li>
        ))}
      </ol>
    </section>
  )
}
