import type { ReactNode } from "react"
import { DiffView } from "@/components/diff-view"
import type { ChatCard } from "@/lib/chat/thread"
import { MEMORY_DIR, permissionVerb } from "@/lib/chat-engine/types"
import { OUTSIDE_TEXT_DIRS } from "@/lib/outside-text"

/** What a command names that the person should look at twice: the key files, the company memory, outside text. */
export const PROTECTED_PATHS = ["secrets/", MEMORY_DIR, ...OUTSIDE_TEXT_DIRS]

type PermissionCardData = Extract<ChatCard, { kind: "permission" }>
const SETTLED: Record<Exclude<PermissionCardData["outcome"], "pending">, string> = { allowed: "Allowed", denied: "Denied", expired: "Expired" }

/** The command's text with every protected path in it marked, and whether there was one. */
function marked(text: string, protectedPaths: string[]): { node: ReactNode; hit: boolean } {
  const found = protectedPaths.filter((p) => p && text.includes(p))
  if (found.length === 0) return { node: text, hit: false }
  const escaped = found.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "g"))
  return { node: parts.map((part, i) => (found.includes(part) ? <mark key={i}>{part}</mark> : part)), hit: true }
}

/**
 * One step the agent asked to take, waiting on the person. Pending: what it wants to do, Deny and Allow. Settled:
 * one line. A command that names a protected path (the key files, the company memory, outside text) says so.
 */
export function PermissionCard({
  card,
  protectedPaths,
  diff,
  onAnswer,
}: {
  card: PermissionCardData
  protectedPaths: string[]
  /** The change an edit or create asks to make, so Allow covers what was shown. */
  diff?: { before: string; after: string }
  onAnswer: (allow: boolean) => void
}) {
  const isCommand = card.verb === permissionVerb("command")
  const { node, hit } = isCommand ? marked(card.target, protectedPaths) : { node: card.target, hit: false }
  if (card.outcome !== "pending") {
    return (
      <section className="save-card save-card-settled permission-card" data-status={card.outcome} aria-label={SETTLED[card.outcome]}>
        <p>
          {SETTLED[card.outcome]} · {card.verb} {card.target}
        </p>
      </section>
    )
  }
  return (
    <section className="save-card permission-card" data-status="pending" aria-label="Your assistant is asking">
      <p>
        Your assistant wants to {card.verb} {isCommand ? <code>{node}</code> : node}
      </p>
      {hit ? <p className="save-card-outside">This names a protected file.</p> : null}
      {diff ? <DiffView oldText={diff.before} newText={diff.after} /> : null}
      <div className="save-card-actions">
        <button type="button" onClick={() => onAnswer(false)}>
          Deny
        </button>
        <button type="button" className="save-card-keep" onClick={() => onAnswer(true)}>
          Allow
        </button>
      </div>
    </section>
  )
}
