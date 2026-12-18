import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import path from "node:path"
globalThis.React = React

const route = { pathname: "/c/acme/chat", advanced: false }

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, prefetch: () => {} }),
}))
vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => route.advanced }))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) =>
    React.createElement("a", { href, ...rest }, children),
}))
// Under vitest a PNG import is a bare URL string, not Next's {src,width,height}
// object, so next/image's dev-mode size check throws. Only fires when
// NODE_ENV isn't "production" — CI, not a shell that exports it.
vi.mock("@/components/alacran-mark", () => ({ AlacranMark: () => null }))
vi.mock("@/lib/assistant/actions", () => ({ listAssistantChats: async () => ({ ok: true, chats: [] }) }))

import {
  clampSidebarWidth,
  MIN_SIDEBAR_W,
  MAX_SIDEBAR_W,
  DEFAULT_SIDEBAR_W,
  COLLAPSED_SIDEBAR_W,
  SIDEBAR_WIDTH_KEY,
  SIDEBAR_COLLAPSED_KEY,
  Sidebar,
  visibleChats,
  chatRowKey,
} from "./sidebar"

const render = (props: Partial<React.ComponentProps<typeof Sidebar>> = {}) =>
  renderToStaticMarkup(
    React.createElement(Sidebar, {
      companyId: "acme",
      pendingReviews: 0,
      companies: [{ id: "acme", name: "Acme Catering" }],
      ...props,
    })
  )

describe("Sidebar Geometry & Constants", () => {
  it("defines default, min, max, and collapsed widths", () => {
    expect(DEFAULT_SIDEBAR_W).toBe(232)
    expect(MIN_SIDEBAR_W).toBe(190)
    expect(MAX_SIDEBAR_W).toBe(420)
    expect(COLLAPSED_SIDEBAR_W).toBe(56)
  })

  it("clamps width within boundaries", () => {
    expect(clampSidebarWidth(0)).toBe(190)
    expect(clampSidebarWidth(189.9)).toBe(190)
    expect(clampSidebarWidth(232)).toBe(232)
    expect(clampSidebarWidth(420.1)).toBe(420)
    expect(clampSidebarWidth(9999)).toBe(420)
  })

  it("exports storage keys for width and collapsed state", () => {
    expect(SIDEBAR_WIDTH_KEY).toBe("alacran.sidebar.w")
    expect(SIDEBAR_COLLAPSED_KEY).toBe("alacran.sidebar.collapsed")
  })
})

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const chats = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ chatId: uuid(i + 1), title: `Chat ${i + 1}`, updatedAt: "2026-11-08T00:00:00.000Z" }))
const ASSISTANT = { name: "Assistant", chats: chats(8), more: true }

