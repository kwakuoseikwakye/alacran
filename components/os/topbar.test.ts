import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const route = { pathname: "/c/c1/dashboard" }
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ back: () => {}, forward: () => {}, push: () => {} }),
}))

import {
  resolveTopbarBreadcrumbs,
  Topbar,
  PALETTE_OPEN_EVENT,
} from "./topbar"
import { NAV_ICONS } from "./icons"
import { setBotNav } from "./bot-nav-store"

const CHAT = "00000000-0000-4000-8000-000000000001"
const BOTS = [
  { slug: "assistant", name: "Assistant", color: "#b91c1c", chats: [], more: false },
  { slug: "sales", name: "Sales", color: "#0369a1", chats: [{ chatId: CHAT, title: "Pricing for the new plan", updatedAt: "2026-11-08T00:00:00.000Z" }], more: false },
]

// Rulings 9 and 10.
describe("Topbar on bot routes", () => {
  const companies = [{ id: "c1", name: "Acme Corp" }]
  it("titles a bot route with the bot's name, and the chat's title when one is open", () => {
    expect(resolveTopbarBreadcrumbs("/c/c1/bots/sales", "c1", companies, BOTS).sectionLabel).toBe("Sales")
    expect(resolveTopbarBreadcrumbs("/c/c1/bots/sales/new", "c1", companies, BOTS).sectionLabel).toBe("Sales")
    expect(resolveTopbarBreadcrumbs(`/c/c1/bots/sales/${CHAT}`, "c1", companies, BOTS).sectionLabel).toBe("Sales · Pricing for the new plan")
  })

  it("switching company from a bot route lands on the other company's first bot", () => {
    expect(resolveTopbarBreadcrumbs(`/c/a/bots/x/${CHAT}`, "a", companies, BOTS).targetPathForCompany("b")).toBe("/c/b/dashboard")
    expect(resolveTopbarBreadcrumbs("/c/a/bots/x/settings", "a", companies).targetPathForCompany("b")).toBe("/c/b/dashboard")
  })

  it("the toolbar reads the bots the company's shell published", () => {
    route.pathname = `/c/c1/bots/sales/${CHAT}`
    setBotNav(BOTS)
    const html = renderToStaticMarkup(React.createElement(Topbar, { companies, activeCompanyId: "c1" }))
    setBotNav([])
    expect(html).toContain(">Sales · Pricing for the new plan<")
  })
})

