import { describe, expect, it } from "vitest"
import { CHAT_ITEM, NAV_GROUPS, activeItem, companyPageLinks, hrefFor, mobileNavItems, visibleGroups } from "./nav"

const find = (slug: string) => {
  const item = NAV_GROUPS.flatMap((group) => group.items).find((candidate) => candidate.slug === slug)
  if (!item) throw new Error(`no nav item ${slug}`)
  return item
}
const slugs = (advanced: boolean) => visibleGroups(advanced).flatMap((group) => group.items).map((item) => item.slug)

// The assistant's chats are rendered from data above these; the static list is
// the company's pages and the pinned foot.
describe("NAV_GROUPS", () => {
  it("is the company's pages, then the foot", () => {
    expect(NAV_GROUPS.map((group) => group.id)).toEqual(["company", "foot"])
    expect(NAV_GROUPS[0].label).toBe("Company")
    // Company profile is back in the sidebar, on top of Connected tools (owner, 2026-12-18), and still in the
    // switcher and the chat's name menu.
    expect(NAV_GROUPS[0].items.map((item) => item.slug)).toEqual(["records", "skills"])
    expect(NAV_GROUPS[1].items.map((item) => item.slug)).toEqual(["agents", "connectors", "side-by-side", "terminal", "settings"])
  })

  it("uses unique slugs", () => {
    const all = NAV_GROUPS.flatMap((group) => group.items).map((item) => item.slug)
    expect(new Set(all).size).toBe(all.length)
  })

  // AC20: the skills list is in both modes; Terminal keeps its rule.
  it("keeps Terminal for advanced mode only, and Skills in both", () => {
    expect(find("terminal").advancedOnly).toBe(true)
    expect(find("side-by-side").advancedOnly).toBe(true)
    expect(find("skills").advancedOnly).toBeUndefined()
    // What Alacrán knows was removed (owner, 2026-12-14).
    expect(NAV_GROUPS.flatMap((g) => g.items).some((i) => i.slug === "brain")).toBe(false)
  })

  // Home is the assistant's chat, reached from the Chats section.
  it("has no Home or Ask item", () => {
    const all = NAV_GROUPS.flatMap((group) => group.items).map((item) => item.slug)
    expect(all).not.toContain("dashboard")
    expect(all).not.toContain("chat")
    expect(all).not.toContain("ask")
  })

  // AC17: the Approvals page is gone; what waits shows in the chat.
  it("has no Approvals item", () => {
    expect(NAV_GROUPS.flatMap((group) => group.items).map((item) => item.slug)).not.toContain("tasks")
  })
})

describe("hrefFor", () => {
  it("scopes company destinations to the active company", () => {
    expect(hrefFor(find("records"), "acme")).toBe("/c/acme/records")
    expect(hrefFor(find("skills"), "acme")).toBe("/c/acme/skills")
    expect(hrefFor(CHAT_ITEM, "acme")).toBe("/c/acme/chat")
  })

  it("sends a company destination to the picker without an active company", () => {
    expect(hrefFor(find("records"), null)).toBe("/")
  })

  it("keeps system destinations global", () => {
    expect(hrefFor(find("connectors"), "acme")).toBe("/system/connectors")
    expect(hrefFor(find("settings"), null)).toBe("/system/settings")
  })
})

describe("activeItem", () => {
  it("matches company, advanced, and system routes", () => {
    expect(activeItem("/c/acme/agents")?.slug).toBe("agents")
    expect(activeItem("/c/acme/skills")?.slug).toBe("skills")
    expect(activeItem("/system/settings")?.slug).toBe("settings")
  })

  it("matches a nested route to its parent item", () => {
    expect(activeItem("/c/acme/skills/some-skill")?.slug).toBe("skills")
  })

  it("lights the phone's Chat tab on every chat route", () => {
    expect(activeItem("/c/acme/chat")).toBe(CHAT_ITEM)
    expect(activeItem("/c/acme/chat/new")).toBe(CHAT_ITEM)
  })

  it("no longer maps removed department slugs onto Records", () => {
    for (const slug of ["funnel", "finances", "content"]) expect(activeItem(`/c/acme/${slug}`)).toBeNull()
  })
})

describe("mobileNavItems", () => {
  // The shell adds Menu, which opens the whole sidebar (Terminal included in advanced mode).
  it("is Chat and Apps in both modes", () => {
    expect(mobileNavItems().map((item) => item.slug)).toEqual(["chat", "connectors"])
  })
})

// AC18: the company's pages open from the switcher and the chat's name menu. Company profile left
// them for the sidebar's foot, out of the chat area.
describe("companyPageLinks", () => {
  it("is Records, Skills and Company profile in simple mode", () => {
    expect(companyPageLinks("acme", false)).toEqual([
      { label: "Records", href: "/c/acme/records" },
      { label: "Skills", href: "/c/acme/skills" },
      { label: "Company profile", href: "/c/acme/agents" },
    ])
  })

  it("lists the same in advanced mode", () => {
    expect(companyPageLinks("acme", true).map((l) => l.label)).toEqual(["Records", "Skills", "Company profile"])
  })
})

describe("visibleGroups", () => {
  it("keeps simple mode to plain-language destinations, never a technical page", () => {
    expect(slugs(false)).toEqual(["records", "skills", "agents", "connectors", "settings"])
  })

  it("advanced mode adds Side by side and Terminal to the foot", () => {
    expect(slugs(true)).toEqual(["records", "skills", "agents", "connectors", "side-by-side", "terminal", "settings"])
  })
})