describe("Sidebar", () => {
  beforeEach(() => {
    route.pathname = "/c/acme/chat/new"
    route.advanced = false
  })

  it("opens with the company you're in", () => {
    expect(render({ assistant: ASSISTANT })).toContain("Acme Catering")
  })

  // AC18: one assistant's chats, then the foot. The company's pages open from the switcher.
  it("shows only the assistant's chats above the foot, and nothing about bots", () => {
    const html = render({ assistant: ASSISTANT })
    for (const label of ["Chats", "New chat", "Connected tools", "Preferences"]) {
      expect(html).toContain(`>${label}<`)
    }
    for (const label of ["What Alacrán knows", "Records", "Approvals"]) expect(html).not.toContain(`>${label}<`)
    expect(html.indexOf(">New chat<")).toBeLessThan(html.indexOf(">Connected tools<"))
    // Company profile is in the foot, on top of Connected tools (owner, 2026-12-18).
    const foot = html.slice(html.indexOf("app-sidebar-foot"))
    expect(foot.indexOf(">Company profile<")).toBeGreaterThan(-1)
    expect(foot.indexOf(">Company profile<")).toBeLessThan(foot.indexOf(">Connected tools<"))
    expect(html).not.toMatch(/>Bots<|New bot|\/bots\/|app-sidebar-bot|settings" aria-label/)
    expect(html).not.toContain(">Home<")
    expect(html).not.toContain(">Terminal<")
    expect(html).not.toContain(">Skills<")
    expect(html).not.toContain("Developer")
  })

  it("adds Terminal to the foot in advanced mode, and only there", () => {
    route.advanced = true
    const html = render({ assistant: ASSISTANT })
    const foot = html.slice(html.indexOf("app-sidebar-foot"))
    for (const label of ["Connected tools", "Terminal", "Preferences"]) expect(foot).toContain(`>${label}<`)
    expect(html).not.toContain(">Skills<")
    route.advanced = false
    expect(render({ assistant: ASSISTANT })).not.toContain(">Terminal<")
  })

  it("lists the newest chats, at most eight, then New chat and All chats", () => {
    const html = render({ assistant: ASSISTANT })
    expect(html).toContain(`href="/c/acme/chat/${uuid(1)}"`)
    expect(html).toContain(`href="/c/acme/chat/${uuid(8)}"`)
    expect(html.match(/data-slug="chat:/g)).toHaveLength(8)
    expect(html).toMatch(/href="\/c\/acme\/chat\/new"[^>]*>.*New chat</)
    expect(html).toContain(">All chats<")
  })

  it("lists the chats on every company page, not only on a chat", () => {
    route.pathname = "/c/acme/records"
    expect(render({ assistant: ASSISTANT }).match(/data-slug="chat:/g)).toHaveLength(8)
  })

  it("never lists more than eight even if handed more", () => {
    const html = render({ assistant: { ...ASSISTANT, chats: chats(12) } })
    expect(html.match(/data-slug="chat:/g)).toHaveLength(8)
  })

  it("offers no All chats when there are eight or fewer", () => {
    expect(render({ assistant: { ...ASSISTANT, more: false } })).not.toContain(">All chats<")
  })

  it("marks the open chat, keyed chat:<id>", () => {
    route.pathname = `/c/acme/chat/${uuid(3)}`
    expect(render({ assistant: ASSISTANT })).toMatch(new RegExp(`data-slug="chat:${uuid(3)}"[^>]*aria-current="page"`))
  })

  it("marks New chat on /new", () => {
    expect(render({ assistant: ASSISTANT })).toMatch(/data-slug="new"[^>]*aria-current="page"/)
  })

  it("groups the chats and gives New chat a plus, not a bullet", () => {
    const html = render({ assistant: { ...ASSISTANT, name: "Ama" } })
    expect(html).toMatch(/class="app-sidebar-chats" role="group" aria-label="Ama chats"/)
    expect(html).toMatch(/data-slug="new"[^>]*class="app-sidebar-link app-sidebar-chat"><svg/)
  })

  it("All chats is a toggle, collapsed to begin with", () => {
    expect(render({ assistant: ASSISTANT })).toMatch(/aria-expanded="false"[^>]*><span class="app-sidebar-label">All chats</)
  })

  it("keeps the foot outside the scrolling middle, so it stays pinned", () => {
    const html = render({ assistant: ASSISTANT })
    const scroll = html.indexOf('class="app-sidebar-scroll"')
    const foot = html.indexOf('class="app-sidebar-foot"')
    expect(scroll).toBeGreaterThan(-1)
    expect(html.slice(scroll, foot)).toContain(">New chat<")
    expect(html.slice(scroll, foot)).not.toContain(">Preferences<")
    expect(html.slice(foot)).toContain(">Preferences<")
  })

  it("as the phone drawer: a modal dialog with a close button and no rail controls", () => {
    const html = render({ assistant: ASSISTANT, drawerOpen: true })
    expect(html).toMatch(/<aside[^>]*aria-label="Menu"[^>]*role="dialog"[^>]*aria-modal="true"/)
    expect(html).toContain('aria-label="Close menu"')
    expect(html).not.toContain("Hide labels")
    expect(html).not.toContain("Resize sidebar")
    expect(html).toContain(">Preferences<")
    expect(html).toContain(">Connected tools<")
  })

  it("marks the current foot page", () => {
    route.pathname = "/system/connectors"
    const html = render({ assistant: ASSISTANT })
    expect(html).toMatch(/href="\/system\/connectors"[^>]*aria-current="page"/)
    expect(html).not.toMatch(/data-slug="chat:[^"]*"[^>]*aria-current/)
  })

  // AC17: one red count of everything waiting, on "Chats", opening the chat's tray.
  it("counts what is waiting on Chats, with a name, opening the tray", () => {
    const html = render({ assistant: ASSISTANT, pendingReviews: 3 })
    const badge = html.match(/<a[^>]*data-approvals-badge[^>]*>3<\/a>/)?.[0] ?? ""
    expect(badge).toContain('aria-label="3 waiting for your OK"')
    expect(badge).toContain('href="/c/acme/chat?waiting=1"')
    expect(html.match(/data-approvals-badge/g)).toHaveLength(1)
  })

  it("shows no count when nothing waits", () => {
    expect(render({ assistant: ASSISTANT, pendingReviews: 0 })).not.toContain("data-approvals-badge")
  })

  it("names the count on the rail's Chat row", () => {
    // The rail is the collapsed state, which only the client effect sets; the root fallback draws the same single row.
    const html = render({ pendingReviews: 3 })
    expect(html).toMatch(/data-slug="chat"[^>]*aria-label="Chat, 3 waiting for your OK"/)
  })

  it("the root fallback (no assistant data) shows the Chat row and the count", () => {
    route.pathname = "/system/settings"
    const html = render({ pendingReviews: 2 })
    expect(html).toMatch(/href="\/c\/acme\/chat"[^>]*data-slug="chat"/)
    expect(html).toContain("data-approvals-badge")
    expect(html).toMatch(/data-approvals-badge[^>]*>2</)
  })

  it("shows no company pages and no chats on the picker when no company is active", () => {
    route.pathname = "/"
    const html = render({ companyId: null })
    expect(html).not.toContain('href="/c/')
    expect(html).not.toContain(">Chats<")
    expect(html).toContain(">Connected tools<")
    expect(html).toContain(">Preferences<")
  })
})

describe("visibleChats", () => {
  const c = (n: number) => ({ chatId: uuid(n), title: `Chat ${n}`, updatedAt: "x" })
  it("is the fresh eight until All chats is expanded", () => {
    expect(visibleChats([c(1), c(2)], null)).toEqual([c(1), c(2)])
  })
  // A chat made after expanding is in the layout's fresh list, not the snapshot.
  it("puts fresh chats first and adds the expanded snapshot's others once each", () => {
    const fresh = [c(0), ...Array.from({ length: 7 }, (_, i) => c(i + 1))]
    const snapshot = Array.from({ length: 10 }, (_, i) => c(i + 1))
    const list = visibleChats(fresh, snapshot)
    expect(list[0]).toEqual(c(0))
    expect(list.map((chat) => chat.chatId)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(uuid))
    expect(chatRowKey({ chat: uuid(0) }, list, false)).toBe(`chat:${uuid(0)}`)
  })
})

describe("pinned chats", () => {
  const c = (n: number, over = {}) => ({ chatId: uuid(n), title: `Chat ${n}`, updatedAt: "x", ...over })
  it("never push the newest eight out", () => {
    const fresh = [c(20, { pinned: true }), c(21, { pinned: true }), ...Array.from({ length: 9 }, (_, i) => c(i))]
    expect(visibleChats(fresh, null).map((x) => x.chatId)).toEqual([20, 21, 0, 1, 2, 3, 4, 5, 6, 7].map(uuid))
  })
  it("a row says it is pinned in words, and shows the chat's icon", () => {
    const html = render({ assistant: { name: "Ama", chats: [c(1, { pinned: true, icon: "megaphone" }), c(2)], more: false } })
    expect(html.match(/\(pinned\)/g)).toHaveLength(1)
    expect(html).toContain("lucide-megaphone")
  })
})

describe("chatRowKey", () => {
  const chats = [{ chatId: uuid(1), title: "t", updatedAt: "x" }]
  it("keys /new, an unlisted chat, a listed chat and the rail's single Chat row", () => {
    expect(chatRowKey({ chat: "new" }, chats, false)).toBe("new")
    expect(chatRowKey({ chat: uuid(9) }, chats, false)).toBe("chat")
    expect(chatRowKey({ chat: uuid(1) }, chats, false)).toBe(`chat:${uuid(1)}`)
    expect(chatRowKey({ chat: uuid(1) }, chats, true)).toBe("chat")
  })
})

describe("the sidebar's chat actions (v276)", () => {
  beforeEach(() => {
    route.pathname = "/c/acme/chat/new"
    route.advanced = false
  })

  // AC1: a ⋯ button beside each chat's link, never inside it, named for the chat.
  it.each([
    ["expanded sidebar", false],
    ["phone drawer", true],
  ])("every chat row in the %s has its own ⋯ menu button, beside the link", (_where, drawerOpen) => {
    const html = render({ assistant: ASSISTANT, drawerOpen })
    for (let n = 1; n <= 8; n++) {
      expect(html).toMatch(new RegExp(`</a><button type="button" class="app-sidebar-chat-more" aria-label="More for Chat ${n}"[^>]*aria-haspopup="menu"`))
    }
    expect(html.match(/class="app-sidebar-chat-more"/g)).toHaveLength(8)
    expect(html).not.toContain("More for New chat")
    // No button nested in a link: opening the menu never navigates.
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>).)*<button/)
  })

  it("the drawer's key trap leaves the menus and the delete confirmation their own keys", () => {
    const src = readFileSync(path.join(process.cwd(), "components/os/sidebar.tsx"), "utf-8")
    expect(src).toContain(`'[role="menu"], [role="alertdialog"]'`)
  })

  // AC2: both modes, and AGENTS.md says so.
  it.each([false, true])("the menu, Search chats and Archived show with Advanced %s", (advanced) => {
    route.advanced = advanced
    const html = render({ assistant: { ...ASSISTANT, hasArchived: true } })
    expect(html.match(/class="app-sidebar-chat-more"/g)).toHaveLength(8)
    expect(html).toContain('aria-label="Search chats"')
    expect(html).toContain(">Archived<")
  })

  it("AGENTS.md records them under the chat exception", () => {
    const agents = readFileSync(path.join(process.cwd(), "AGENTS.md"), "utf-8")
    expect(agents).toMatch(/Archive[\s\S]*Delete[\s\S]*Search chats/)
  })

  // AC9: Archived only when there is something archived.
  it("offers Archived, collapsed, only when a chat is archived", () => {
    expect(render({ assistant: { ...ASSISTANT, hasArchived: true } })).toMatch(/aria-expanded="false"[^>]*><span class="app-sidebar-label">Archived</)
    expect(render({ assistant: ASSISTANT })).not.toContain(">Archived<")
    expect(render({ assistant: { ...ASSISTANT, hasArchived: false } })).not.toContain(">Archived<")
  })

  // AC12: the field sits at the top of the chat group, in the sidebar and the drawer; not in the rail or fallback.
  it("shows Search chats above the chat list in the expanded sidebar and the drawer, not in the rail or the root fallback", () => {
    for (const drawerOpen of [false, true]) {
      const html = render({ assistant: ASSISTANT, drawerOpen })
      expect(html).toMatch(/<input type="search"[^>]*aria-label="Search chats"[^>]*placeholder="Search chats"[^>]*maxLength="200"/)
      expect(html.indexOf("Search chats")).toBeLessThan(html.indexOf('class="app-sidebar-chats"'))
    }
    expect(render({ pendingReviews: 0 })).not.toContain("Search chats")
    expect(render({ assistant: { ...ASSISTANT, chats: [], more: false } })).not.toContain("Search chats")
    expect(render({ assistant: { ...ASSISTANT, chats: [], more: false, hasArchived: true } })).toContain("Search chats")
  })

  it("has one always-present status line for what an action did", () => {
    expect(render({ assistant: ASSISTANT })).toMatch(/<\/div><p class="app-sidebar-chat-note" role="status"><\/p>/)
  })

  // AC15: the new rules are built from tokens only.
  it("the new CSS uses tokens, never a raw colour", () => {
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")
    const rules = css.split("}").filter((rule) => /app-sidebar-chat-more|app-sidebar-search|app-sidebar-result|app-sidebar-snippet|app-sidebar-tag|data-destructive/.test(rule))
    expect(rules.length).toBeGreaterThan(8)
    for (const rule of rules) expect(rule.slice(rule.indexOf("{"))).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
  })
})
