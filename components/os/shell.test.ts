import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const route = { pathname: "/c/acme/chat/new" }
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, prefetch: () => {} }),
}))
vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => false }))
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: React.ReactNode; prefetch?: boolean }) =>
    React.createElement("a", { href, ...rest }, children),
}))
vi.mock("@/components/alacran-mark", () => ({ AlacranMark: () => null }))
vi.mock("@/lib/assistant/actions", () => ({ listAssistantChats: async () => ({ ok: true, chats: [] }) }))
vi.mock("@/components/os/command-palette", () => ({ CommandPalette: () => null }))

import { Shell } from "./shell"

const render = (pendingReviews = 0) =>
  renderToStaticMarkup(React.createElement(Shell, { companyId: "acme", pendingReviews, commands: [], companies: [{ id: "acme", name: "Acme" }] }))
const strip = (html: string) => html.slice(html.indexOf('aria-label="Mobile navigation"'))

// Ruling 9, fix round 1: the phone strip is never a dead end.
describe("Shell's phone strip", () => {
  beforeEach(() => {
    route.pathname = "/c/acme/chat/new"
  })

  // AC18: icons only; each label is still the link's accessible name.
  it("is Chat, Connected tools and Menu, icons only", () => {
    const html = strip(render())
    const names = [...html.matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1])
    expect(names).toEqual(["Chat", "Connected tools", "Menu"])
    expect(html).not.toMatch(/<span>(Chat|Connected tools|Menu)<\/span>/)
    expect(html).toContain('href="/system/connectors"')
    expect(html).not.toContain("Approvals")
    expect(html).not.toContain("Records")
  })

  it("Chat goes to the assistant's chat from anywhere", () => {
    expect(strip(render())).toContain('href="/c/acme/chat"')
    route.pathname = "/c/acme/records"
    expect(strip(render())).toContain('href="/c/acme/chat"')
  })

  it("Menu opens the sidebar as a dialog, closed to begin with", () => {
    const html = render()
    expect(strip(html)).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/)
    expect(html).not.toContain("data-drawer")
    expect(html).not.toContain("app-drawer-backdrop")
  })

  it("puts the waiting dot on Chat, and the count in its name", () => {
    const html = strip(render(2))
    expect(html).toMatch(/href="\/c\/acme\/chat"[^>]*>.*rounded-full bg-primary.*Chat, 2 waiting for your OK<\/span><\/a>/)
    expect(strip(render(0))).not.toContain("rounded-full bg-primary")
  })
})

describe("the first run", () => {
  afterEach(() => {
    route.pathname = "/c/acme/chat/new"
  })

  it("/welcome is full-screen: no sidebar and no phone strip", () => {
    for (const p of ["/welcome", "/welcome/"]) {
      route.pathname = p
      expect(render()).toBe("")
    }
  })

  it("a path that merely starts with the letters is not the first run", () => {
    route.pathname = "/welcomed"
    expect(render()).not.toBe("")
  })
})
