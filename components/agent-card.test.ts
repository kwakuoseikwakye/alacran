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

describe("AgentCard plain words", () => {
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

  it("names a company's kind in words, never the internal id", () => {
    const tile = AgentCard({ agent: AGENT, latestActivity: null, error: null, integrationStatus: "No tools connected yet", layout: "tile" })
    expect(text(tile)).toContain("Company")
    expect(text(tile)).not.toContain("command-set")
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
