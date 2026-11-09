"use client"

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { PanelLeft, Plus, Settings, X } from "lucide-react"
import { visibleGroups, hrefFor, activeItem, SIDEBAR_CHATS, type NavItem, type SidebarBot } from "@/lib/os/nav"
import { listBotChats } from "@/lib/bots/actions"
import { NAV_ICONS } from "@/components/os/icons"
import { useAdvancedMode } from "@/components/advanced-only"
import { AgentTerminalStatus } from "@/components/agent-terminal-status"
import { CompanySwitcher } from "@/components/os/company-switcher"
import { blendArrived, blendTo, shouldBlend } from "@/components/os/motion"
import { NewBotDialog } from "@/components/os/bots/new-bot-dialog"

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

/** A dot is colour alone to the eye, so it carries its meaning as text too. */
export function UnreadDot() {
  return (
    <>
      <span className="app-sidebar-unread" aria-hidden />
      <span className="sr-only"> (unread)</span>
    </>
  )
}

export const rowLabel = (label: string, unread?: boolean) => (unread ? `${label} (unread)` : label)

/** One row: a destination, a bot or a chat. `slug` is its highlight key. */
function SidebarRow({
  href, slug, label, icon, children, className = "app-sidebar-link", selected, onScreen, collapsed, onSelect, onTip, prefetch, go,
  unread,
}: RowShared & { href: string; slug: string; label: string; icon: ReactNode; children?: ReactNode; className?: string; unread?: boolean }) {
  return (
    <Link
      href={href}
      // Data-heavy routes: warm only the one the pointer is heading for,
      // never all of them as they scroll into view.
      prefetch={false}
      data-slug={slug}
      aria-current={selected === slug ? "page" : undefined}
      aria-label={collapsed ? rowLabel(label, unread) : undefined}
      // The rail shows only icons: a native tooltip is the floor, the styled tip sits on top of it.
      title={collapsed ? label : undefined}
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
      onFocus={(event) => {
        prefetch(href)
        if (collapsed) onTip({ label, y: event.currentTarget.getBoundingClientRect().top })
      }}
      onBlur={() => (collapsed ? onTip(null) : undefined)}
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
export function openBotFrom(pathname: string): { bot: string; chat: string | undefined } | null {
  const segments = pathname.split("/").filter(Boolean)
  return segments[0] === "c" && segments[2] === "bots" && segments[3] ? { bot: segments[3], chat: segments[4] } : null
}

type Chat = SidebarBot["chats"][number]

/**
 * The open bot's chats: the layout's fresh newest eight, then — once "All
 * chats" is expanded — the fetched list's others. Fresh first, so a chat made
 * after expanding still shows (and can take the highlight).
 */
export function visibleChats(fresh: Chat[], expanded: Chat[] | null): Chat[] {
  const head = fresh.slice(0, SIDEBAR_CHATS)
  if (!expanded) return head
  const seen = new Set(head.map((chat) => chat.chatId))
  return [...head, ...expanded.filter((chat) => !seen.has(chat.chatId))]
}

/** Highlight key for a bot route: chat:<id> for a listed chat, new:<bot> on /new, else bot:<bot>. */
export function botRowKey(open: { bot: string; chat: string | undefined }, chats: Chat[], rail: boolean): string {
  if (rail) return `bot:${open.bot}`
  if (open.chat === "new") return `new:${open.bot}`
  if (open.chat && chats.some((chat) => chat.chatId === open.chat)) return `chat:${open.chat}`
  return `bot:${open.bot}`
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The frame's left side (Ruling 9): the company switcher, then the company's
 * bots — each a row, the open bot's newest chats folded beneath it — then the
 * company's pages, then the foot (Connected tools, Terminal and Skills in
 * advanced mode, Preferences), pinned while the middle scrolls. One highlight
 * slides to the selected row instead of each link painting its own.
 * Resizable; collapses to an icon rail. On a phone it is hidden, and the
 * bottom nav's Menu opens this same sidebar as a drawer (`drawerOpen`).
 * Glass inside the Mac shell, solid everywhere else (see the glass frame
 * section of app/globals.css).
 */
export function Sidebar({
  companyId,
  pendingReviews = 0,
  companies = [],
  bots = [],
  canAddBot = false,
  drawerOpen = false,
  onCloseDrawer,
}: {
  companyId: string | null
  pendingReviews?: number
  companies?: Array<{ id: string; name: string }>
  bots?: SidebarBot[]
  /** False for an external company: no "+" beside Bots. */
  canAddBot?: boolean
  /** Phone only: the sidebar is open as a drawer over the page. */
  drawerOpen?: boolean
  onCloseDrawer?: () => void
}) {
  const pathname = usePathname() || "/"
  const search = useSearchParams().toString()
  const router = useRouter()
  const advanced = useAdvancedMode()
  const [collapsed, setCollapsed] = useState(false)
  const [width, setWidth] = useState(DEFAULT_SIDEBAR_W)
  const [pendingSlug, setPendingSlug] = useState<string | null>(null)
  const [tip, setTip] = useState<{ label: string; y: number } | null>(null)
  const [highlight, setHighlight] = useState<{ region: "main" | "foot"; y: number; h: number } | null>(null)
  // "All chats", fetched on demand for one bot; keyed so it never leaks to another bot or company.
  const [allChats, setAllChats] = useState<{ key: string; chats: Chat[] } | null>(null)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [chatsState, setChatsState] = useState<{ key: string; status: "loading" | "error" } | null>(null)
  const [newBotOpen, setNewBotOpen] = useState(false)
  // The palette's "New bot" arrives as ?newBot=1 (it can only navigate).
  const newBotAsked = new URLSearchParams(search).get("newBot") === "1"
  const asideRef = useRef<HTMLElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const footRef = useRef<HTMLDivElement>(null)

  // The drawer is never the icon rail.
  const rail = collapsed && !drawerOpen
  const routeCompanyId = pathname.startsWith("/c/") ? pathname.split("/")[2] || null : null
  const effectiveCompanyId = routeCompanyId ?? companyId
  const current = activeItem(pathname, search)
  const open = effectiveCompanyId ? openBotFrom(pathname) : null
  const openKey = open ? `${effectiveCompanyId}/${open.bot}` : null
  const openBot = open ? bots.find((bot) => bot.slug === open.bot) : undefined
  const expanded = openKey !== null && expandedKey === openKey && allChats?.key === openKey ? allChats.chats : null
  const openChats = visibleChats(openBot?.chats ?? [], expanded)
  const onScreen = open ? botRowKey(open, openChats, rail) : (current?.slug ?? null)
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
    if (!rail) setTip(null)
  }, [rail])

  useLayoutEffect(() => {
    const find = (region: "main" | "foot", el: HTMLElement | null) => {
      const link = el?.querySelector<HTMLElement>(`[data-slug="${CSS.escape(selected ?? "")}"]`)
      // Measured against the region, not offsetTop: the chat list is positioned
      // (for its guide line), which would make a chat's offsetTop list-relative.
      return link && el ? { region, y: link.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop, h: link.offsetHeight } : null
    }
    setHighlight(selected ? (find("main", mainRef.current) ?? find("foot", footRef.current)) : null)
  // drawerOpen: the aside is display:none on a phone until the drawer opens, so every row measures 0 before then.
  }, [selected, rail, drawerOpen, advanced, width, effectiveCompanyId, bots, openChats.length])

  // The drawer is modal: focus moves in, Tab stays in, Escape closes.
  useEffect(() => {
    if (!drawerOpen) return
    const aside = asideRef.current
    aside?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    const onKey = (event: KeyboardEvent) => {
      // The company switcher's menu handles its own keys.
      if ((event.target as Element | null)?.closest?.('[role="menu"]')) return
      if (event.key === "Escape") {
        event.preventDefault()
        onCloseDrawer?.()
        return
      }
      if (event.key !== "Tab" || !aside) return
      const items = Array.from(aside.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || !aside.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !aside.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [drawerOpen, onCloseDrawer])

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
    collapsed: rail,
    onSelect: setPendingSlug,
    onTip: setTip,
    prefetch,
    go: (href: string) => router.push(href),
  }
  const navProps = { ...shared, companyId: effectiveCompanyId, pendingReviews }
  const botHref = (slug: string, rest = "") => `/c/${effectiveCompanyId}/bots/${slug}${rest}`
  const highlightSpan = (region: "main" | "foot") =>
    highlight?.region === region ? (
      <span className="app-sidebar-highlight" aria-hidden style={{ transform: `translateY(${highlight.y}px)`, height: highlight.h }} />
    ) : null

  function toggleAllChats(slug: string) {
    if (!effectiveCompanyId || !openKey) return
    const key = openKey
    if (expandedKey === key) return setExpandedKey(null)
    // Already fetched for this bot: fresh chats are merged in, so no second fetch.
    if (allChats?.key === key) return setExpandedKey(key)
    if (chatsState?.key === key && chatsState.status === "loading") return
    setChatsState({ key, status: "loading" })
    void listBotChats(effectiveCompanyId, slug).then(
      (res) => {
        if (res.ok) {
          setAllChats({ key, chats: res.chats })
          setExpandedKey(key)
          setChatsState(null)
        } else setChatsState({ key, status: "error" })
      },
      () => setChatsState({ key, status: "error" })
    )
  }

  const chatsStatus = chatsState && chatsState.key === openKey ? chatsState.status : null
  const isExpanded = openKey !== null && expandedKey === openKey

  return (
    <aside
      ref={asideRef}
      className="app-sidebar"
      aria-label={drawerOpen ? "Menu" : "Sidebar"}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen ? true : undefined}
      data-collapsed={rail ? "" : undefined}
      data-drawer={drawerOpen ? "" : undefined}
      style={drawerOpen ? undefined : { width: collapsed ? COLLAPSED_SIDEBAR_W : width }}
    >
      <div className="app-sidebar-head">
        <CompanySwitcher companies={companies} activeCompanyId={effectiveCompanyId} collapsed={rail} />
        {drawerOpen ? (
          <button type="button" className="app-sidebar-toggle" onClick={onCloseDrawer} aria-label="Close menu" title="Close menu">
            <X aria-hidden strokeWidth={1.7} />
          </button>
        ) : (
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
        )}
      </div>

      <nav className="app-sidebar-nav" aria-label="Main navigation">
        <div ref={mainRef} className="app-sidebar-scroll">
          {highlightSpan("main")}
          {effectiveCompanyId && bots.length > 0 ? (
            <div className="app-sidebar-group" role="group" aria-label="Bots">
              {rail ? null : (
                <div className="app-sidebar-group-head">
                  <p className="app-sidebar-group-label">Bots</p>
                  {canAddBot ? (
                    <button type="button" onClick={() => setNewBotOpen(true)} className="app-sidebar-add">
                      <Plus aria-hidden strokeWidth={1.8} />
                      <span>New bot</span>
                    </button>
                  ) : null}
                </div>
              )}
              {bots.map((bot) => (
                <Fragment key={bot.slug}>
                  <div className="app-sidebar-bot-row" data-open={bot.slug === openBot?.slug ? "" : undefined}>
                    <SidebarRow
                      {...shared}
                      href={botHref(bot.slug)}
                      slug={`bot:${bot.slug}`}
                      label={bot.name}
                      unread={bot.slug !== openBot?.slug && bot.chats.some((c) => c.unread)}
                      icon={
                        <span className="app-sidebar-bot-dot" style={{ background: bot.color }} aria-hidden>
                          {(Array.from(bot.name)[0] ?? "").toUpperCase()}
                        </span>
                      }
                    >
                      {bot.slug !== openBot?.slug && bot.chats.some((c) => c.unread) ? <UnreadDot /> : null}
                    </SidebarRow>
                    {/* Shown on hover or focus, and always for the open bot; a company the app only opens has no settings to change. */}
                    {!rail && canAddBot ? (
                      <Link
                        href={botHref(bot.slug, "/settings")}
                        prefetch={false}
                        aria-label={`${bot.name} settings`}
                        aria-current={open?.bot === bot.slug && open.chat === "settings" ? "page" : undefined}
                        title={`${bot.name} settings`}
                        className="app-sidebar-bot-gear"
                      >
                        <Settings aria-hidden strokeWidth={1.7} />
                      </Link>
                    ) : null}
                  </div>
                  {!rail && bot.slug === openBot?.slug ? (
                    <div className="app-sidebar-chats" role="group" aria-label={`${bot.name} chats`}>
                      {openChats.map((chat) => (
                        <SidebarRow
                          key={chat.chatId}
                          {...shared}
                          href={botHref(bot.slug, `/${chat.chatId}`)}
                          slug={`chat:${chat.chatId}`}
                          label={chat.title}
                          icon={null}
                          className="app-sidebar-link app-sidebar-chat"
                          unread={chat.unread}
                        >
                          {chat.unread ? <UnreadDot /> : null}
                        </SidebarRow>
                      ))}
                      <SidebarRow
                        {...shared}
                        href={botHref(bot.slug, "/new")}
                        slug={`new:${bot.slug}`}
                        label="New chat"
                        icon={<Plus aria-hidden strokeWidth={1.8} />}
                        className="app-sidebar-link app-sidebar-chat"
                      />
                      {bot.more ? (
                        <button
                          type="button"
                          className="app-sidebar-link app-sidebar-chat"
                          onClick={() => toggleAllChats(bot.slug)}
                          aria-expanded={isExpanded}
                          aria-busy={chatsStatus === "loading" ? true : undefined}
                          disabled={chatsStatus === "loading"}
                        >
                          <span className="app-sidebar-label">
                            {chatsStatus === "loading" ? "Loading chats…" : isExpanded ? "Show fewer" : "All chats"}
                          </span>
                        </button>
                      ) : null}
                      {chatsStatus === "error" ? (
                        <p className="app-sidebar-chat-note" role="status">
                          Couldn&apos;t load the other chats. Try again.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </Fragment>
              ))}
            </div>
          ) : null}
          {company.length > 0 ? (
            <div className="app-sidebar-group" role="group" aria-label="Company">
              {rail ? null : <p className="app-sidebar-group-label">Company</p>}
              {company.map((item) => (
                <NavRow key={item.slug} item={item} {...navProps} />
              ))}
            </div>
          ) : null}
        </div>
        <div ref={footRef} className="app-sidebar-foot" role="group" aria-label="Tools and preferences">
          {highlightSpan("foot")}
          {foot.map((item) => (
            <NavRow key={item.slug} item={item} {...navProps} />
          ))}
        </div>
      </nav>

      {canAddBot && effectiveCompanyId ? (
        <NewBotDialog
          companyId={effectiveCompanyId}
          open={newBotOpen || newBotAsked}
          takenColors={bots.map((bot) => bot.color)}
          onOpenChange={(o, leaving) => {
            setNewBotOpen(o)
            // Drop ?newBot=1 on a plain close; when the dialog is navigating to the new chat, that push replaces it.
            if (!o && newBotAsked && !leaving) router.replace(pathname)
          }}
        />
      ) : null}

      {rail && tip ? (
        <div className="app-sidebar-tip" style={{ top: tip.y + 16 }} role="tooltip">
          {tip.label}
        </div>
      ) : null}

      {collapsed || drawerOpen ? null : (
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
