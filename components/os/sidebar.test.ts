import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const route = { pathname: "/c/acme/dashboard", advanced: false }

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
vi.mock("@/lib/bots/actions", () => ({ listBotChats: async () => ({ ok: true, chats: [] }), createBot: async () => ({ ok: false, message: "" }), retryBotCommit: async () => ({ ok: true }) }))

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
  botRowKey,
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
const BOTS = [
  { slug: "assistant", name: "Assistant", color: "#b91c1c", chats: chats(8), more: true },
  { slug: "sales", name: "Sales", color: "#0369a1", chats: [{ chatId: uuid(99), title: "Sales pipeline", updatedAt: "2026-11-08T00:00:00.000Z" }], more: false },
]

describe("Sidebar", () => {
  beforeEach(() => {
    route.pathname = "/c/acme/bots/assistant/new"
    route.advanced = false
  })

  it("opens with the company you're in", () => {
    expect(render({ bots: BOTS })).toContain("Acme Catering")
  })

  // Ruling 9: Bots, then the company's pages, then the foot.
  it("shows simple mode's bots and plain destinations, and nothing technical", () => {
    const html = render({ bots: BOTS })
    for (const label of ["Bots", "Assistant", "Sales", "What Alacrán knows", "Records", "Approvals", "Company profile", "Connected tools", "Preferences"]) {
      expect(html).toContain(`>${label}<`)
    }
    expect(html.indexOf(">Bots<")).toBeLessThan(html.indexOf(">What Alacrán knows<"))
    expect(html.indexOf(">Company profile<")).toBeLessThan(html.indexOf(">Connected tools<"))
    expect(html).not.toContain(">Home<")
    expect(html).not.toContain(">Terminal<")
    expect(html).not.toContain(">Skills<")
    expect(html).not.toContain("Developer")
  })

  it("adds Terminal and Skills to the foot in advanced mode", () => {
    route.advanced = true
    const html = render({ bots: BOTS })
    const foot = html.slice(html.indexOf("app-sidebar-foot"))
    for (const label of ["Connected tools", "Terminal", "Skills", "Preferences"]) expect(foot).toContain(`>${label}<`)
  })

  it("folds open the selected bot's chats, at most eight, then New chat and All chats", () => {
    const html = render({ bots: BOTS })
    expect(html).toContain(`href="/c/acme/bots/assistant/${uuid(1)}"`)
    expect(html).toContain(`href="/c/acme/bots/assistant/${uuid(8)}"`)
    expect(html.match(/data-slug="chat:/g)).toHaveLength(8)
    expect(html).toMatch(/href="\/c\/acme\/bots\/assistant\/new"[^>]*>.*New chat</)
    expect(html).toContain(">All chats<")
    // Another bot's chats stay folded.
    expect(html).not.toContain("Sales pipeline")
  })

  it("never lists more than eight even if handed more", () => {
    const html = render({ bots: [{ ...BOTS[0], chats: chats(12) }] })
    expect(html.match(/data-slug="chat:/g)).toHaveLength(8)
  })

  it("offers no All chats when the bot has eight or fewer", () => {
    route.pathname = "/c/acme/bots/sales/new"
    const html = render({ bots: BOTS })
    expect(html).toContain("Sales pipeline")
    expect(html).not.toContain(">All chats<")
  })

  it("marks the open chat, keyed chat:<id>", () => {
    route.pathname = `/c/acme/bots/assistant/${uuid(3)}`
    expect(render({ bots: BOTS })).toMatch(new RegExp(`data-slug="chat:${uuid(3)}"[^>]*aria-current="page"`))
  })

  it("marks New chat on /new, keyed new:<slug>", () => {
    route.pathname = "/c/acme/bots/sales/new"
    expect(render({ bots: BOTS })).toMatch(/data-slug="new:sales"[^>]*aria-current="page"/)
  })

  it("indents chats under their bot and gives New chat a plus, not a bullet", () => {
    const html = render({ bots: BOTS })
    expect(html).toMatch(/class="app-sidebar-chats" role="group" aria-label="Assistant chats"/)
    expect(html).toMatch(/data-slug="new:assistant"[^>]*class="app-sidebar-link app-sidebar-chat"><svg/)
  })

  it("All chats is a toggle, collapsed to begin with", () => {
    expect(render({ bots: BOTS })).toMatch(/aria-expanded="false"[^>]*><span class="app-sidebar-label">All chats</)
  })

  it("draws the bot's initial from its first character, even an emoji", () => {
    const html = render({ bots: [{ ...BOTS[0], name: "🦂 Scout" }] })
    expect(html).toContain(">🦂</span>")
  })

  it("keeps the foot outside the scrolling middle, so it stays pinned", () => {
    const html = render({ bots: BOTS })
    const scroll = html.indexOf('class="app-sidebar-scroll"')
    const foot = html.indexOf('class="app-sidebar-foot"')
    expect(scroll).toBeGreaterThan(-1)
    expect(html.slice(scroll, foot)).toContain(">Company profile<")
    expect(html.slice(scroll, foot)).not.toContain(">Preferences<")
    expect(html.slice(foot)).toContain(">Preferences<")
  })

  it("as the phone drawer: a modal dialog with a close button and no rail controls", () => {
    const html = render({ bots: BOTS, drawerOpen: true })
    expect(html).toMatch(/<aside[^>]*aria-label="Menu"[^>]*role="dialog"[^>]*aria-modal="true"/)
    expect(html).toContain('aria-label="Close menu"')
    expect(html).not.toContain("Hide labels")
    expect(html).not.toContain("Resize sidebar")
    expect(html).toContain(">Preferences<")
    expect(html).toContain(">Connected tools<")
  })

  it("marks the bot, keyed bot:<slug>, when no listed chat is open", () => {
    route.pathname = "/c/acme/bots/sales/settings"
    expect(render({ bots: BOTS })).toMatch(/data-slug="bot:sales"[^>]*aria-current="page"/)
  })

  it("marks the current company page", () => {
    route.pathname = "/c/acme/tasks"
    const html = render({ bots: BOTS })
    expect(html).toMatch(/href="\/c\/acme\/tasks"[^>]*aria-current="page"/)
    // On a company page no bot is open.
    expect(html).not.toContain('data-slug="chat:')
  })

  it("counts what is waiting on Approvals, where an approved item can fly to", () => {
    expect(render({ bots: BOTS, pendingReviews: 3 })).toMatch(/data-approvals-badge[^>]*>3</)
  })

  it("puts a New bot control beside Bots for a company it can write to", () => {
    // A button that opens the new-bot dialog, not a link to some bot's settings.
    // Written out, not a bare icon, while the sidebar is expanded.
    expect(render({ bots: BOTS, canAddBot: true })).toMatch(/<button type="button" class="app-sidebar-add">[\s\S]*?<span>New bot<\/span><\/button>/)
  })

  it("gives an external company no New bot control and no bot settings", () => {
    const html = render({ bots: BOTS, canAddBot: false })
    expect(html).not.toContain("New bot")
    expect(html).not.toContain("app-sidebar-bot-gear")
    expect(html).not.toMatch(/bots\/[a-z]+\/settings/)
  })

  it("each bot row has a labelled settings link, marked open for the open bot (review fix 2)", () => {
    route.pathname = "/c/acme/bots/sales/settings"
    const html = render({ bots: BOTS, canAddBot: true })
    expect(html).toMatch(/<a href="\/c\/acme\/bots\/assistant\/settings" aria-label="Assistant settings" title="Assistant settings" class="app-sidebar-bot-gear">/)
    expect(html).toMatch(/<a href="\/c\/acme\/bots\/sales\/settings" aria-label="Sales settings" aria-current="page"/)
    expect(html).toMatch(/<div class="app-sidebar-bot-row" data-open="">\s*<a href="\/c\/acme\/bots\/sales"/)
    route.pathname = "/c/acme/dashboard"
  })

  it("shows no company pages and no bots on the picker when no company is active", () => {
    route.pathname = "/"
    const html = render({ companyId: null })
    expect(html).not.toContain('href="/c/')
    expect(html).not.toContain(">Bots<")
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
    expect(botRowKey({ bot: "assistant", chat: uuid(0) }, list, false)).toBe(`chat:${uuid(0)}`)
  })
})

describe("botRowKey", () => {
  const chats = [{ chatId: uuid(1), title: "t", updatedAt: "x" }]
  it("keys /new, /settings, a listed chat and the rail", () => {
    expect(botRowKey({ bot: "sales", chat: "new" }, chats, false)).toBe("new:sales")
    expect(botRowKey({ bot: "sales", chat: "settings" }, chats, false)).toBe("bot:sales")
    expect(botRowKey({ bot: "sales", chat: uuid(1) }, chats, false)).toBe(`chat:${uuid(1)}`)
    expect(botRowKey({ bot: "sales", chat: uuid(1) }, chats, true)).toBe("bot:sales")
  })
})
