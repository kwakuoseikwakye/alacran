import Link from "next/link"
import type { Tray } from "@/lib/os/waiting"
import type { ToolActionView } from "@/components/os/tool-action-card"
import { ToolActionCard } from "@/components/os/tool-action-card"
import { SaveCard } from "@/components/os/chat/save-card"
import { TasksBoard } from "@/components/os/tasks-board"
import { TrayFit } from "@/components/os/chat/tray-fit"

/**
 * "Waiting for your OK", pinned above the conversation: facts with no chat,
 * this chat's items older than what is loaded, every pending review, and a
 * link row for each item waiting in another chat. Shown only while something
 * waits; folds to one line with the count. Native <details>, so whatever the
 * person toggled survives the 15-second refresh. Every card is built from the
 * app's own stores and calls the same server actions Approvals did.
 */
export function WaitingTray({
  companyId,
  tray,
  actions,
  open,
}: {
  companyId: string
  tray: Tray
  /** The store's actions as cards, by id. */
  actions: Record<string, ToolActionView>
  open: boolean
}) {
  if (tray.count === 0) return null
  // The header counts what opening it lists; cards already in this chat are named, not counted twice.
  const listed = tray.facts.length + tray.actions.length + tray.reviews.length + tray.elsewhere.length
  const inline = tray.count - listed
  if (listed === 0) return <p className="waiting-tray waiting-tray-line">Waiting for your OK · {inline} in this chat</p>
  return (
    <details className="waiting-tray" open={open || undefined}>
      <summary>
        Waiting for your OK · {listed}
        {inline > 0 ? ` here, ${inline} in this chat` : ""}
      </summary>
      <div className="waiting-tray-body">
        {tray.facts.map((p) => (
          <SaveCard key={p.id} companyId={companyId} proposal={p} />
        ))}
        {tray.actions.map((a) => (actions[a.id] ? <ToolActionCard key={a.id} companyId={companyId} action={actions[a.id]} /> : null))}
        {tray.reviews.length > 0 ? <TasksBoard reviews={tray.reviews} /> : null}
        {tray.elsewhere.length > 0 ? (
          <ul className="waiting-tray-elsewhere">
            {tray.elsewhere.map((e, i) => (
              <li key={`${e.chatId}-${i}`}>
                {e.summary} <Link href={`/c/${encodeURIComponent(companyId)}/chat/${e.chatId}`}>Open its chat</Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <TrayFit />
    </details>
  )
}
