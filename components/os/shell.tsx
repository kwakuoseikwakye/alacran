"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { Menu } from "lucide-react"
import { NAV_ICONS } from "@/components/os/icons"
import { CommandPalette } from "@/components/os/command-palette"
import { Sidebar, waitingLabel } from "@/components/os/sidebar"
import { mobileNavItems, hrefFor, activeItem, type SidebarAssistant } from "@/lib/os/nav"
import { setAssistantNav } from "@/components/os/assistant-nav-store"
import { activeCompanyId, rememberCompany, rememberedCompany } from "@/components/os/company-switcher"
import type { PaletteCommand } from "@/lib/os/palette-sources"

/** The strip's visible words; the full name stays the accessible name and the tooltip. */
const SHORT_LABEL: Record<string, string> = { connectors: "Tools" }

/** The drawer belongs to the phone layout; it closes when the window leaves it. */
const PHONE = "(max-width: 640px)"

/**
 * The cockpit chrome: a unified resizable Sidebar, sticky Topbar, and a
 * bottom-nav strip that replaces both on a phone. It renders no page content —
 * `app/layout.tsx` keeps the `.app-shell-main` pane — so this is only ever the
 * navigation frame.
 *
 * On a phone the strip is Chat, Connected tools and Menu, each an icon over a
 * short word with the full name as its tooltip and accessible name; Menu opens the whole sidebar —
 * switcher with the company's pages, chats and the foot — as a drawer, so
 * nothing is a dead end on a phone. Chat carries the red "needs you" marker.
 *
 * `rootFallback` marks the instance mounted by the ROOT layout, which only
 * knows the active company from a cookie. On a `/c/[companyId]` route the
 * company-scoped layout mounts its own `<Shell>` with the id straight off the
 * URL; the root instance then steps aside so the two never stack.
 */
export function Shell({
  companyId,
  pendingReviews,
  commands,
  companies = [],
  assistant,
  rootFallback = false,
}: {
  companyId: string | null
  pendingReviews: number
  commands: PaletteCommand[]
  companies?: Array<{ id: string; name: string }>
  /** The company's assistant and its newest chats, from the company layout; none on the root fallback. */
  assistant?: SidebarAssistant
  rootFallback?: boolean
}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const menuRef = useRef<HTMLButtonElement>(null)

  // The toolbar (root layout) titles chat routes from these.
  useEffect(() => {
    if (!rootFallback) setAssistantNav(assistant ?? null)
  }, [rootFallback, assistant])

  // The company you are in is the one machine-wide pages (Connected tools, Preferences) mean,
  // even when you arrived by a link rather than the switcher.
  useEffect(() => {
    if (!rootFallback && companyId) rememberCompany(companyId)
  }, [rootFallback, companyId])

  // The root layout read the cookie once, at load. Leaving a company by a link (Chat, then
  // Connected tools) does not re-run it, so the root shell re-reads the cookie on each page —
  // even when the server had an id, which may be the company you have since left.
  // Undefined until read, so the first render is the server's.
  const [cookieCompany, setCookieCompany] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (rootFallback) setCookieCompany(rememberedCompany(companies.map((c) => c.id)))
  }, [rootFallback, companies, pathname])
  const activeId = activeCompanyId(rootFallback, companyId, cookieCompany)

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false)
    menuRef.current?.focus()
  }, [])

  // Picking a destination in the drawer navigates; the drawer goes with it.
  useEffect(() => setDrawerOpen(false), [pathname])

  useEffect(() => {
    if (!drawerOpen) return
    const phone = window.matchMedia(PHONE)
    const onChange = () => (phone.matches ? undefined : setDrawerOpen(false))
    phone.addEventListener("change", onChange)
    return () => phone.removeEventListener("change", onChange)
  }, [drawerOpen])

  if (rootFallback && pathname.startsWith("/c/")) return null
  // The first run is full-screen: there is nothing to navigate to yet.
  if (pathname === "/welcome" || pathname.startsWith("/welcome/")) return null

  const current = activeItem(pathname, searchParams.toString())

  return (
    <>
      <CommandPalette commands={commands} />

      <Sidebar
        companyId={activeId}
        pendingReviews={pendingReviews}
        companies={companies}
        assistant={assistant}
        drawerOpen={drawerOpen}
        onCloseDrawer={closeDrawer}
      />
      {drawerOpen ? <div className="app-drawer-backdrop" aria-hidden onClick={closeDrawer} /> : null}

      {/* ---- MOBILE: the daily places, and Menu for everything else ---- */}
      <nav className="app-bottom-nav" aria-label="Mobile navigation">
        {mobileNavItems().map((item) => {
          const Icon = NAV_ICONS[item.icon]
          if (!Icon) return null // unknown icon name: skip the tab rather than crash the strip
          const active = current?.slug === item.slug
          const waiting = item.slug === "chat" && pendingReviews > 0
          const name = waiting ? `${item.label}, ${waitingLabel(pendingReviews)}` : item.label
          return (
            <Link
              key={item.slug}
              href={hrefFor(item, activeId)}
              prefetch={false}
              title={name}
              aria-current={active ? "true" : undefined}
              className={`bottom-nav-item${active ? " active" : ""}`}
            >
              <span className="relative">
                <Icon className="size-[22px]" aria-hidden />
                {waiting ? <span className="bottom-nav-marker" aria-hidden /> : null}
              </span>
              <span className="bottom-nav-label" aria-hidden>{SHORT_LABEL[item.slug] ?? item.label}</span>
              <span className="sr-only">{name}</span>
            </Link>
          )
        })}
        <button
          ref={menuRef}
          type="button"
          className="bottom-nav-item"
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
          title="Menu"
          onClick={() => setDrawerOpen(true)}
        >
          <span>
            <Menu className="size-[22px]" aria-hidden />
          </span>
          <span className="bottom-nav-label" aria-hidden>Menu</span>
          <span className="sr-only">Menu</span>
        </button>
      </nav>
    </>
  )
}
