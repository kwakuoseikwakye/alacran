import type { ChatCard } from "@/lib/chat/thread"
import { GATE_ROW_LABEL } from "@/lib/chat-engine/gate"

type GateCardData = Extract<ChatCard, { kind: "gate" }>

/**
 * The assistant stopped at a gate row (money, contracts, irreversible steps, publication, credentials) with its
 * finished draft. Nothing happens until Approve, which sends the approval as the next message; Not now only
 * settles the card. Settled, it stays as one line.
 */
export function GateCard({ card, onSettle }: { card: GateCardData; onSettle: (approve: boolean) => void }) {
  const header = `Stop at the gate · ${GATE_ROW_LABEL[card.row]}`
  if (card.outcome !== "pending") {
    const word = card.outcome === "approved" ? "Approved" : "Not now"
    return (
      <section className="save-card save-card-settled gate-card" data-status={card.outcome} aria-label={header}>
        <p>
          {word} · {card.title}
        </p>
      </section>
    )
  }
  return (
    <section className="save-card gate-card" data-status="pending" aria-label={header}>
      <p className="gate-card-row">{header}</p>
      <h3>{card.title}</h3>
      <details className="gate-card-draft">
        <summary>The draft</summary>
        <div>{card.draft}</div>
      </details>
      <p className="save-card-because">If you approve: {card.next}</p>
      <div className="save-card-actions">
        <button type="button" onClick={() => onSettle(false)}>
          Not now
        </button>
        <button type="button" className="save-card-keep" onClick={() => onSettle(true)}>
          Approve
        </button>
      </div>
    </section>
  )
}
