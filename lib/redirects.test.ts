import { describe, it, expect } from "vitest"
// @ts-expect-error Next ships this compiled copy without types; it is the matcher redirects() uses
import { pathToRegexp } from "next/dist/compiled/path-to-regexp"
import nextConfig from "../next.config"

const SLUGS = "org personas workflows jobs analytics roadmap doctor content content-social social funnel finances comms".split(" ")

async function match(path: string) {
  const rules = (await nextConfig.redirects?.()) ?? []
  for (const r of rules) {
    const m = pathToRegexp(r.source).exec(path)
    if (m) return r
  }
  return null
}

describe("removed company pages redirect to the Home chat", () => {
  it.each(SLUGS)("%s, bare and nested", async (slug) => {
    for (const p of [`/c/acme/${slug}`, `/c/acme/${slug}/x/y`]) {
      const r = await match(p)
      expect(r?.destination).toBe("/c/:companyId/dashboard")
      expect(r?.permanent).toBe(false)
    }
  })

  it("leaves kept routes alone", async () => {
    for (const p of ["/c/acme/brain", "/c/acme/dashboard", "/c/acme/ask", "/c/acme/records", "/c/acme/tasks", "/c/acme/files", "/c/acme/social-x"]) {
      expect(await match(p)).toBeNull()
    }
  })
})
