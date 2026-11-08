import { describe, expect, it } from "vitest"
import { CHAT_ITEM, NAV_GROUPS, activeItem, hrefFor, mobileHref, mobileNavItems, visibleGroups } from "./nav"

const find = (slug: string) => {
  const item = NAV_GROUPS.flatMap((group) => group.items).find((candidate) => candidate.slug === slug)
  if (!item) throw new Error(`no nav item ${slug}`)
  return item
}
const slugs = (advanced: boolean) => visibleGroups(advanced).flatMap((group) => group.items).map((item) => item.slug)

// Ruling 9: the bots are rendered from data above these; the static list is
// the company's pages and the pinned foot.
describe("NAV_GROUPS", () => {
  it("is the company's pages, then the foot", () => {
    expect(NAV_GROUPS.map((group) => group.id)).toEqual(["company", "foot"])
    expect(NAV_GROUPS[0].label).toBe("Company")
    expect(NAV_GROUPS[0].items.map((item) => item.label)).toEqual(["What Alacrán knows", "Records", "Approvals", "Company profile"])
    expect(NAV_GROUPS[1].items.map((item) => item.slug)).toEqual(["connectors", "terminal", "skills", "settings"])
  })

  it("uses unique slugs", () => {
    const all = NAV_GROUPS.flatMap((group) => group.items).map((item) => item.slug)
    expect(new Set(all).size).toBe(all.length)
  })

  it("keeps Terminal and Skills for advanced mode only", () => {
    expect(find("terminal").advancedOnly).toBe(true)
    expect(find("skills").advancedOnly).toBe(true)
    expect(find("brain").advancedOnly).toBeUndefined()
  })

  // Home is the first bot now, reached from the Bots section.
  it("has no Home or Ask item", () => {
    const all = NAV_GROUPS.flatMap((group) => group.items).map((item) => item.slug)
    expect(all).not.toContain("dashboard")
    expect(all).not.toContain("ask")
  })
})

describe("hrefFor", () => {
  it("scopes company destinations to the active company", () => {
    expect(hrefFor(find("records"), "acme")).toBe("/c/acme/records")
    expect(hrefFor(find("skills"), "acme")).toBe("/c/acme/skills")
    expect(hrefFor(CHAT_ITEM, "acme")).toBe("/c/acme/dashboard")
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
    expect(activeItem("/c/acme/tasks")?.slug).toBe("tasks")
    expect(activeItem("/c/acme/agents")?.slug).toBe("agents")
    expect(activeItem("/c/acme/brain")?.slug).toBe("brain")
    expect(activeItem("/c/acme/skills")?.slug).toBe("skills")
    expect(activeItem("/system/settings")?.slug).toBe("settings")
  })

  it("matches a nested route to its parent item", () => {
    expect(activeItem("/c/acme/skills/some-skill")?.slug).toBe("skills")
  })

  it("lights the phone's Chat tab on every bot route and on Home", () => {
    expect(activeItem("/c/acme/bots/sales/new")).toBe(CHAT_ITEM)
    expect(activeItem("/c/acme/dashboard")).toBe(CHAT_ITEM)
  })

  it("no longer maps removed department slugs onto Records", () => {
    for (const slug of ["funnel", "finances", "content"]) expect(activeItem(`/c/acme/${slug}`)).toBeNull()
  })
})

describe("mobileNavItems", () => {
  // The shell adds Menu, which opens the whole sidebar (Terminal included in advanced mode).
  it("is Chat, Approvals, Records in both modes", () => {
    expect(mobileNavItems().map((item) => item.label)).toEqual(["Chat", "Approvals", "Records"])
  })
})

describe("mobileHref", () => {
  it("sends Chat to the bot you're in, else the first bot", () => {
    expect(mobileHref(CHAT_ITEM, "/c/acme/bots/sales/00000000-0000-4000-8000-000000000001", "acme")).toBe("/c/acme/bots/sales")
    expect(mobileHref(CHAT_ITEM, "/c/acme/records", "acme")).toBe("/c/acme/dashboard")
    expect(mobileHref(CHAT_ITEM, "/", null)).toBe("/")
  })

  it("leaves every other tab where hrefFor puts it", () => {
    const records = NAV_GROUPS[0].items.find((item) => item.slug === "records")!
    expect(mobileHref(records, "/c/acme/bots/sales", "acme")).toBe("/c/acme/records")
  })
})

describe("visibleGroups", () => {
  it("keeps simple mode to plain-language destinations, never a technical page", () => {
    expect(slugs(false)).toEqual(["brain", "records", "tasks", "agents", "connectors", "settings"])
  })

  it("advanced mode adds Terminal and Skills in the foot", () => {
    expect(slugs(true)).toEqual(["brain", "records", "tasks", "agents", "connectors", "terminal", "skills", "settings"])
  })
})
