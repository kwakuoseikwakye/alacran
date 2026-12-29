import { describe, it, expect } from "vitest"
import React, { type ReactElement } from "react"
// Classic JSX transform (this repo's vitest config has no React plugin) needs
// `React` in global scope — same fix app/c/[companyId]/layout.test.ts uses.
globalThis.React = React

import { AgentCard } from "./agent-card"
import type { Agent } from "@/lib/adapters/types"
import type { CredentialRowFlag } from "@/lib/agent-card-flags"

/**
 * `AgentCard` is a plain (sync) function component — calling it directly
 * returns a React element tree (an object graph), never renders. Enough to
 * check whether a `CompanyCredentialRow` element sits inside an
 * `AdvancedOnly` wrapper, without jsdom or a real renderer.
 *
 * The walk follows every prop value that looks like an element or an array
 * of them, not just `children`, so a row inside another prop is found too.
 */
type ElementLike = ReactElement & { type: unknown; props?: Record<string, unknown> }

function isElementLike(value: unknown): value is ElementLike {
  return !!value && typeof value === "object" && "type" in (value as object) && "props" in (value as object)
}

function walk(node: unknown, insideAdvancedOnly: boolean, visit: (el: ElementLike, insideAdvancedOnly: boolean) => void) {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, insideAdvancedOnly, visit)
    return
  }
  if (!isElementLike(node)) return
  const isAdvancedOnly = typeof node.type === "function" && (node.type as { name?: string }).name === "AdvancedOnly"
  const nowInside = insideAdvancedOnly || isAdvancedOnly
  visit(node, nowInside)
  for (const value of Object.values(node.props ?? {})) {
    if (Array.isArray(value) || isElementLike(value)) walk(value, nowInside, visit)
  }
}

/** true = rendered outside AdvancedOnly (visible in simple mode); false =
 *  behind Advanced; undefined = the row isn't in the tree at all. */
function credentialRowVisibility(root: unknown, credentialKey: string): boolean | undefined {
  let found: boolean | undefined
  walk(root, false, (el, insideAdvancedOnly) => {
    if (
      typeof el.type === "function" &&
      (el.type as { name?: string }).name === "CompanyCredentialRow" &&
      (el.props as { credentialKey?: string } | undefined)?.credentialKey === credentialKey
    ) {
      found = !insideAdvancedOnly
    }
  })
  return found
}

