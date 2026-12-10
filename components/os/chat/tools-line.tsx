import Link from "next/link"
import type { ConnectedTool } from "@/lib/tools/connected"
import { BrandLogo } from "@/lib/os/connectors/brand-logos"
import { TERMINAL_ONLY_NOTE, TOOLS_IN_CHAT_RULE } from "@/lib/assistant/basics"

/**
 * The line under the message bar: the tools the assistant may use (granted AND
 * connected right now), and one sentence on how it uses them — with no tools too,
 * since it describes the assistant, not a tool (AC14). That sentence is
 * true only where the executor enforces the tool scope; anywhere else the
 * honest note is that tools work from Terminal only. It also carries the
 * one-click way into the company's skills (opened beside the chat), in every
 * branch, because the header holds only the name and the AI chip. Pure.
 */
export function ToolsLine({
  tools,
  granted,
  canUseInChat,
  toolsHref,
  skillsHref,
}: {
  tools: ConnectedTool[]
  granted: string[]
  canUseInChat: boolean
  /** Where tools are switched on; null where nothing may be edited (an external company). */
  toolsHref: string | null
  /** Opens the skills list beside this chat (`?skills=1`); kept in place, so the chat never jumps. */
  skillsHref?: string
}) {
  const chips = tools.filter((t) => granted.includes(t.id))
  const skills = skillsHref ? (
    <>
      {" "}
      <Link className="chat-skills-link" href={skillsHref} scroll={false}>
        Skills
      </Link>
    </>
  ) : null
  if (!canUseInChat) {
    return (
      <p className="chat-tools-line">
        {TERMINAL_ONLY_NOTE}
        {skills}
      </p>
    )
  }
  if (chips.length === 0) {
    return (
      <p className="chat-tools-line">
        No tools switched on for your assistant. {TOOLS_IN_CHAT_RULE}
        {toolsHref ? <> <Link href={toolsHref}>Switch one on</Link></> : null}
        {skills}
      </p>
    )
  }
  return (
    <div className="chat-tools-line">
      <ul aria-label="Tools your assistant may use">
        {chips.map((t) => (
          <li key={t.id}>
            <BrandLogo slug={t.name} name={t.label} size={16} />
            {t.label}
          </li>
        ))}
      </ul>
      <p>
        {TOOLS_IN_CHAT_RULE}
        {skills}
      </p>
    </div>
  )
}
