"use client"

import { useId, useState } from "react"
import Link from "next/link"
import type { ConnectedTool } from "@/lib/tools/connected"
import { BrandLogo } from "@/lib/os/connectors/brand-logos"
import { TERMINAL_ONLY_NOTE, TOOLS_IN_CHAT_RULE } from "@/lib/assistant/basics"

/**
 * The small chip under the message bar: which tools the assistant may use
 * (granted AND connected right now), as "Tools: none", "Tools: Figma" or
 * "Tools: Terminal only". Tapping it shows the one sentence on how the
 * assistant uses them — with no tools too, since it describes the assistant,
 * not a tool (AC14). That sentence is true only where the executor enforces the
 * tool scope; anywhere else the honest note is that tools work from Terminal
 * only. With nothing switched on, "Switch on" sits beside it. The sentence
 * opens on its own line under the row, so nothing beside the chip moves.
 */
export function ToolsLine({
  tools,
  granted,
  canUseInChat,
  toolsHref,
}: {
  tools: ConnectedTool[]
  granted: string[]
  canUseInChat: boolean
  /** Where tools are switched on; null where nothing may be edited (an external company). */
  toolsHref: string | null
}) {
  const chips = canUseInChat ? tools.filter((t) => granted.includes(t.id)) : []
  const none = canUseInChat && chips.length === 0
  const sentence = !canUseInChat ? TERMINAL_ONLY_NOTE : none ? `No tools switched on for your assistant. ${TOOLS_IN_CHAT_RULE}` : TOOLS_IN_CHAT_RULE
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="chat-tools-line">
      <button type="button" className="chat-tools-chip" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        Tools:{" "}
        {!canUseInChat ? (
          "Terminal only"
        ) : none ? (
          "none"
        ) : (
          <span className="chat-tools-names">
            {chips.map((t) => (
              <span key={t.id}>
                <BrandLogo slug={t.name} name={t.label} size={14} />
                {t.label}
              </span>
            ))}
          </span>
        )}
      </button>
      {none && toolsHref ? (
        <>
          <span aria-hidden>·</span>
          <Link href={toolsHref}>Switch on</Link>
        </>
      ) : null}
      <p id={id} className="chat-tools-sentence" hidden={!open}>
        {sentence}
      </p>
    </div>
  )
}