const AGENT: Agent = { id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" }

function rows(overrides: Partial<Record<string, "company" | "machine" | "unset">>): CredentialRowFlag[] {
  const labels: Record<string, string> = { STRIPE_SECRET_KEY: "Stripe", SLACK_BOT_TOKEN: "Slack", NOTION_API_KEY: "Notion" }
  return Object.entries(labels).map(([credentialKey, label]) => ({
    credentialKey,
    label,
    source: overrides[credentialKey] ?? "unset",
  }))
}

describe("AgentCard credential row visibility", () => {
  it("keeps a row visible in simple mode once the company has made it its own", () => {
    const element = AgentCard({
      agent: AGENT,
      latestActivity: null,
      error: null,
      integrationStatus: "none",
      credentialRows: rows({ STRIPE_SECRET_KEY: "company", SLACK_BOT_TOKEN: "unset", NOTION_API_KEY: "machine" }),
    })

    expect(credentialRowVisibility(element, "STRIPE_SECRET_KEY")).toBe(true)
    // Nothing reads a company's own Slack key, so one nobody saved is not offered.
    expect(credentialRowVisibility(element, "SLACK_BOT_TOKEN")).toBeUndefined()
    expect(credentialRowVisibility(element, "NOTION_API_KEY")).toBe(false)
  })

  it("offers only Notion, behind Advanced, until a company sets one of its own", () => {
    const element = AgentCard({
      agent: AGENT,
      latestActivity: null,
      error: null,
      integrationStatus: "none",
      credentialRows: rows({}),
    })

    expect(credentialRowVisibility(element, "STRIPE_SECRET_KEY")).toBeUndefined()
    expect(credentialRowVisibility(element, "SLACK_BOT_TOKEN")).toBeUndefined()
    expect(credentialRowVisibility(element, "NOTION_API_KEY")).toBe(false)
  })
})

describe("the company card (tile)", () => {
  const NOW = new Date("2026-12-29T12:00:00Z")
  const chat = (n: number, title: string, updatedAt: string) => ({ chatId: `cccccccc-2222-4333-8444-00000000000${n}`, title, updatedAt, unread: false })
  const tile = (over: Partial<Parameters<typeof AgentCard>[0]> = {}) =>
    AgentCard({ agent: AGENT, latestActivity: null, error: null, integrationStatus: "No tools connected yet", layout: "tile", now: NOW, ...over })
  const text = (root: unknown) => {
    const out: string[] = []
    const visit = (n: unknown) => {
      if (typeof n === "string") return void out.push(n)
      if (Array.isArray(n)) return void n.forEach(visit)
      if (isElementLike(n)) Object.values(n.props ?? {}).forEach(visit)
    }
    visit(root)
    return out.join(" ")
  }
  const links = (root: unknown) => {
    const out: string[] = []
    walk(root, false, (el) => typeof el.props?.href === "string" && out.push(el.props.href as string))
    return out
  }

  it("shows the newest chats, each a link straight to it, and when the company was last used", () => {
    const card = tile({ chats: [chat(1, "Winter price list", "2026-12-29T10:00:00Z"), chat(2, "Supplier emails", "2026-12-20T10:00:00Z")] })
    expect(text(card)).toContain("Winter price list")
    expect(text(card)).toContain("Active 2 hours ago")
    expect(links(card)).toEqual(["/c/acme/chat/cccccccc-2222-4333-8444-000000000001", "/c/acme/chat/cccccccc-2222-4333-8444-000000000002"])
  })

  it("says the last thing saved, and counts it as use when it is newer than any chat", () => {
    const card = tile({
      chats: [chat(1, "Winter price list", "2026-12-20T10:00:00Z")],
      latestActivity: { id: "a", agentId: "acme", title: "Weekly digest", status: "done", timestamp: Date.parse("2026-12-28T12:00:00Z") / 1000 } as never,
    })
    expect(text(card)).toContain("Weekly digest")
    expect(text(card)).toContain("Active yesterday")
    // No clock time and no "done": every card said the same word.
    expect(text(card)).not.toMatch(/\bdone\b|\d+:\d\d/)
  })

  it("an unused company says what to do, not what is missing", () => {
    expect(text(tile())).toContain("No chats yet. Open it to start one.")
    expect(text(tile())).toContain("Not used yet")
    expect(text(tile())).not.toContain("No tools connected yet")
  })

  it("names a connected tool with that tool's own mark", () => {
    const marks: string[] = []
    walk(tile({ integrationStatus: "Notion connected" }), false, (el) => (el.type as { name?: string }).name === "BrandIcon" && marks.push(el.props?.id as string))
    expect(marks).toEqual(["notion"])
  })

  it("names a folder that isn't a company in words, never the internal id", () => {
    expect(text(tile({ agent: { ...AGENT, kind: "external" } }))).toContain("Your own folder")
    expect(text(tile())).not.toContain("command-set")
  })

  it("keeps the folder's path for Advanced", () => {
    const seen: boolean[] = []
    walk(tile(), false, (el, advanced) => el.props?.title === AGENT.rootPath && seen.push(advanced))
    expect(seen).toEqual([true])
  })
})

describe("AgentCard for a folder Alacrán doesn't manage", () => {
  it("offers Open in Terminal outside Advanced, and none of the company settings", () => {
    const names: Array<[string, boolean]> = []
    walk(
      AgentCard({ agent: { ...AGENT, kind: "external" }, latestActivity: null, error: null, integrationStatus: "none", showOpenTerminalButton: true }),
      false,
      (el, advanced) => typeof el.type === "function" && names.push([(el.type as { name: string }).name, advanced])
    )
    expect(names).toContainEqual(["OpenTerminalButton", false])
    expect(names.map(([n]) => n)).not.toContain("GoogleAccountsPicker")
  })
})
