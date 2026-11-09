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
 * what a business owner has a word for. Terminal and Skills assume terminal
 * literacy, so only advanced mode lists them.
 *
 * The sidebar (Ruling 9) renders the company's bots ABOVE these from data —
 * each bot is a row and the open bot's chats fold beneath it — so there is no
 * Home item: Home is the first bot. Then the company's pages, then the foot.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "company",
    label: "Company",
    items: [
      { slug: "brain", label: "What Alacrán knows", icon: "Brain", scope: "company" },
      { slug: "records", label: "Records", icon: "FolderTree", scope: "company" },
      { slug: "tasks", label: "Approvals", icon: "CircleCheck", scope: "company" },
      { slug: "agents", label: "Company profile", icon: "Building2", scope: "company" },
    ],
  },
  // Pinned to the sidebar's foot. Terminal is the phone nav's "More" tab.
  {
    id: "foot",
    label: "Tools and preferences",
    items: [
      { slug: "connectors", label: "Connected tools", icon: "Plug", scope: "system" },
      { slug: "terminal", advancedOnly: true, label: "Terminal", icon: "Terminal", scope: "company" },
      { slug: "skills", advancedOnly: true, label: "Skills", icon: "Sparkles", scope: "company" },
      { slug: "settings", label: "Preferences", icon: "Settings", scope: "system" },
    ],
  },
]

/** The phone's first tab: the company's first bot, through /dashboard's redirect. */
export const CHAT_ITEM: NavItem = { slug: "dashboard", label: "Chat", icon: "MessageCircle", scope: "company" }

/** A bot as the sidebar shows it: at most eight of its newest chats, and whether it has more. */
export type SidebarBot = {
  slug: string
  name: string
  color: string
  chats: Array<{ chatId: string; title: string; updatedAt: string; unread?: boolean }>
  more: boolean
}
export const SIDEBAR_CHATS = 8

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
  if (segments[0] === "c" && (slug === "bots" || slug === "dashboard")) return CHAT_ITEM
  return ALL_ITEMS.find((i) => i.slug === slug) ?? null
}

/**
 * The phone strip's links (Ruling 9, fix round 1): Chat, Approvals, Records.
 * The shell adds Menu, which opens the whole sidebar — Terminal included in
 * advanced mode — so the strip itself is the same in both modes.
 */
export function mobileNavItems(): NavItem[] {
  const pick = (slug: string) => ALL_ITEMS.find((item) => item.slug === slug)!
  return [CHAT_ITEM, pick("tasks"), pick("records")]
}

/** Chat goes to the bot you're in (its newest chat), else the first bot through /dashboard. */
export function mobileHref(item: NavItem, pathname: string, companyId: string | null): string {
  const segments = pathname.split("/").filter(Boolean)
  if (item === CHAT_ITEM && segments[0] === "c" && segments[2] === "bots" && segments[3]) {
    return `/c/${segments[1]}/bots/${segments[3]}`
  }
  return hrefFor(item, companyId)
}

export function visibleGroups(advanced: boolean): NavGroup[] {
  return NAV_GROUPS
    .map((g) => ({ ...g, items: advanced ? g.items : g.items.filter((i) => !i.advancedOnly) }))
    .filter((g) => g.items.length > 0)
}
