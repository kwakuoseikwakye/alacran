import type { ChatIconId } from "@/lib/chat/profile"

export type NavItem = {
  slug: string
  label: string
  /** A lucide-react export name. Resolved in the component so this module
   *  carries no JSX and stays testable under vitest's node environment. */
  icon: string
  scope: "company" | "system"
  advancedOnly?: boolean
  href?: string
}

export type NavGroup = { id: string; label: string; items: NavItem[] }

/** The word is "Companies" everywhere the app speaks to a user, so a company
 *  route is what a destination means unless it is explicitly machine-wide. */

/**
 * `advancedOnly` hides an item in simple mode. What stays in simple mode is
 * what a business owner has a word for. Terminal assumes terminal literacy, so
 * only advanced mode lists it, and Side by side with it. Skills is in both modes: it opens the skills list
 * beside the chat (`/c/<c>/skills` redirects to `chat?skills=1`).
 *
 * The sidebar renders the assistant's chats from data and then only the foot;
 * there is no Home item, because Home is the chat. The company's pages open from the company switcher and the
 * chat's name menu (`companyPageLinks`), two clicks from the chat at every width; Company profile is also the
 * foot's first row.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "company",
    label: "Company",
    items: [
      { slug: "records", label: "Records", icon: "FolderTree", scope: "company" },
      { slug: "skills", label: "Skills", icon: "Sparkles", scope: "company" },
    ],
  },
  // Pinned to the sidebar's foot.
  {
    id: "foot",
    label: "Tools and preferences",
    items: [
      // Back in the sidebar, on top of Apps (owner, 2026-12-18); still in the switcher and name menu too.
      { slug: "agents", label: "Company profile", icon: "Building2", scope: "company" },
      { slug: "connectors", label: "Apps", icon: "Plug", scope: "system" }, // was "Connected tools" (owner, 2026-12-18)
      { slug: "side-by-side", advancedOnly: true, label: "Side by side", icon: "Columns2", scope: "company" },
      { slug: "terminal", advancedOnly: true, label: "Terminal", icon: "Terminal", scope: "company" },
      { slug: "settings", label: "Preferences", icon: "Settings", scope: "system" },
    ],
  },
]

/** The phone's first tab: the assistant's newest chat, through /chat's redirect. */
export const CHAT_ITEM: NavItem = { slug: "chat", label: "Chat", icon: "MessageCircle", scope: "company" }

/** The assistant as the sidebar shows it: at most eight of its newest chats, and whether it has more. */
export type SidebarAssistant = {
  name: string
  chats: Array<{ chatId: string; title: string; updatedAt: string; unread?: boolean; pinned?: boolean; icon?: ChatIconId }>
  more: boolean
  /** At least one chat is archived, so the sidebar offers "Archived". */
  hasArchived?: boolean
}
export const SIDEBAR_CHATS = 8
/** The chats the sidebar shows before "All chats": every pinned one, then the newest eight others. */
export function sidebarHead<C extends { pinned?: boolean }>(chats: C[]): { head: C[]; more: boolean } {
  const rest = chats.filter((c) => !c.pinned)
  return { head: [...chats.filter((c) => c.pinned), ...rest.slice(0, SIDEBAR_CHATS)], more: rest.length > SIDEBAR_CHATS }
}

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items)

export function hrefFor(item: NavItem, companyId: string | null): string {
  if (item.href) return item.href
  if (item.scope === "system") return `/system/${item.slug}`
  return companyId ? `/c/${companyId}/${item.slug}` : "/"
}

/**
 * Which nav item a URL lights up. Matches the segment after the company id (or
 * after /system), so a deep link like /c/acme/files/notes/todo.md still marks
 * Files rather than nothing.
 */
export function activeItem(pathname: string, search = ""): NavItem | null {
  void search
  if (pathname === "/") return ALL_ITEMS.find((i) => i.slug === "companies") ?? null
  const segments = pathname.split("/").filter(Boolean)
  let slug: string | undefined
  if (segments[0] === "c") slug = segments[2]
  else if (segments[0] === "system") slug = segments[1]
  if (!slug) return null
  if (segments[0] === "c" && slug === "chat") return CHAT_ITEM
  return ALL_ITEMS.find((i) => i.slug === slug) ?? null
}

/**
 * The phone strip's links: Chat and Connected tools. The shell adds Menu,
 * which opens the whole sidebar (and the switcher with the company's pages),
 * so the strip itself is the same in both modes.
 */
export function mobileNavItems(): NavItem[] {
  return [CHAT_ITEM, ALL_ITEMS.find((item) => item.slug === "connectors")!]
}

/** The company's own pages, for the switcher and the chat's name menu, in both modes. */
export function companyPageLinks(companyId: string, advanced: boolean): Array<{ label: string; href: string }> {
  const company = [...(visibleGroups(advanced).find((g) => g.id === "company")?.items ?? []), ALL_ITEMS.find((i) => i.slug === "agents")!]
  return company.map((item) => ({ label: item.label, href: hrefFor(item, companyId) }))
}

export function visibleGroups(advanced: boolean): NavGroup[] {
  return NAV_GROUPS
    .map((g) => ({ ...g, items: advanced ? g.items : g.items.filter((i) => !i.advancedOnly) }))
    .filter((g) => g.items.length > 0)
}
