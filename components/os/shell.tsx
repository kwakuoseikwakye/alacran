"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { NAV_ICONS } from "@/components/os/icons"
import { CommandPalette } from "@/components/os/command-palette"
import { Sidebar } from "@/components/os/sidebar"
import { useAdvancedMode } from "@/components/advanced-only"
import { useEffect } from "react"
import { mobileNavItems, hrefFor, activeItem, type SidebarBot } from "@/lib/os/nav"
import { setBotNav } from "@/components/os/bot-nav-store"
import type { PaletteCommand } from "@/lib/os/palette-sources"

/**
 * The cockpit chrome: a unified resizable Sidebar, sticky Topbar, and a
 * bottom-nav strip that replaces both on a phone. It renders no page content —
 * `app/layout.tsx` keeps the `.app-shell-main` pane — so this is only ever the
 * navigation frame.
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
  bots = [],
  canAddBot = false,
  rootFallback = false,
}: {
  companyId: string | null
  pendingReviews: number
  commands: PaletteCommand[]
  companies?: Array<{ id: string; name: string }>
  /** The company's bots, from the company layout; none on the root fallback. */
  bots?: SidebarBot[]
  canAddBot?: boolean
  rootFallback?: boolean
}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const advanced = useAdvancedMode()

  // The toolbar (root layout) titles bot routes from these.
  useEffect(() => {
    if (!rootFallback) setBotNav(bots)
  }, [rootFallback, bots])

  if (rootFallback && pathname.startsWith("/c/")) return null

  const current = activeItem(pathname, searchParams.toString())
  const mobileItems = mobileNavItems(advanced)

  return (
    <>
      <CommandPalette commands={commands} />

      <Sidebar companyId={companyId} pendingReviews={pendingReviews} companies={companies} bots={bots} canAddBot={canAddBot} />

      {/* ---- MOBILE: keep the three daily actions directly reachable ---- */}
      <nav className="app-bottom-nav" aria-label="Mobile navigation">
        {mobileItems.map((item) => {
          const Icon = NAV_ICONS[item.icon]
          if (!Icon) return null // unknown icon name: skip the tab rather than crash the strip
          const active = current?.slug === item.slug
          const label = item.slug === "terminal" ? "More" : item.label
          return (
            <Link
              key={item.slug}
              href={hrefFor(item, companyId)}
              prefetch={false}
              aria-current={active ? "true" : undefined}
              className={`bottom-nav-item${active ? " active" : ""}`}
            >
              <span className="relative">
                <Icon className="size-[22px]" aria-hidden />
                {item.slug === "tasks" && pendingReviews > 0 ? (
                  <span className="absolute -right-1 -top-1 size-2 rounded-full bg-primary" />
                ) : null}
              </span>
              <span>{label}</span>
            </Link>
          )
        })}
      </nav>
    </>
  )
}
