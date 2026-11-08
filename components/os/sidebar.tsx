"use client"

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { PanelLeft, Plus } from "lucide-react"
import { visibleGroups, hrefFor, activeItem, SIDEBAR_CHATS, type NavItem, type SidebarBot } from "@/lib/os/nav"
import { listBotChats } from "@/lib/bots/actions"
import { NAV_ICONS } from "@/components/os/icons"
import { useAdvancedMode } from "@/components/advanced-only"
import { AgentTerminalStatus } from "@/components/agent-terminal-status"
import { CompanySwitcher } from "@/components/os/company-switcher"
import { blendArrived, blendTo, shouldBlend } from "@/components/os/motion"

export const DEFAULT_SIDEBAR_W = 232
export const MIN_SIDEBAR_W = 190
export const MAX_SIDEBAR_W = 420
export const COLLAPSED_SIDEBAR_W = 56

export const SIDEBAR_WIDTH_KEY = "alacran.sidebar.w"
export const SIDEBAR_COLLAPSED_KEY = "alacran.sidebar.collapsed"

export function clampSidebarWidth(width: number): number {
  return Math.max(MIN_SIDEBAR_W, Math.min(MAX_SIDEBAR_W, width))
}

/** Stamp the width the main pane makes room for, and whether it's the icon rail. */
function applyGeometry(collapsed: boolean, width: number) {
  const root = document.documentElement
  root.style.setProperty("--sidebar-w", `${collapsed ? COLLAPSED_SIDEBAR_W : width}px`)
  if (collapsed) root.setAttribute("data-sidebar", "collapsed")
  else root.removeAttribute("data-sidebar")
}

type RowShared = {
  selected: string | null
  /** The row actually on screen, as opposed to the optimistic selection. */
  onScreen: string | null
  collapsed: boolean
  onSelect: (slug: string) => void
  onTip: (tip: { label: string; y: number } | null) => void
  prefetch: (href: string) => void
  go: (href: string) => void
}

/** One row: a destination, a bot or a chat. `slug` is its highlight key. */
function SidebarRow({
  href, slug, label, icon, children, className = "app-sidebar-link", selected, onScreen, collapsed, onSelect, onTip, prefetch, go,
}: RowShared & { href: string; slug: string; label: string; icon: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      // Data-heavy routes: warm only the one the pointer is heading for,
      // never all of them as they scroll into view.
      prefetch={false}
      data-slug={slug}
      aria-current={selected === slug ? "page" : undefined}
      aria-label={collapsed ? label : undefined}
      className={className}
      onClick={(event) => {
        onSelect(slug)
        if (!shouldBlend(event, onScreen === slug)) return
        event.preventDefault()
        blendTo(href, go)
      }}
      onPointerEnter={(event) => {
        prefetch(href)
        if (collapsed) onTip({ label, y: event.currentTarget.getBoundingClientRect().top })
      }}
      onPointerLeave={() => (collapsed ? onTip(null) : undefined)}
      onFocus={() => prefetch(href)}
    >
      {icon}
      {collapsed ? null : <span className="app-sidebar-label">{label}</span>}
      {children}
    </Link>
  )
}

function NavRow({ item, companyId, pendingReviews, ...shared }: RowShared & { item: NavItem; companyId: string | null; pendingReviews: number }) {
  const Icon = NAV_ICONS[item.icon]
  return (
    <SidebarRow {...shared} href={hrefFor(item, companyId)} slug={item.slug} label={item.label} icon={Icon ? <Icon aria-hidden strokeWidth={1.7} /> : null}>
      {item.slug === "terminal" && companyId && !shared.collapsed ? <AgentTerminalStatus agentId={companyId} layout="spinner" /> : null}
      {item.slug === "tasks" && pendingReviews > 0 ? (
        <span className="app-sidebar-badge" data-approvals-badge aria-label={`${pendingReviews} waiting`}>
          {shared.collapsed ? null : pendingReviews}
        </span>
      ) : null}
    </SidebarRow>
  )
}

/** The bot open in the URL, and the chat if one is: /c/<id>/bots/<bot>/<chat>. */
function openBotFrom(pathname: string): { bot: string; chat: string | undefined } | null {
  const segments = pathname.split("/").filter(Boolean)
  return segments[0] === "c" && segments[2] === "bots" && segments[3] ? { bot: segments[3], chat: segments[4] } : null
}

/**
 * The frame's left side (Ruling 9): the company switcher, then the company's
 * bots — each a row, the open bot's newest chats folded beneath it — then the
 * company's pages, then the foot (Connected tools, Terminal and Skills in
 * advanced mode, Preferences). One highlight slides to the
 * selected page instead of each link painting its own. Resizable; collapses
 * to an icon rail. Glass inside the Mac shell, solid everywhere else (see the
 * glass frame section of app/globals.css).
 */
