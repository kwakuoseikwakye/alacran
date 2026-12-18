"use client"

import { memo, useState } from "react"
import { PureMarkdown } from "@/components/os/pure-markdown"
import { copyText } from "@/lib/copy-text"
import { readAloud, type ReadOptions } from "@/lib/voice/reader"
import { speakableText } from "@/lib/voice/speakable-text"
import { CARD_ID, cardsOf, type Reaction, type ThreadEntry } from "@/lib/chat/thread"
import { CardMenu } from "./card-menu"
import { ReactionPicker } from "./reaction-picker"

/** The answer's own words: markdown structure as React text nodes, never HTML. */
// Memoized on its text: the chat re-renders on every streamed chunk, and without this every earlier answer in the
// thread re-parsed its markdown each time, so a long chat got slower as it went (owner, 2026-12-14: "let the ui
// reactions go smoothly").
export const ChatAnswerText = memo(function ChatAnswerText({ text }: { text: string }) {
  return <PureMarkdown src={text} variant="reading" />
})

export type ChatCardProps = {
  /** `<answer id>#<index>` */
  cardId: string
  text: string
  reactions: Reaction[]
  pinned: boolean
  onReply: () => void
  onReact: (emoji: Reaction) => void
  onPin: () => void
  onFork: () => void
  /** The speaker automatic read-aloud uses; Read this aloud uses it whether or not that is on. */
  readOptions: ReadOptions
}

/** The element id a card is scrolled to by (a card id holds "#", which an id selector would trip on). */
export const cardDomId = (cardId: string) => `card-${cardId.replace("#", "-")}`

/** One card of a saved answer, with its reactions and, on hover or focus, the smiley and the "…" menu. */
export function ChatCard(p: ChatCardProps) {
  const [raw, setRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  // The reaction just added pops in; the ones already there when the chat opened stay still.
  const [fresh, setFresh] = useState<Reaction | null>(null)
  const react = (emoji: Reaction) => {
    setFresh(p.reactions.includes(emoji) ? null : emoji)
    p.onReact(emoji)
  }
  return (
    <div className="chat-card-wrap" id={cardDomId(p.cardId)}>
      <div className="chat-card">{raw ? <pre className="chat-card-raw">{p.text}</pre> : <ChatAnswerText text={p.text} />}</div>
      {p.reactions.length > 0 ? (
        <div className="chat-reactions">
          {p.reactions.map((emoji) => (
            <button key={emoji} type="button" data-new={emoji === fresh || undefined} aria-pressed={true} aria-label={`Remove ${emoji} reaction`} title="Take your reaction off" onClick={() => react(emoji)}>
              {`${emoji} 1`}
            </button>
          ))}
        </div>
      ) : null}
      <div className="chat-card-row" data-copied={copied || undefined}>
        {copied ? (
          <span className="chat-card-copied" role="status">
            Copied
          </span>
        ) : null}
        <ReactionPicker onPick={react} />
        <CardMenu
          pinned={p.pinned}
          raw={raw}
          onReply={p.onReply}
          onCopy={async () => {
            setCopied(await copyText(p.text))
            setTimeout(() => setCopied(false), 1500)
          }}
          onRead={() => void readAloud(speakableText(p.text), p.readOptions)}
          onRaw={() => setRaw(!raw)}
          onPin={p.onPin}
          onFork={p.onFork}
        />
      </div>
    </div>
  )
}

/** A card's text and part number, when its answer is the one shown for its message in this chat; otherwise null. */
export function findCard(thread: ThreadEntry[], cardId: string): { text: string; part: number } | null {
  if (!CARD_ID.test(cardId)) return null
  const [answerId, index] = cardId.split("#")
  const answer = thread.find((e) => e.answer?.id === answerId)?.answer
  const text = answer ? cardsOf(answer)[Number(index)] : undefined
  return text === undefined ? null : { text, part: Number(index) + 1 }
}

/** About the first 60 characters, on one line, as words rather than markdown. */
export function snippet(text: string, max = 60): string {
  const line = speakableText(text).replace(/\s+/g, " ").trim()
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line
}

export const replyingLabel = (text: string) => `Replying to: ${snippet(text)}`

/** Under a message that replies to a card: "↩ part n", only when that card is in this chat. */
export function replyPartLabel(thread: ThreadEntry[], cardId: string | undefined): string | null {
  const card = cardId ? findCard(thread, cardId) : null
  return card ? `↩ part ${card.part}` : null
}

/** Fork's result: the new chat's address, or the sentence to show. */
export function forkOutcome(companyId: string, r: { ok: true; chatId: string } | { ok: false; message: string }): { href: string } | { message: string } {
  return r.ok ? { href: `/c/${encodeURIComponent(companyId)}/chat/${encodeURIComponent(r.chatId)}` } : { message: r.message }
}
