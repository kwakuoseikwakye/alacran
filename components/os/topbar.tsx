"use client"

import { useEffect, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { CHAT_ITEM, NAV_GROUPS, type SidebarAssistant } from "@/lib/os/nav"
import { useAssistantNav } from "@/components/os/assistant-nav-store"
import { CompanyPanelButtons } from "@/components/os/company-panel-buttons"
import { Tip } from "@/components/os/tip"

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
  assistant: SidebarAssistant | null = null
): BreadcrumbResult {
  if (pathname.startsWith("/system/")) {
    const segments = pathname.split("/").filter(Boolean)
    const section = segments[1] || "settings"
    // These pages are machine-wide, but the company strip stays under them, so
    // the switcher keeps naming the company you came from rather than "system".
    const match = activeCompanyId ? companies.find((c) => c.id === activeCompanyId) : null
    const sectionLabel = ({ settings: "Preferences", connectors: "Apps" } as Record<string, string>)[section] ?? section
    return {
      companyLabel: match ? match.name : "All companies",
      sectionLabel,
      section: sectionLabel,
      targetPathForCompany: (newId: string) => `/c/${newId}/chat`,
    }
  }

  if (pathname.startsWith("/c/")) {
    const segments = pathname.split("/").filter(Boolean)
    const compId = segments[1] || activeCompanyId || ""
    if (compId) {
      const match = companies.find((c) => c.id === compId)
      const companyLabel = match ? match.name : compId
      const section = segments[2] || "chat"
      // A chat route is titled by the assistant (and the open chat), and switching
      // company from one lands on the other company's newest chat: the chat id is this company's.
      if (section === "chat") {
        const chat = assistant?.chats.find((c) => c.chatId === segments[3])
        const name = assistant?.name ?? CHAT_ITEM.label
        const sectionLabel = chat ? `${name} · ${chat.title}` : name
        return { companyLabel, sectionLabel, section: sectionLabel, targetPathForCompany: (newId: string) => `/c/${newId}/chat` }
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
    targetPathForCompany: (id: string) => `/c/${id}/chat`,
  }
}

/** Where a page puts tabs in the toolbar, in line with Back and Forward: the chat's open files (file-tabs.tsx). */
export const TOOLBAR_TABS_ID = "toolbar-tabs"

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
 * name once its own heading has scrolled away, and beside a chat the company's Files and Skills. Destinations and the company
 * switcher live in the sidebar; the jump list is ⌘K (CommandPalette).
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
  const assistant = useAssistantNav()
  const routeCompanyId = pathname.startsWith("/c/") ? pathname.split("/").filter(Boolean)[1] || null : null
  const companyId = routeCompanyId ?? activeCompanyId
  const { sectionLabel } = resolveTopbarBreadcrumbs(pathname, companyId, companies, assistant)

  return (
    <header className="app-toolbar" data-scrolled={scrolled ? "" : undefined}>
      <div className="app-toolbar-history">
        <Tip text="Go back" side="bottom">
          <button type="button" onClick={() => router.back()} aria-label="Back">
            <ChevronLeft aria-hidden />
          </button>
        </Tip>
        <Tip text="Go forward" side="bottom">
          <button type="button" onClick={() => router.forward()} aria-label="Forward">
            <ChevronRight aria-hidden />
          </button>
        </Tip>
      </div>
      {/* Empty unless a page fills it. Not a scroller itself: on a Mac it is cut out of the window's drag handle, and
          Electron ignores that on anything inside a scrolling element. */}
      <div id={TOOLBAR_TABS_ID} className="app-toolbar-tabs" />
      <span className="app-toolbar-title">{sectionLabel}</span>
      <CompanyPanelButtons />
    </header>
  )
}
