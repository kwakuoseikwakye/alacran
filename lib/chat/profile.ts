import { hidesText } from "@/lib/hidden-text"

/**
 * A chat set up like a bot (owner, 2026-12-14): an icon, a focus it starts from and one standing instruction, beside
 * the name every chat can carry. Kept in the chat's marks file (meta.ts). There is no memory here on purpose: every
 * chat reads and writes the company's one memory. Pure, so the dialog and the server share it.
 */
export const CHAT_ICON_IDS = [
  "briefcase", "megaphone", "chart", "money", "cart", "users", "support", "mail",
  "calendar", "pen", "book", "idea", "target", "rocket", "code", "palette",
] as const
export type ChatIconId = (typeof CHAT_ICON_IDS)[number]
export type ChatFocus = { kind: "department" | "skill"; id: string }
export type ChatProfile = { icon?: ChatIconId; focus?: ChatFocus; instruction?: string }

export const INSTRUCTION_MAX = 300
const FOCUS_ID_MAX = 100

export const isChatIcon = (x: unknown): x is ChatIconId => (CHAT_ICON_IDS as readonly unknown[]).includes(x)
export const isChatFocus = (x: unknown): x is ChatFocus => {
  const f = x as ChatFocus | null
  return !!f && typeof f === "object" && (f.kind === "department" || f.kind === "skill") && typeof f.id === "string" && f.id !== "" && f.id.length <= FOCUS_ID_MAX && !hidesText(f.id)
}

/** The setup in a stored marks file, each field kept only when it is one this app would have written. */
export function profileFrom(stored: Record<string, unknown>): ChatProfile {
  const { icon, focus, instruction } = stored
  return {
    ...(isChatIcon(icon) ? { icon } : {}),
    ...(isChatFocus(focus) ? { focus: { kind: focus.kind, id: focus.id } } : {}),
    ...(typeof instruction === "string" && instruction && instruction.length <= INSTRUCTION_MAX && !hidesText(instruction) ? { instruction } : {}),
  }
}

export const isSetUp = (p: ChatProfile): boolean => Boolean(p.icon || p.focus || p.instruction)
