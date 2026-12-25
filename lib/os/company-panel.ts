/**
 * The company's Files and Skills, beside the chat or chats on screen (`?files=1`, `?skills=1`). They are the company's,
 * not one chat's (owner, 2026-12-25), so their two buttons are in the toolbar, and what is open stays open from one
 * chat to the next.
 */
export type CompanyPanel = "files" | "skills"
type Search = Pick<URLSearchParams, "get">

/** What an address has open: one at a time, and Skills wins if it asks for both. */
export const openPanel = (search: Search): CompanyPanel | null => (search.get("skills") === "1" ? "skills" : search.get("files") === "1" ? "files" : null)

/** The part of an address another chat takes over, so the drawer stays open: that and nothing else. */
export function panelQuery(search: Search): string {
  const open = openPanel(search)
  return open ? `?${open}=1` : ""
}

/** The screens a panel opens beside: a chat, and Side by side. */
export const showsPanels = (pathname: string): boolean => /^\/c\/[^/]+\/(chat\/[^/]+|side-by-side)\/?$/.test(pathname)