export function Sidebar({
  companyId,
  pendingReviews = 0,
  companies = [],
  bots = [],
  canAddBot = false,
}: {
  companyId: string | null
  pendingReviews?: number
  companies?: Array<{ id: string; name: string }>
  bots?: SidebarBot[]
  /** False for an external company: no "+" beside Bots. */
  canAddBot?: boolean
}) {
  const pathname = usePathname() || "/"
  const search = useSearchParams().toString()
  const router = useRouter()
  const advanced = useAdvancedMode()
  const [collapsed, setCollapsed] = useState(false)
  const [width, setWidth] = useState(DEFAULT_SIDEBAR_W)
  const [pendingSlug, setPendingSlug] = useState<string | null>(null)
  const [tip, setTip] = useState<{ label: string; y: number } | null>(null)
  const [highlight, setHighlight] = useState<{ y: number; h: number } | null>(null)
  // "All chats" for one bot, fetched on demand; keyed so it never leaks to another bot or company.
  const [allChats, setAllChats] = useState<{ key: string; chats: SidebarBot["chats"] } | null>(null)
  const navRef = useRef<HTMLElement>(null)

  const routeCompanyId = pathname.startsWith("/c/") ? pathname.split("/")[2] || null : null
  const effectiveCompanyId = routeCompanyId ?? companyId
  const current = activeItem(pathname, search)
  const open = effectiveCompanyId ? openBotFrom(pathname) : null
  const openKey = open ? `${effectiveCompanyId}/${open.bot}` : null
  const openBot = open ? bots.find((bot) => bot.slug === open.bot) : undefined
  const openChats = allChats && allChats.key === openKey ? allChats.chats : (openBot?.chats ?? []).slice(0, SIDEBAR_CHATS)
  // Highlight keys: bot:<slug>, chat:<id>, or a nav item's slug.
  const onScreen = open
    ? !collapsed && open.chat && openChats.some((chat) => chat.chatId === open.chat)
      ? `chat:${open.chat}`
      : `bot:${open.bot}`
    : (current?.slug ?? null)
  // The highlight moves on click, before the next page has rendered.
  const selected = pendingSlug ?? onScreen

  useEffect(() => {
    setPendingSlug(null)
    blendArrived()
  }, [pathname, search])

  // The pre-paint script in app/layout.tsx already stamped the saved geometry;
  // this brings React's state in line with it.
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY))
      if (Number.isFinite(saved) && saved >= MIN_SIDEBAR_W && saved <= MAX_SIDEBAR_W) setWidth(saved)
      setCollapsed(localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1")
    } catch {
      /* storage unreadable: defaults stand */
    }
  }, [])

  useEffect(() => applyGeometry(collapsed, width), [collapsed, width])
  useEffect(() => {
    if (!collapsed) setTip(null)
  }, [collapsed])

  useLayoutEffect(() => {
    const link = navRef.current?.querySelector<HTMLElement>(`[data-slug="${selected}"]`)
    setHighlight(link ? { y: link.offsetTop, h: link.offsetHeight } : null)
  }, [selected, collapsed, advanced, width, effectiveCompanyId, bots, openChats.length])

  const toggleCollapsed = useCallback(() => {
    setCollapsed((was) => {
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, was ? "0" : "1")
      } catch {
        /* the toggle still works for this session */
      }
      return !was
    })
  }, [])

  const onDragStart = useCallback(
    (event: React.MouseEvent) => {
      if (collapsed) return
      event.preventDefault()
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      let latest = width
      const onMove = (move: MouseEvent) => {
        latest = clampSidebarWidth(move.clientX)
        setWidth(latest)
      }
      const onUp = () => {
        document.body.style.cursor = ""
        document.body.style.userSelect = ""
        window.removeEventListener("mousemove", onMove)
        window.removeEventListener("mouseup", onUp)
        try {
          localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latest))
        } catch {
          /* width still applies for this session */
        }
      }
      window.addEventListener("mousemove", onMove)
      window.addEventListener("mouseup", onUp)
    },
    [collapsed, width]
  )

  const prefetch = useCallback(
    (href: string) => {
      try {
        router.prefetch(href)
      } catch {
        /* prefetch is an optimisation, never a failure */
      }
    },
    [router]
  )

  // Company pages need a company; on the picker with none, only the
  // machine-wide destinations show.
  const [company, foot] = ["company", "foot"].map((id) =>
    (visibleGroups(advanced).find((group) => group.id === id)?.items ?? []).filter(
      (item) => effectiveCompanyId || item.scope === "system"
    )
  )
  const shared: RowShared = {
    selected,
    onScreen,
    collapsed,
    onSelect: setPendingSlug,
    onTip: setTip,
    prefetch,
    go: (href: string) => router.push(href),
  }
  const navProps = { ...shared, companyId: effectiveCompanyId, pendingReviews }
  const botHref = (slug: string, rest = "") => `/c/${effectiveCompanyId}/bots/${slug}${rest}`

  function showAllChats(slug: string) {
    if (!effectiveCompanyId || !openKey) return
    const key = openKey
    void listBotChats(effectiveCompanyId, slug).then((res) => {
      if (res.ok) setAllChats({ key, chats: res.chats })
    })
  }

  return (
    <aside
      className="app-sidebar"
      aria-label="Sidebar"
      data-collapsed={collapsed ? "" : undefined}
      style={{ width: collapsed ? COLLAPSED_SIDEBAR_W : width }}
    >
      <div className="app-sidebar-head">
        <CompanySwitcher companies={companies} activeCompanyId={effectiveCompanyId} collapsed={collapsed} />
        <button
          type="button"
          className="app-sidebar-toggle"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "Show labels" : "Hide labels"}
          title={collapsed ? "Show labels" : "Hide labels"}
          aria-expanded={!collapsed}
        >
          <PanelLeft aria-hidden strokeWidth={1.7} />
        </button>
      </div>

      <nav ref={navRef} className="app-sidebar-nav" aria-label="Main navigation">
        {highlight ? (
          <span
            className="app-sidebar-highlight"
            aria-hidden
            style={{ transform: `translateY(${highlight.y}px)`, height: highlight.h }}
          />
        ) : null}
        {effectiveCompanyId && bots.length > 0 ? (
          <div className="app-sidebar-group" role="group" aria-label="Bots">
            {collapsed ? null : (
              <div className="app-sidebar-group-head">
                <p className="app-sidebar-group-label">Bots</p>
                {/* C8 replaces this link with the new-bot dialog. */}
                {canAddBot ? (
                  <Link href={botHref(bots[0].slug, "/settings")} prefetch={false} aria-label="New bot" title="New bot" className="app-sidebar-add">
                    <Plus aria-hidden strokeWidth={1.8} />
                  </Link>
                ) : null}
              </div>
            )}
            {bots.map((bot) => (
              <Fragment key={bot.slug}>
                <SidebarRow
                  {...shared}
                  href={botHref(bot.slug)}
                  slug={`bot:${bot.slug}`}
                  label={bot.name}
                  icon={
                    <span className="app-sidebar-bot-dot" style={{ background: bot.color }} aria-hidden>
                      {bot.name.slice(0, 1).toUpperCase()}
                    </span>
                  }
                />
                {!collapsed && bot.slug === openBot?.slug ? (
                  <div className="app-sidebar-chats">
                    {openChats.map((chat) => (
                      <SidebarRow
                        key={chat.chatId}
                        {...shared}
                        href={botHref(bot.slug, `/${chat.chatId}`)}
                        slug={`chat:${chat.chatId}`}
                        label={chat.title}
                        icon={null}
                        className="app-sidebar-link app-sidebar-chat"
                      />
                    ))}
                    <SidebarRow
                      {...shared}
                      href={botHref(bot.slug, "/new")}
                      slug={`new:${bot.slug}`}
                      label="New chat"
                      icon={<Plus aria-hidden strokeWidth={1.8} />}
                      className="app-sidebar-link app-sidebar-chat"
                    />
                    {bot.more && openChats.length <= SIDEBAR_CHATS ? (
                      <button type="button" className="app-sidebar-link app-sidebar-chat" onClick={() => showAllChats(bot.slug)}>
                        <span className="app-sidebar-label">All chats</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </Fragment>
            ))}
          </div>
        ) : null}
        {company.length > 0 ? (
          <div className="app-sidebar-group" role="group" aria-label="Company">
            {collapsed ? null : <p className="app-sidebar-group-label">Company</p>}
            {company.map((item) => (
              <NavRow key={item.slug} item={item} {...navProps} />
            ))}
          </div>
        ) : null}
        <div className="app-sidebar-foot" role="group" aria-label="Tools and preferences">
          {foot.map((item) => (
            <NavRow key={item.slug} item={item} {...navProps} />
          ))}
        </div>
      </nav>

      {collapsed && tip ? (
        <div className="app-sidebar-tip" style={{ top: tip.y + 16 }} role="tooltip">
          {tip.label}
        </div>
      ) : null}

      {collapsed ? null : (
        <div
          className="app-sidebar-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          title="Drag to resize, double-click to reset"
          onMouseDown={onDragStart}
          onDoubleClick={() => {
            setWidth(DEFAULT_SIDEBAR_W)
            try {
              localStorage.setItem(SIDEBAR_WIDTH_KEY, String(DEFAULT_SIDEBAR_W))
            } catch {
              /* reset still applies for this session */
            }
          }}
        />
      )}
    </aside>
  )
}
