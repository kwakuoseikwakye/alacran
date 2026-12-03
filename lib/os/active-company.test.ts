import { describe, it, expect } from "vitest"
import { resolveActiveCompany, resolveToolsCompany, legacyRedirect, ACTIVE_COMPANY_COOKIE, getActiveCompanyRoot } from "./active-company"

describe("resolveActiveCompany", () => {
  it("returns the cookie's company when it still exists on disk", () => {
    expect(resolveActiveCompany("acme", ["acme", "northwind"])).toBe("acme")
  })

  it("returns null when the cookie names a company that is gone", () => {
    expect(resolveActiveCompany("deleted", ["acme"])).toBeNull()
  })

  it("returns null when there is no cookie", () => {
    expect(resolveActiveCompany(undefined, ["acme"])).toBeNull()
  })

  it("returns null when no companies exist", () => {
    expect(resolveActiveCompany("acme", [])).toBeNull()
  })
})

// AC19, design review: Connected tools opened from the sidebar (no switcher pick) still
// knows which company's assistant it is speaking for.
describe("resolveToolsCompany", () => {
  const a = { id: "acme", kind: "command-set" }
  const b = { id: "north", kind: "command-set" }
  const ext = { id: "ext", kind: "external" }
  it("is the company you were last in", () => {
    expect(resolveToolsCompany("north", [a, b])).toBe(b)
  })
  it("is the only company when nothing was remembered", () => {
    expect(resolveToolsCompany(undefined, [a, ext])).toBe(a)
    expect(resolveToolsCompany("gone", [a])).toBe(a)
  })
  it("is null when several companies exist and none was remembered, or the remembered one has no assistant", () => {
    expect(resolveToolsCompany(undefined, [a, b])).toBeNull()
    expect(resolveToolsCompany("ext", [a, b, ext])).toBeNull()
    expect(resolveToolsCompany(undefined, [ext])).toBeNull()
  })
})

describe("legacyRedirect", () => {
  it("sends machine-scoped routes to /system regardless of active company", () => {
    expect(legacyRedirect("/connect", null)).toBe("/system/connectors")
    expect(legacyRedirect("/settings", null)).toBe("/system/settings")
  })

  it("sends company-scoped routes into the active company", () => {
    expect(legacyRedirect("/activity", "acme")).toBe("/c/acme/activity")
    expect(legacyRedirect("/files", "acme")).toBe("/c/acme/files")
    expect(legacyRedirect("/assistant", "acme")).toBe("/c/acme/chat")
    expect(legacyRedirect("/doctor", "acme")).toBe("/c/acme/chat")
  })

  it("sends company-scoped routes to the picker when no company is active", () => {
    expect(legacyRedirect("/activity", null)).toBe("/")
    expect(legacyRedirect("/files", null)).toBe("/")
    expect(legacyRedirect("/assistant", null)).toBe("/")
    expect(legacyRedirect("/doctor", null)).toBe("/")
  })

  it("redirects /roadmap to active company scoped path", () => {
    expect(legacyRedirect("/roadmap", "acme")).toBe("/c/acme/chat")
    expect(legacyRedirect("/roadmap", null)).toBe("/")
  })

  it("redirects /analytics to active company scoped path", () => {
    expect(legacyRedirect("/analytics", "acme")).toBe("/c/acme/chat")
    expect(legacyRedirect("/analytics", null)).toBe("/")
  })

  it("redirects /skills to the skills list beside the active company's chat", () => {
    expect(legacyRedirect("/skills", "acme")).toBe("/c/acme/chat?skills=1")
    expect(legacyRedirect("/skills", null)).toBe("/")
  })

  it("redirects /personas to active company scoped path", () => {
    expect(legacyRedirect("/personas", "acme")).toBe("/c/acme/chat")
    expect(legacyRedirect("/personas", null)).toBe("/")
  })

  it("redirects /social and /social/beehiiv to active company scoped paths", () => {
    expect(legacyRedirect("/social", "acme")).toBe("/c/acme/chat")
    expect(legacyRedirect("/social", null)).toBe("/")
    expect(legacyRedirect("/social/beehiiv", "acme")).toBe("/c/acme/chat")
    expect(legacyRedirect("/social/beehiiv", null)).toBe("/")
  })

  it("sends every removed 1.0 page to the Home chat", () => {
    for (const p of ["/network", "/assistant", "/org", "/funnel", "/social/beehiiv"]) {
      expect(legacyRedirect(p, "acme")).toBe("/c/acme/chat")
      expect(legacyRedirect(p, null)).toBe("/")
    }
  })

  it("sends the old Approvals page to the chat with its tray open", () => {
    expect(legacyRedirect("/tasks", "acme")).toBe("/c/acme/chat?waiting=1")
    expect(legacyRedirect("/tasks", null)).toBe("/")
  })

  it("returns null for a path it does not own", () => {
    expect(legacyRedirect("/c/acme/brain", "acme")).toBeNull()
    expect(legacyRedirect("/", "acme")).toBeNull()
  })
})

describe("ACTIVE_COMPANY_COOKIE", () => {
  it("is a stable name", () => {
    expect(ACTIVE_COMPANY_COOKIE).toBe("alacran-active-company")
  })
})

describe("getActiveCompanyRoot", () => {
  it("returns null for unknown company id", async () => {
    const root = await getActiveCompanyRoot("non-existent-company-xyz")
    expect(root).toBeNull()
  })
})
