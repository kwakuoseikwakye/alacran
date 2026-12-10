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
import { activeCompanyId, rememberCompany, rememberedCompany } from "./company-switcher"
import { ACTIVE_COMPANY_COOKIE } from "@/lib/os/active-company"

const render = (pendingReviews = 0) =>
  renderToStaticMarkup(React.createElement(Shell, { companyId: "acme", pendingReviews, commands: [], companies: [{ id: "acme", name: "Acme" }] }))
const strip = (html: string) => html.slice(html.indexOf('aria-label="Mobile navigation"'))

// Ruling 9, fix round 1: the phone strip is never a dead end.
describe("Shell's phone strip", () => {
  beforeEach(() => {
    route.pathname = "/c/acme/chat/new"
  })

  // AC18 + design review: each item carries a short visible word and a tooltip; the full label
  // is still the link's accessible name, and the visible word is hidden from it.
  it("is Chat, Connected tools and Menu, each with a visible word and a tooltip", () => {
    const html = strip(render())
    const names = [...html.matchAll(/<span class="sr-only">([^<]*)<\/span>/g)].map((m) => m[1])
    expect(names).toEqual(["Chat", "Connected tools", "Menu"])
    const words = [...html.matchAll(/<span class="bottom-nav-label" aria-hidden="true">([^<]*)<\/span>/g)].map((m) => m[1])
    expect(words).toEqual(["Chat", "Tools", "Menu"])
    const titles = [...html.matchAll(/title="([^"]*)"/g)].map((m) => m[1])
    expect(titles).toEqual(["Chat", "Connected tools", "Menu"])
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

  it("puts the red needs-you marker on Chat, and the count in its name and tooltip", () => {
    const html = strip(render(2))
    expect(html).toMatch(/href="\/c\/acme\/chat"[^>]*title="Chat, 2 waiting for your OK"[^>]*>.*bottom-nav-marker.*Chat, 2 waiting for your OK<\/span><\/a>/)
    expect(html).not.toContain("bg-primary")
    expect(strip(render(0))).not.toContain("bottom-nav-marker")
  })
})

// AC19, design review: the company shell remembers the company you are in, so Connected tools
// opened from the sidebar speaks for it. The name must be the one the server reads.
it("remembers the open company in the cookie the server reads", () => {
  const doc = { cookie: "" }
  rememberCompany("acme", doc)
  expect(doc.cookie).toBe(`${ACTIVE_COMPANY_COOKIE}=acme; path=/; max-age=31536000; SameSite=Lax`)
})

it("reads back only a company that still exists", () => {
  expect(rememberedCompany(["acme"], { cookie: "x=1; alacran-active-company=acme" })).toBe("acme")
  expect(rememberedCompany(["north"], { cookie: "alacran-active-company=acme" })).toBeNull()
  expect(rememberedCompany(["acme"], { cookie: "" })).toBeNull()
})

// Carry-over: a malformed cookie is no company, never a crashed shell.
it("reads a malformed cookie as no company, without throwing", () => {
  expect(() => rememberedCompany(["acme"], { cookie: "alacran-active-company=%E0%A4%A" })).not.toThrow()
  expect(rememberedCompany(["acme"], { cookie: "alacran-active-company=%E0%A4%A" })).toBeNull()
})

// Carry-over: the root shell starts from the server's id (no hydration mismatch), then follows the cookie.
it("activeCompanyId prefers the re-read cookie in the root fallback only", () => {
  expect(activeCompanyId(true, "acme", undefined)).toBe("acme")
  expect(activeCompanyId(true, "acme", "north")).toBe("north")
  expect(activeCompanyId(true, "acme", null)).toBeNull()
  expect(activeCompanyId(false, "acme", "north")).toBe("acme")
  expect(activeCompanyId(false, null, "north")).toBeNull()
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
