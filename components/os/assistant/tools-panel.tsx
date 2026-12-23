"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { setAssistantTool } from "@/lib/assistant/actions"
import type { ConnectedTool } from "@/lib/tools/connected"
import { SWITCH_OFF_EDGE } from "./routines-panel"

import { TERMINAL_ONLY_NOTE } from "@/lib/assistant/basics"

// Lives in basics (client-safe, so a server component can import it); re-exported for this panel's callers.
export { TERMINAL_ONLY_NOTE }

/** What a tool's row says under its name. Pure, so it is testable without a DOM. */
export function toolRowState(tool: ConnectedTool | undefined, canUseInChat: boolean): { note: string; stale: boolean } {
  if (!tool) return { note: "No longer connected. It is ignored in chat.", stale: true }
  if (!canUseInChat) return { note: TERMINAL_ONLY_NOTE, stale: false }
  // Pages read Composio's tool list from the cache only, so an empty one means "not read yet", never "can't read".
  if (tool.kind === "composio" && !tool.readTools.length) return { note: "Reads in chat · Anything that sends or changes waits for your OK in the chat", stale: false }
  if (tool.inChat === "custom") return { note: "Custom tool: it can’t read in chat yet; actions it drafts wait for your OK in the chat.", stale: false }
  return { note: `Reads in chat: ${tool.readTools.length} tools · Anything that sends or changes waits for your OK in the chat`, stale: false }
}

/** One toggle per connected tool, plus a Remove for a grant whose tool has gone. Each switch saves at once. */
export function ToolsPanel({ companyId, tools, granted, canUseInChat, editable }: { companyId: string; tools: ConnectedTool[]; granted: string[]; canUseInChat: boolean; editable: boolean }) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const stale = granted.filter((id) => !tools.some((t) => t.id === id))
  const rows = [...tools.map((t) => ({ id: t.id, tool: t as ConnectedTool | undefined })), ...stale.map((id) => ({ id, tool: undefined }))]
  const set = (id: string, on: boolean) =>
    start(async () => {
      const res = await setAssistantTool(companyId, id, on)
      setError(res.ok ? null : res.message)
      if (res.ok) router.refresh()
    })
  if (!rows.length) return <p className="text-sm">No connected tools yet. Add one on the Apps page, then let the assistant use it here.</p>
  return (
    <div className="grid gap-3">
      <ul className="grid gap-2">
        {rows.map(({ id, tool }) => {
          const state = toolRowState(tool, canUseInChat)
          return (
            <li key={id} className="flex items-center justify-between gap-3 rounded-md border border-os-border p-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{tool?.label ?? id}</p>
                <p className="text-muted-foreground">{state.note}</p>
              </div>
              {state.stale ? (
                <Button type="button" variant="outline" disabled={pending || !editable} onClick={() => set(id, false)}>Remove</Button>
              ) : (
                <Switch checked={granted.includes(id)} className={SWITCH_OFF_EDGE} disabled={pending || !editable} aria-label={`Let the assistant use ${tool?.label ?? id}`} onCheckedChange={(on) => set(id, on)} />
              )}
            </li>
          )
        })}
      </ul>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </div>
  )
}