describe("Topbar Breadcrumbs", () => {
  // The label beside the company switcher used to fall back to the URL slug,
  // so owners read "dashboard", "tasks" and "records" at the top of every page.
  it("names every page the way the menu does, never by its URL slug", () => {
    const companies = [{ id: "c1", name: "Acme Corp" }]
    const label = (pathname: string) => resolveTopbarBreadcrumbs(pathname, "c1", companies).sectionLabel
    expect(label("/c/c1/dashboard")).toBe("Chat")
    expect(label("/c/c1/tasks")).toBe("Approvals")
    expect(label("/c/c1/records")).toBe("Records")
    expect(label("/c/c1/skills")).toBe("Skills")
  })

  it("resolves brain and agents breadcrumb labels", () => {
    const companies = [{ id: "c1", name: "Acme Corp" }]
    expect(resolveTopbarBreadcrumbs("/c/c1/brain", "c1", companies).sectionLabel).toBe("What Alacrán knows")
    expect(resolveTopbarBreadcrumbs("/c/c1/agents", "c1", companies).sectionLabel).toBe("Company profile")
  })

  it("resolves skills subroute to Skills label", () => {
    const breadcrumbs = resolveTopbarBreadcrumbs("/c/acme/skills", "acme", [{ id: "acme", name: "Acme Corp" }])
    expect(breadcrumbs.section).toBe("Skills")
  })

  it("resolves terminal subroute to Terminal label", () => {
    const breadcrumbs = resolveTopbarBreadcrumbs("/c/acme/terminal", "acme", [{ id: "acme", name: "Acme Corp" }])
    expect(breadcrumbs.section).toBe("Terminal")

    const legacy = resolveTopbarBreadcrumbs("/terminal", "acme", [{ id: "acme", name: "Acme Corp" }])
    expect(legacy.section).toBe("Terminal")
  })

  it("has icon component for Terminal in NAV_ICONS", () => {
    expect(NAV_ICONS.Terminal).toBeDefined()
  })

  it("resolves root fleet view breadcrumb", () => {
    const crumb = resolveTopbarBreadcrumbs("/", null, [{ id: "c1", name: "Acme" }])
    expect(crumb.companyLabel).toBe("All companies")
    expect(crumb.sectionLabel).toBe("")
    expect(crumb.targetPathForCompany("c1")).toBe("/c/c1/dashboard")
  })

  it("resolves company scoped section breadcrumb", () => {
    const crumb = resolveTopbarBreadcrumbs("/c/c1/records", "c1", [{ id: "c1", name: "Acme Corp" }])
    expect(crumb.companyLabel).toBe("Acme Corp")
    expect(crumb.sectionLabel).toBe("Records")
  })

  it("computes target route when switching company", () => {
    const crumb = resolveTopbarBreadcrumbs("/c/c1/records", "c1", [{ id: "c1", name: "Acme Corp" }])
    expect(crumb.targetPathForCompany("c2")).toBe("/c/c2/records")
  })

  it("falls back to company id when name is not found in companies list", () => {
    const crumb = resolveTopbarBreadcrumbs("/c/unknown-co/tasks", "unknown-co", [{ id: "c1", name: "Acme Corp" }])
    expect(crumb.companyLabel).toBe("unknown-co")
    expect(crumb.sectionLabel).toBe("Approvals")
    expect(crumb.targetPathForCompany("c1")).toBe("/c/c1/tasks")
  })

  it("defaults to dashboard section when company route has no subpath", () => {
    const crumb = resolveTopbarBreadcrumbs("/c/c1", "c1", [{ id: "c1", name: "Acme Corp" }])
    expect(crumb.companyLabel).toBe("Acme Corp")
    expect(crumb.sectionLabel).toBe("Chat")
    expect(crumb.targetPathForCompany("c2")).toBe("/c/c2/dashboard")
  })

  it("resolves system paths and resets target company navigation to dashboard", () => {
    const crumb = resolveTopbarBreadcrumbs("/system/connectors", null, [{ id: "c1", name: "Acme" }])
    expect(crumb.companyLabel).toBe("All companies")
    expect(crumb.sectionLabel).toBe("Connected tools")
    expect(crumb.targetPathForCompany("c1")).toBe("/c/c1/dashboard")

    const crumb2 = resolveTopbarBreadcrumbs("/system/settings", "c1", [{ id: "c1", name: "Acme" }])
    expect(crumb2.companyLabel).toBe("Acme")
    expect(resolveTopbarBreadcrumbs("/system/settings", "c1", [{ id: "c1", name: "Acme" }]).sectionLabel).toBe("Preferences")
    expect(crumb2.targetPathForCompany("c2")).toBe("/c/c2/dashboard")
  })

  it("exports the command palette event constant", () => {
    expect(PALETTE_OPEN_EVENT).toBe("alacran:palette")
  })

  // The Search button dispatched this event for a release with nothing
  // listening, so clicking it did nothing. A constant alone proves no reader.
  it("has the command palette listening for the Search button's event", async () => {
    const { readFileSync } = await import("node:fs")
    const source = readFileSync(new URL("./command-palette.tsx", import.meta.url), "utf8")
    expect(source).toMatch(/addEventListener\(PALETTE_OPEN_EVENT/)
  })

  it("exports the Topbar component", () => {
    expect(typeof Topbar).toBe("function")
  })

})

describe("Topbar (the toolbar)", () => {
  const render = (activeCompanyId: string | null = "c1") =>
    renderToStaticMarkup(React.createElement(Topbar, { companies: [{ id: "c1", name: "Acme" }], activeCompanyId }))

  // The sidebar holds the destinations and the company switcher now; the
  // toolbar is history, the page's name, and search.
  it("is one slim row: back, forward, the page name and search", () => {
    route.pathname = "/c/c1/tasks"
    const html = render()
    expect(html).toContain('class="app-toolbar"')
    expect(html).toContain('aria-label="Back"')
    expect(html).toContain('aria-label="Forward"')
    expect(html).toContain(">Approvals<")
    expect(html).toContain('aria-label="Search"')
    expect(html).not.toContain("assistant")
  })

  it("carries no shortcut strip and no second company switcher", () => {
    const html = render()
    expect(html).not.toContain("workspace-shortcuts")
    expect(html).not.toContain("switch company")
    expect(html).not.toContain(">More<")
  })

})

describe("Topbar as the Mac window's drag handle", () => {
  // Electron ignores -webkit-app-region on anything inside a scrolling
  // element: with the toolbar inside #app-scroll the window could not be
  // dragged at all.
  it("sits beside the scroller in the root layout, never inside it", async () => {
    const { readFile } = await import("node:fs/promises")
    const layout = await readFile(new URL("../../app/layout.tsx", import.meta.url), "utf-8")
    const scroller = layout.indexOf('id="app-scroll"')
    const toolbar = layout.indexOf("<Topbar")
    expect(scroller).toBeGreaterThan(-1)
    expect(toolbar).toBeGreaterThan(-1)
    expect(toolbar).toBeLessThan(scroller)
  })
})
