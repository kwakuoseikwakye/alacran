"use client"

import { useEffect, useId, useState } from "react"
import Link from "next/link"
import type { ConnectedTool } from "@/lib/tools/connected"
import type { ChatApps } from "@/lib/connect/connected-apps"
import { getChatApps } from "@/lib/connect/connected-apps-action"
import { BrandLogo } from "@/lib/os/connectors/brand-logos"
import { APPS_IN_CHAT_RULE, TOOLS_IN_CHAT_RULE } from "@/lib/assistant/basics"

type Props = {
  tools: ConnectedTool[]
  granted: string[]
  /** Whether this company's AI can use the online tools (`tools`) in a chat. The apps reached by a command always can be. */
  canUseInChat: boolean
  /** Where tools are switched on; null where nothing may be edited (an external company). */
  toolsHref: string | null
}

const APPS_PAGE = "/system/connectors"

/**
 * The small chip under the message bar: which connected apps the assistant can use in this chat, as "Apps: GitHub,
 * Figma" or "Apps: none". Two kinds are named together: the ones it reaches with a command once they are connected
 * (Google, Outlook, GitHub, Beeper), and online tools that are connected AND switched on for it. Tapping it shows how
 * it uses them, on a line of its own, so nothing beside the chip moves. One link sits beside it when something is
 * left to do. `apps` undefined is "still asking", and says nothing rather than "none".
 */
export function ToolsChip({ tools, granted, canUseInChat, toolsHref, apps }: Props & { apps: ChatApps | undefined }) {
  const byCommand = (apps?.apps ?? []).filter((a) => a.id !== "notion").map((a) => ({ id: a.id as string, slug: a.id as string, label: a.label }))
  const online = canUseInChat ? tools.filter((t) => granted.includes(t.id)).map((t) => ({ id: t.id, slug: t.name, label: t.label })) : []
  const chips = [...byCommand, ...online]
  const waiting = canUseInChat ? tools.filter((t) => !granted.includes(t.id)).map((t) => t.label) : []
  const none = apps !== undefined && chips.length === 0
  const missing = apps?.googleMissing?.join(" and ")
  const sentence = [
    chips.length > 0 ? (byCommand.length > 0 ? APPS_IN_CHAT_RULE : TOOLS_IN_CHAT_RULE) : none ? "No connected app your assistant can use in a chat." : "",
    waiting.length > 0 ? `Connected but not switched on for it: ${waiting.join(", ")}.` : "",
    !canUseInChat && tools.length > 0 ? `This company’s AI can use ${tools.map((t) => t.label).join(", ")} from Terminal only.` : "",
    missing ? `This company uses Google as ${missing}, which isn’t signed in on this computer.` : "",
  ]
    .filter(Boolean)
    .join(" ")
  const todo = missing
    ? { href: APPS_PAGE, label: "Sign in to Google" }
    : waiting.length > 0 && toolsHref
      ? { href: toolsHref, label: waiting.length === 1 ? `Switch on ${waiting[0]}` : "Switch on more" }
      : none
        ? { href: APPS_PAGE, label: "Connect an app" }
        : null
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="chat-tools-line">
      <button type="button" className="chat-tools-chip" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {chips.length > 0 ? (
          <>
            Apps:{" "}
            <span className="chat-tools-names">
              {chips.map((t) => (
                <span key={t.id}>
                  <BrandLogo slug={t.slug} name={t.label} size={14} />
                  {t.label}
                </span>
              ))}
            </span>
          </>
        ) : none ? (
          "Apps: none"
        ) : (
          "Apps"
        )}
      </button>
      {todo ? (
        <>
          <span aria-hidden>·</span>
          <Link href={todo.href}>{todo.label}</Link>
        </>
      ) : null}
      <p id={id} className="chat-tools-sentence" hidden={!open}>
        {sentence || "Checking which apps are connected."}
      </p>
    </div>
  )
}

/** What each company's chats were last told, so moving between chats doesn't blank the names while it asks again. */
const known = new Map<string, ChatApps>()

/** The chip, asking what is connected when the chat opens: never on a page render, since each answer is a CLI call. */
export function ToolsLine({ companyId, ...props }: Props & { companyId: string }) {
  const [apps, setApps] = useState(() => known.get(companyId))
  useEffect(() => {
    let here = true
    void getChatApps(companyId)
      .then((found) => {
        known.set(companyId, found)
        if (here) setApps(found)
      })
      .catch(() => {})
    return () => {
      here = false
    }
  }, [companyId])
  return <ToolsChip {...props} apps={apps} />
}
