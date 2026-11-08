import { describe, it, expect } from "vitest"
import { NAV_GROUPS, hrefFor, activeItem } from "@/lib/os/nav"
import { legacyRedirect } from "@/lib/os/active-company"

const terminalItem = () => NAV_GROUPS.flatMap((g) => g.items).find((i) => i.slug === "terminal")

describe("Company Terminal Navigation & Route Resolution", () => {
  it("includes terminal in the foot, advanced mode only", () => {
    const item = terminalItem()
    expect(item).toBeDefined()
    expect(item?.label).toBe("Terminal")
    expect(item?.icon).toBe("Terminal")
    expect(item?.scope).toBe("company")
    expect(item?.advancedOnly).toBe(true)
  })

  it("resolves href for terminal under company scope", () => {
    expect(hrefFor(terminalItem()!, "acme")).toBe("/c/acme/terminal")
    expect(hrefFor(terminalItem()!, null)).toBe("/")
  })

  it("identifies terminal as active item for /c/[companyId]/terminal", () => {
    expect(activeItem("/c/acme/terminal")?.slug).toBe("terminal")
  })

  it("handles legacy /terminal redirect to company-scoped terminal", () => {
    expect(legacyRedirect("/terminal", "acme")).toBe("/c/acme/terminal")
    expect(legacyRedirect("/terminal", null)).toBe("/")
  })
})
