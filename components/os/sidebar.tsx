"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { MessageCircle, PanelLeft, Pin, Plus, X } from "lucide-react"
import { visibleGroups, hrefFor, activeItem, sidebarHead, type NavItem, type SidebarAssistant } from "@/lib/os/nav"
import { listAssistantChats } from "@/lib/assistant/actions"
import { NAV_ICONS } from "@/components/os/icons"
import { useAdvancedMode } from "@/components/advanced-only"
import { AgentTerminalStatus } from "@/components/agent-terminal-status"
import { CompanySwitcher } from "@/components/os/company-switcher"
import { blendablePath, blendArrived, blendTo, shouldBlend } from "@/components/os/motion"
import { ChatIcon } from "@/components/os/chat/chat-icon"
import { ChatSignalMark, chatsLabel, SignalMark, useChatSignals } from "@/components/os/chat-marks"
import { ChatRowMenu, ChatSearchField, ChatSearchResults } from "@/components/os/sidebar-chats"
import { Tip } from "@/components/os/tip"
import { panelQuery } from "@/lib/os/company-panel"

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

/** The count of what waits, as words: the red number is colour and a digit to the eye. */
export const waitingLabel = (n: number) => `${n} waiting for your OK`

/** One row: a destination or a chat. `slug` is its highlight key. */
function SidebarRow({
  href, slug, label, icon, children, className = "app-sidebar-link", selected, onScreen, collapsed, onSelect, onTip, prefetch, go,
  unread, waiting = 0, busy = "",
}: RowShared & { href: string; slug: string; label: string; icon: ReactNode; children?: ReactNode; className?: string; unread?: boolean; waiting?: number; /** What its chats are doing, for the rail's one Chat row. */ busy?: string }) {
  return (
    <Link
      href={href}
      // Data-heavy routes: warm only the one the pointer is heading for,
      // never all of them as they scroll into view.
      prefetch={false}
      data-slug={slug}
      aria-current={selected === slug ? "page" : undefined}
      aria-label={collapsed || waiting > 0 ? [rowLabel(label, unread), waiting > 0 ? waitingLabel(waiting) : "", busy].filter(Boolean).join(", ") : undefined}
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

/** The icon rail, and the root fallback (no chat list): one Chat row for all of the company's chats, with what they are doing in its name. */
function OneChatRow({ companyId, href, unread, waiting, ...shared }: RowShared & { companyId: string; href: string; unread: boolean; waiting: number }) {
  const signals = useChatSignals(companyId)
  const doing = Object.values(signals)
  const asking = doing.includes("asking")
  return (
    <SidebarRow {...shared} href={href} slug="chat" label="Chat" unread={unread} waiting={waiting} busy={chatsLabel(signals)} icon={<MessageCircle aria-hidden strokeWidth={1.7} />}>
      {/* In the rail one dot says "something here needs you", whether it is a chat or something waiting for an OK. */}
      {waiting > 0 ? (
        <span className="app-sidebar-badge" data-approvals-badge aria-hidden>
          {shared.collapsed ? null : waiting}
        </span>
      ) : doing.length > 0 ? (
        <SignalMark signal={asking ? "asking" : "working"} />
      ) : unread ? (
        <UnreadDot />
      ) : null}
    </SidebarRow>
  )
}

function NavRow({ item, companyId, ...shared }: RowShared & { item: NavItem; companyId: string | null }) {
  const Icon = NAV_ICONS[item.icon]
  return (
    <SidebarRow {...shared} href={hrefFor(item, companyId)} slug={item.slug} label={item.label} icon={Icon ? <Icon aria-hidden strokeWidth={1.7} /> : null}>
      {item.slug === "terminal" && companyId && !shared.collapsed ? <AgentTerminalStatus agentId={companyId} layout="spinner" /> : null}
    </SidebarRow>
  )
}

/** On the assistant's chat, and which chat if one is: /c/<id>/chat/<chat>. */
export function openChatFrom(pathname: string): { chat: string | undefined } | null {
  const segments = pathname.split("/").filter(Boolean)
  return segments[0] === "c" && segments[2] === "chat" ? { chat: segments[3] } : null
}

type Chat = SidebarAssistant["chats"][number]

/**
 * The assistant's chats: the layout's fresh list (pinned, then the newest eight), then — once "All
 * chats" is expanded — the fetched list's others. Fresh first, so a chat made
 * after expanding still shows (and can take the highlight).
 */
export function visibleChats(fresh: Chat[], expanded: Chat[] | null): Chat[] {
  const { head } = sidebarHead(fresh)
  if (!expanded) return head
  const seen = new Set(head.map((chat) => chat.chatId))
  return [...head, ...expanded.filter((chat) => !seen.has(chat.chatId))]
}

/** Highlight key on a chat route: chat:<id> for a listed chat, "new" on /new, else the rail's single Chat row. */
export function chatRowKey(open: { chat: string | undefined }, chats: Chat[], rail: boolean): string {
  if (rail) return "chat"
  if (open.chat === "new") return "new"
  if (open.chat && chats.some((chat) => chat.chatId === open.chat)) return `chat:${open.chat}`
  return "chat"
}

/** How long an Archive, Unarchive or Delete note stays in the sidebar. */
export const CHAT_NOTE_MS = 6000

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * The frame's left side: the company switcher, then the assistant's newest
 * chats and "New chat" (one Chat row in the icon rail), then the foot
 * (Company profile, Connected tools, Terminal in advanced mode, Preferences), pinned while the
 * middle scrolls. The company's own pages open from the switcher. The red
 * count of everything waiting for the owner's OK sits on "Chats" and opens the
 * chat's tray. One highlight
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
  assistant,
  drawerOpen = false,
  onCloseDrawer,
}: {
  companyId: string | null
  pendingReviews?: number
  companies?: Array<{ id: string; name: string; logo?: string }>
  /** The company's assistant and its newest chats; none on the root fallback. */
  assistant?: SidebarAssistant
  /** Phone only: the sidebar is open as a drawer over the page. */
  drawerOpen?: boolean
  onCloseDrawer?: () => void
}) {
  const pathname = usePathname() || "/"
  const searchParams = useSearchParams()
  const search = searchParams.toString()
  const router = useRouter()
  const advanced = useAdvancedMode()
  const [collapsed, setCollapsed] = useState(false)
  const [width, setWidth] = useState(DEFAULT_SIDEBAR_W)
  const [pendingSlug, setPendingSlug] = useState<string | null>(null)
  const [tip, setTip] = useState<{ label: string; y: number } | null>(null)
  const [highlight, setHighlight] = useState<{ region: "main" | "foot"; y: number; h: number } | null>(null)
  // "All chats", fetched on demand; keyed so it never leaks to another company.
  const [allChats, setAllChats] = useState<{ key: string; chats: Chat[] } | null>(null)
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [chatsState, setChatsState] = useState<{ key: string; status: "loading" | "error" } | null>(null)
  // Search chats, the chat actions' status line and the "Archived" list: each keyed by company, like All chats.
  const [chatQuery, setChatQuery] = useState<{ key: string; q: string } | null>(null)
  const [chatNote, setChatNote] = useState<{ key: string; text: string } | null>(null)
  const [archivedList, setArchivedList] = useState<{ key: string; chats: Chat[] | "loading" | "error" } | null>(null)
  const asideRef = useRef<HTMLElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const footRef = useRef<HTMLDivElement>(null)

  // The drawer is never the icon rail.
  const rail = collapsed && !drawerOpen
  const routeCompanyId = pathname.startsWith("/c/") ? pathname.split("/")[2] || null : null
  const effectiveCompanyId = routeCompanyId ?? companyId
  const current = activeItem(pathname, search)
  const open = effectiveCompanyId ? openChatFrom(pathname) : null
  const openKey = effectiveCompanyId
  const expanded = openKey !== null && expandedKey === openKey && allChats?.key === openKey ? allChats.chats : null
  const openChats = visibleChats(assistant?.chats ?? [], expanded)
  const query = openKey !== null && chatQuery?.key === openKey ? chatQuery.q : ""
  const searching = query.trim() !== ""
  const archivedOpen = openKey !== null && archivedList?.key === openKey && Boolean(assistant?.hasArchived)
  const archivedChats = archivedOpen && Array.isArray(archivedList?.chats) ? archivedList.chats : []
  // Nothing archived any more: forget the list, so the next archive shows "Archived" closed, never a stale one open.
  if (archivedList && !assistant?.hasArchived) setArchivedList(null)
  const onScreen = open ? chatRowKey(open, [...openChats, ...archivedChats], rail) : (current?.slug ?? null)
  // The highlight moves on click, before the next page has rendered.
  const selected = pendingSlug ?? onScreen

  useEffect(() => {
    setPendingSlug(null)
    setChatNote(null)
    blendArrived()
  }, [pathname, search])

  // Links inside pages blend too, not only the rows here (which blend themselves). Capture phase, so it runs
  // before Next's Link handler, which then sees the click handled and stands down.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || !shouldBlend(event, false)) return
      const a = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!a || a.closest(".app-sidebar")) return
      const path = blendablePath({ href: a.href, target: a.target, download: a.hasAttribute("download") }, window.location)
      if (!path) return
      event.preventDefault()
      blendTo(path, (href) => router.push(href))
    }
    window.addEventListener("click", onClick, true)
    return () => window.removeEventListener("click", onClick, true)
  }, [router])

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
  // An action's note is said once (role=status), then cleared: it never lingers under later results or a reopen.
  useEffect(() => {
    if (!chatNote) return
    const timer = setTimeout(() => setChatNote(null), CHAT_NOTE_MS)
    return () => clearTimeout(timer)
  }, [chatNote])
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
    // While searching, the chat rows are hidden and measure 0: only the foot can take the highlight.
    setHighlight(selected ? ((searching ? null : find("main", mainRef.current)) ?? find("foot", footRef.current)) : null)
  // drawerOpen: the aside is display:none on a phone until the drawer opens, so every row measures 0 before then.
  }, [selected, rail, drawerOpen, advanced, width, effectiveCompanyId, assistant, openChats.length, archivedChats.length, searching])

  // The drawer is modal: focus moves in, Tab stays in, Escape closes.
  useEffect(() => {
    if (!drawerOpen) return
    const aside = asideRef.current
    aside?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
    const onKey = (event: KeyboardEvent) => {
      // The company switcher's and a chat row's menus, and the delete confirmation, handle their own keys.
      if ((event.target as Element | null)?.closest?.('[role="menu"], [role="alertdialog"]')) return
      if (event.key === "Escape") {
        // Search chats' Esc cleared its text: the drawer stays open.
        if (event.defaultPrevented) return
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

  // A company page needs a company; on the picker with none, only the
  // machine-wide destinations show.
  const foot = (visibleGroups(advanced).find((group) => group.id === "foot")?.items ?? []).filter(
    (item) => effectiveCompanyId || item.scope === "system"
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
  const navProps = { ...shared, companyId: effectiveCompanyId }
  const waiting = effectiveCompanyId ? pendingReviews : 0
  const chatHref = (rest = "") => `/c/${effectiveCompanyId}/chat${rest}`
  // Files or Skills open beside this chat stay open beside the next. Not from the phone's drawer: there they are the
  // whole screen, and would cover the chat that was picked.
  const panel = drawerOpen ? "" : panelQuery(searchParams)
  const highlightSpan = (region: "main" | "foot") =>
    highlight?.region === region ? (
      <span className="app-sidebar-highlight" aria-hidden style={{ transform: `translateY(${highlight.y}px)`, height: highlight.h }} />
    ) : null

  function toggleAllChats() {
    if (!effectiveCompanyId || !openKey) return
    const key = openKey
    if (expandedKey === key) return setExpandedKey(null)
    // Already fetched for this company: fresh chats are merged in, so no second fetch.
    if (allChats?.key === key) return setExpandedKey(key)
    if (chatsState?.key === key && chatsState.status === "loading") return
    loadAllChats(key)
  }

  function loadAllChats(key: string) {
    setChatsState({ key, status: "loading" })
    void listAssistantChats(key).then(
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

  /** "Archived": read when opened, and again after a change while it is open. */
  function loadArchived(key: string, showLoading: boolean) {
    if (showLoading) setArchivedList({ key, chats: "loading" })
    // Functional, so a late reply never reopens a list that was closed meanwhile.
    const land = (chats: Chat[] | "error") => setArchivedList((cur) => (cur?.key === key ? { key, chats } : cur))
    void listAssistantChats(key, true).then(
      (res) => land(res.ok ? res.chats : "error"),
      () => land("error")
    )
  }

  function toggleArchived() {
    if (!openKey) return
    if (archivedOpen) return setArchivedList(null)
    loadArchived(openKey, true)
  }

  /** After Archive, Unarchive or Delete: say so, and read every list on screen again (never patch them locally). */
  function chatChanged(message: string, changed: boolean) {
    if (!openKey) return
    const key = openKey
    setChatNote({ key, text: message })
    if (!changed) return
    router.refresh()
    if (expandedKey === key) {
      void listAssistantChats(key).then(
        (res) => (res.ok ? setAllChats({ key, chats: res.chats }) : undefined),
        () => {}
      )
    } else setAllChats(null)
    if (archivedOpen) loadArchived(key, false)
  }

  /** The row that had focus is about to go: land on New chat rather than nowhere. */
  function focusNewChat() {
    asideRef.current?.querySelector<HTMLElement>('[data-slug="new"]')?.focus()
  }

  const chatRow = (chat: Chat, archived: boolean) => (
    <ChatRowMenu
      key={chat.chatId}
      companyId={effectiveCompanyId ?? ""}
      chat={chat}
      archived={archived}
      onScreen={open?.chat === chat.chatId}
      onChanged={chatChanged}
      focusElsewhere={focusNewChat}
      besideHref={advanced && !archived ? `/c/${effectiveCompanyId}/side-by-side?add=${chat.chatId}${panel.replace("?", "&")}` : undefined}
    >
      <SidebarRow
        {...shared}
        href={chatHref(`/${chat.chatId}${panel}`)}
        slug={`chat:${chat.chatId}`}
        label={chat.title}
        icon={chat.icon ? <ChatIcon id={chat.icon} /> : null}
        className="app-sidebar-link app-sidebar-chat"
        unread={chat.unread}
      >
        {chat.pinned ? (
          <>
            <Pin className="app-sidebar-pin" aria-hidden />
            <span className="sr-only"> (pinned)</span>
          </>
        ) : null}
        <ChatSignalMark companyId={effectiveCompanyId ?? ""} chatId={chat.chatId}>
          {chat.unread ? <UnreadDot /> : null}
        </ChatSignalMark>
      </SidebarRow>
    </ChatRowMenu>
  )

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
          <Tip text="Close the menu" side="bottom">
            <button type="button" className="app-sidebar-toggle" onClick={onCloseDrawer} aria-label="Close menu">
              <X aria-hidden strokeWidth={1.7} />
            </button>
          </Tip>
        ) : (
          <Tip text={collapsed ? "Show labels: widen the sidebar" : "Hide labels: shrink the sidebar to icons"} side="right">
            <button
              type="button"
              className="app-sidebar-toggle"
              onClick={toggleCollapsed}
              aria-label={collapsed ? "Show labels" : "Hide labels"}
              aria-expanded={!collapsed}
            >
              <PanelLeft aria-hidden strokeWidth={1.7} />
            </button>
          </Tip>
        )}
      </div>

      <nav className="app-sidebar-nav" aria-label="Main navigation">
        {/* The label and the search sit above the scrolling list, not in it: pinned by layout, so they need no
            background of their own (a solid one showed as a darker strip on the Mac app's see-through sidebar). */}
        {effectiveCompanyId && !rail && assistant ? (
          <div className="app-sidebar-chats-head">
            <p className="app-sidebar-group-label">
              Chats
              {waiting > 0 ? (
                <Link
                  href={chatHref("?waiting=1")}
                  prefetch={false}
                  className="app-sidebar-badge"
                  data-approvals-badge
                  aria-label={waitingLabel(waiting)}
                >
                  {waiting}
                </Link>
              ) : null}
            </p>
            {assistant.chats.length > 0 || assistant.hasArchived ? (
              <ChatSearchField
                value={query}
                onChange={(q) => {
                  if (!openKey) return
                  setChatQuery({ key: openKey, q })
                  // A search replaces the list the note was about.
                  if (q.trim()) setChatNote(null)
                }}
              />
            ) : null}
          </div>
        ) : null}
        <div ref={mainRef} className="app-sidebar-scroll">
          {highlightSpan("main")}
          {effectiveCompanyId ? (
            <div className="app-sidebar-group" role="group" aria-label="Chats">
              {rail || !assistant ? (
                <OneChatRow
                  {...shared}
                  companyId={effectiveCompanyId}
                  href={chatHref()}
                  unread={assistant?.chats.some((c) => c.unread) ?? false}
                  waiting={waiting}
                />
              ) : (
                <>
                  {searching && effectiveCompanyId ? <ChatSearchResults companyId={effectiveCompanyId} query={query} panel={panel} /> : null}
                  <div className="app-sidebar-chats" role="group" aria-label={`${assistant.name} chats`} hidden={searching}>
                    {openChats.map((chat) => chatRow(chat, false))}
                    <SidebarRow
                      {...shared}
                      href={chatHref(`/new${panel}`)}
                      slug="new"
                      label="New chat"
                      icon={<Plus aria-hidden strokeWidth={1.8} />}
                      className="app-sidebar-link app-sidebar-chat"
                    />
                    {assistant.more ? (
                      <button
                        type="button"
                        className="app-sidebar-link app-sidebar-chat"
                        onClick={() => toggleAllChats()}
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
                    {assistant.hasArchived ? (
                      <button
                        type="button"
                        className="app-sidebar-link app-sidebar-chat"
                        onClick={() => toggleArchived()}
                        aria-expanded={archivedOpen}
                        aria-busy={archivedOpen && archivedList?.chats === "loading" ? true : undefined}
                      >
                        <span className="app-sidebar-label">Archived</span>
                      </button>
                    ) : null}
                    {archivedOpen && archivedList?.chats === "error" ? (
                      <p className="app-sidebar-chat-note" role="status">
                        Couldn&apos;t load the archived chats. Try again.
                      </p>
                    ) : null}
                    {archivedChats.length > 0 ? (
                      <div className="app-sidebar-archived" role="group" aria-label="Archived chats">
                        {archivedChats.map((chat) => chatRow(chat, true))}
                      </div>
                    ) : null}
                  </div>
                  {/* Archive, Unarchive and Delete say what happened here. Always mounted, so it is announced. */}
                  <p className="app-sidebar-chat-note" role="status">
                    {chatNote && chatNote.key === openKey ? chatNote.text : null}
                  </p>
                </>
              )}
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
