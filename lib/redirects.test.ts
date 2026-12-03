import { describe, it, expect } from "vitest"
// @ts-expect-error Next ships this compiled copy without types; it is the matcher redirects() uses
import { pathToRegexp, compile } from "next/dist/compiled/path-to-regexp"
import nextConfig from "../next.config"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(__dirname, "..")

const SLUGS = "org personas workflows jobs analytics roadmap doctor content content-social social funnel finances comms".split(" ")

/** The first rule that matches, as Next applies them: in order, first wins. */
async function match(path: string) {
  const rules = (await nextConfig.redirects?.()) ?? []
  for (const r of rules) {
    const keys: Array<{ name: string }> = []
    const m = pathToRegexp(r.source, keys).exec(path)
    if (m) return r
  }
  return null
}

/** Where a path actually lands: the first matching rule's destination, filled in. */
async function land(path: string) {
  const rules = (await nextConfig.redirects?.()) ?? []
  for (const r of rules) {
    const keys: Array<{ name: string | number }> = []
    const m = pathToRegexp(r.source, keys).exec(path)
    if (!m) continue
    const params = Object.fromEntries(keys.map((k, i) => [k.name, m[i + 1]]))
    // path-to-regexp rejects a query, so it is split off and put back.
    const [dest, query] = r.destination.split("?")
    return compile(dest)(params) + (query ? `?${query}` : "")
  }
  return null
}

describe("removed company pages redirect to the assistant's chat", () => {
  it.each(SLUGS)("%s, bare and nested", async (slug) => {
    for (const p of [`/c/acme/${slug}`, `/c/acme/${slug}/x/y`]) {
      const r = await match(p)
      expect(r?.destination).toBe("/c/:companyId/chat")
      expect(r?.permanent).toBe(false)
    }
  })

  it("leaves kept routes alone", async () => {
    for (const p of ["/c/acme/brain", "/c/acme/ask", "/c/acme/records", "/c/acme/records/x", "/c/acme/files", "/brain", "/c/acme/social-x", "/c/acme/chat", "/c/acme/chat/new"]) {
      expect(await match(p)).toBeNull()
    }
  })
})

// AC17: the Approvals page is gone; its address opens the chat with the tray showing.
describe("the old Approvals page", () => {
  it.each(["/c/acme/tasks", "/c/acme/tasks/x"])("%s lands on the chat's tray", async (from) => {
    expect(await land(from)).toBe("/c/acme/chat?waiting=1")
    expect((await match(from))?.permanent).toBe(false)
  })

  it("has no page of its own any more", () => {
    expect(fs.existsSync(path.join(ROOT, "app/c/[companyId]/tasks"))).toBe(false)
  })
})

// AC20: the Skills page is gone; any of its addresses opens the skills list beside the chat.
describe("the old Skills page", () => {
  it.each(["/c/acme/skills", "/c/acme/skills/x", "/c/acme/skills/x/SKILL.md"])("%s lands on the chat's skills list", async (from) => {
    expect(await land(from)).toBe("/c/acme/chat?skills=1")
    expect((await match(from))?.permanent).toBe(false)
  })

  it("has no page or API route of its own any more", () => {
    expect(fs.existsSync(path.join(ROOT, "app/c/[companyId]/skills"))).toBe(false)
    expect(fs.existsSync(path.join(ROOT, "app/api/skills"))).toBe(false)
  })
})

// AC18: Brain and Records are kept pages, so their addresses never 404.
describe("kept pages", () => {
  it.each(["app/brain/page.tsx", "app/c/[companyId]/brain/page.tsx", "app/c/[companyId]/records/page.tsx", "app/c/[companyId]/records/[slug]/page.tsx"])(
    "%s exists",
    (file) => {
      expect(fs.existsSync(path.join(ROOT, file))).toBe(true)
    }
  )
})

// AC6: Home and every old bot address land in the assistant's chat, never a 404.
describe("old bot addresses", () => {
  const CHAT = "cccccccc-2222-4333-8444-555555555555"
  it.each([
    ["/c/acme/dashboard", "/c/acme/chat"],
    ["/c/acme/bots", "/c/acme/chat"],
    ["/c/acme/bots/sales", "/c/acme/chat"],
    ["/c/acme/bots/sales/settings", "/c/acme/chat"],
    [`/c/acme/bots/assistant/${CHAT}`, `/c/acme/chat/${CHAT}`],
    [`/c/acme/bots/sales/${CHAT}`, `/c/acme/chat/${CHAT}`],
    ["/c/acme/bots/sales/new", "/c/acme/chat/new"],
    [`/c/acme/bots/sales/${CHAT}/extra`, "/c/acme/chat"],
  ])("%s lands on %s", async (from, to) => {
    expect(await land(from)).toBe(to)
    expect((await match(from))?.permanent).toBe(false)
  })

  // Risk note 9: the settings rule must come before the :chatId rule, or "settings" is taken for a chat id.
  it("matches a bot's settings page before it could be read as a chat", async () => {
    const rules = ((await nextConfig.redirects?.()) ?? []).map((r) => r.source)
    expect(rules.indexOf("/c/:companyId/bots/:bot/settings")).toBeLessThan(rules.indexOf("/c/:companyId/bots/:bot/:chatId"))
    expect(rules.indexOf("/c/:companyId/bots/:bot/:chatId")).toBeLessThan(rules.indexOf("/c/:companyId/bots/:rest*"))
  })
})
