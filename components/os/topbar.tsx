"use client"

import { useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, Search } from "lucide-react"
import { CHAT_ITEM, NAV_GROUPS, type SidebarBot } from "@/lib/os/nav"
import { useBotNav } from "@/components/os/bot-nav-store"

export const PALETTE_OPEN_EVENT = "alacran:palette"

export type BreadcrumbResult = {
  companyLabel: string
  sectionLabel: string
  section: string
  targetPathForCompany: (companyId: string) => string
}

function navLabel(slug: string): string | undefined {
  return [CHAT_ITEM, ...NAV_GROUPS.flatMap((group) => group.items)].find((item) => item.slug === slug)?.label
}

export function resolveTopbarBreadcrumbs(
  pathname: string,
  activeCompanyId: string | null,
  companies: Array<{ id: string; name: string }>,
  bots: SidebarBot[] = []
): BreadcrumbResult {
  if (pathname.startsWith("/system/")) {
    const segments = pathname.split("/").filter(Boolean)
    const section = segments[1] || "settings"
    // These pages are machine-wide, but the company strip stays under them, so
    // the switcher keeps naming the company you came from rather than "system".
    const match = activeCompanyId ? companies.find((c) => c.id === activeCompanyId) : null
    const sectionLabel = ({ settings: "Preferences", connectors: "Connected tools" } as Record<string, string>)[section] ?? section
    return {
      companyLabel: match ? match.name : "All companies",
      sectionLabel,
      section: sectionLabel,
      targetPathForCompany: (newId: string) => `/c/${newId}/dashboard`,
    }
  }

  if (pathname.startsWith("/c/")) {
    const segments = pathname.split("/").filter(Boolean)
    const compId = segments[1] || activeCompanyId || ""
    if (compId) {
      const match = companies.find((c) => c.id === compId)
      const companyLabel = match ? match.name : compId
      const section = segments[2] || "dashboard"
      // A bot route is titled by the bot (and the open chat), and switching
      // company from one lands on the other company's first bot (Ruling 10):
      // the same bot slug may not exist there.
      if (section === "bots") {
        const bot = bots.find((b) => b.slug === segments[3])
        const chat = bot?.chats.find((c) => c.chatId === segments[4])
        const name = bot?.name ?? CHAT_ITEM.label
        const sectionLabel = chat ? `${name} · ${chat.title}` : name
        return { companyLabel, sectionLabel, section: sectionLabel, targetPathForCompany: (newId: string) => `/c/${newId}/dashboard` }
      }
      const sectionLabel = navLabel(section) ?? section
      return {
        companyLabel,
        sectionLabel,
        section: sectionLabel,
        targetPathForCompany: (newId: string) => `/c/${newId}/${section}`,
      }
    }
  }

  if (pathname === "/skills" || pathname.startsWith("/skills/")) {
    const compId = activeCompanyId || ""
    const match = compId ? companies.find((c) => c.id === compId) : null
    const companyLabel = match ? match.name : compId || "All companies"
    return {
      companyLabel,
      sectionLabel: "Skills",
      section: "Skills",
      targetPathForCompany: (newId: string) => `/c/${newId}/skills`,
    }
  }

  if (pathname === "/terminal" || pathname.startsWith("/terminal/")) {
    const compId = activeCompanyId || ""
    const match = compId ? companies.find((c) => c.id === compId) : null
    const companyLabel = match ? match.name : compId || "All companies"
    return {
      companyLabel,
      sectionLabel: "Terminal",
      section: "Terminal",
      targetPathForCompany: (newId: string) => `/c/${newId}/terminal`,
    }
  }

  return {
    companyLabel: "All companies",
    sectionLabel: "",
    section: "",
    targetPathForCompany: (id: string) => `/c/${id}/dashboard`,
  }
}

export function openPalette() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PALETTE_OPEN_EVENT))
  }
}

/** Whether the page has scrolled under the toolbar: the moment it turns to
 *  glass and takes over the page's name from the heading that just left. */
function useScrolledUnder(): boolean {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const scroller = document.getElementById("app-scroll")
    if (!scroller) return
    const update = () => setScrolled(scroller.scrollTop > 4)
    update()
    scroller.addEventListener("scroll", update, { passive: true })
    return () => scroller.removeEventListener("scroll", update)
  }, [])
  return scrolled
}

/**
 * The toolbar: one slim row at the top of the content, sticky inside the
 * scroll container so the page slides under it. Back and forward, the page's
 * name once its own heading has scrolled away, search (the ⌘K palette) and
 * the assistant. Destinations and the company switcher live in the sidebar.
 * On a Mac it is also the window's drag handle.
 */
export function Topbar({
  companies = [],
  activeCompanyId = null,
}: {
  companies?: Array<{ id: string; name: string }>
  activeCompanyId?: string | null
}) {
  const pathname = usePathname() || "/"
  const router = useRouter()
  const scrolled = useScrolledUnder()
  const bots = useBotNav()
  const routeCompanyId = pathname.startsWith("/c/") ? pathname.split("/").filter(Boolean)[1] || null : null
  const companyId = routeCompanyId ?? activeCompanyId
  const { sectionLabel } = resolveTopbarBreadcrumbs(pathname, companyId, companies, bots)

  return (
    <header className="app-toolbar" data-scrolled={scrolled ? "" : undefined}>
      <div className="app-toolbar-history">
        <button type="button" onClick={() => router.back()} aria-label="Back" title="Back">
          <ChevronLeft aria-hidden />
        </button>
        <button type="button" onClick={() => router.forward()} aria-label="Forward" title="Forward">
          <ChevronRight aria-hidden />
        </button>
      </div>
      <span className="app-toolbar-title">{sectionLabel}</span>
      <div className="app-toolbar-actions">
        <button type="button" className="app-toolbar-search" onClick={openPalette} aria-label="Search">
          <Search aria-hidden />
          <span>Search</span>
          <kbd>⌘K</kbd>
        </button>
      </div>
    </header>
  )
}
