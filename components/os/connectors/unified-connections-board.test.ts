import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, it, expect, vi } from "vitest"
import { UnifiedConnectionsBoard, CONNECTED_TOOLS_SENTENCE, NO_COMPANY_USE_LINE, type BoardCompany } from "./unified-connections-board"
import { ConnectionCard } from "./connection-card"
import { BrandLogo } from "@/lib/os/connectors/brand-logos"
import { BRAND_ICONS } from "@/lib/brand-icons"
import type { ConnectStatus } from "@/lib/connect/connect-status-impl"
import { INTEGRATIONS, type CatalogEntry } from "@/lib/os/connectors/integrations-catalog"
globalThis.React = React

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/system/connectors",
  useSearchParams: () => new URLSearchParams(),
}))

let advancedMode = false
vi.mock("@/components/advanced-only", () => ({ useAdvancedMode: () => advancedMode }))

vi.mock("./api-keys", () => ({
  ApiKeys: () => React.createElement("div", { "data-testid": "api-keys-mock" }, "API Keys Panel"),
}))

vi.mock("next/link", () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => React.createElement("a", { href, className }, children) }))
vi.mock("@/lib/save-mcp-servers", () => ({ saveMcpServers: vi.fn() }))

vi.mock("@/components/connect-help", () => ({
  ConnectHelp: () => React.createElement("button", null, "Help"),
}))

describe("UnifiedConnectionsBoard", () => {
  const mockConnectStatus: ConnectStatus = {
    aiExecutors: [
      {
        id: "claude-code",
        label: "Claude Code CLI",
        connected: true,
        detail: "Connected as test@example.com",
        guidance: { steps: [] },
      },
    ],
    google: {
      id: "google",
      label: "Google",
      connected: true,
      detail: "1 account connected (test@example.com)",
      guidance: { steps: [] },
      accounts: ["test@example.com"],
      grantedServices: ["gmail", "calendar"],
    },
    github: {
      id: "github",
      label: "GitHub",
      connected: false,
      detail: "Run `gh auth login`",
      guidance: { steps: ["Run gh auth login"] },
    },
    beeper: {
      id: "beeper",
      label: "Beeper",
      connected: false,
      detail: "Beeper desktop CLI not found",
      guidance: { steps: [] },
    },
    outlook: {
      id: "outlook",
      label: "Outlook",
      connected: false,
      detail: "Not signed in to Outlook yet.",
      guidance: { steps: [] },
    },
    notion: {
      companies: [{ agentId: "c1", companyName: "Acme", connected: true }],
    },
    departmentConnectors: [],
  }

  const mockCatalog: CatalogEntry[] = [
    {
      slug: "claude-code",
      name: "Claude Code",
      tagline: "Anthropic agentic CLI",
      category: "AI & Automation",
      mechanism: "cli",
      connected: true,
      keySaved: true,
      popular: true,
    },
    {
      slug: "beeper",
      name: "Beeper",
      tagline: "Unified local chat bridge",
      category: "Communication",
      mechanism: "cli",
      connected: false,
      keySaved: false,
      popular: true,
    },
    {
      slug: "slack",
      name: "Slack",
      tagline: "Channels & DMs",
      category: "Communication",
      mechanism: "api-key",
      connected: true,
      keySaved: true,
      popular: true,
    },
    {
      slug: "notion",
      name: "Notion",
      tagline: "Docs & databases",
      category: "Productivity",
      mechanism: "api-key",
      connected: false,
      keySaved: false,
      popular: true,
    },
    {
      slug: "figma",
      name: "Figma",
      tagline: "Design tokens via Figma MCP",
      category: "Creative",
      mechanism: "mcp",
      mcpUrl: "https://mcp.figma.com/mcp",
      connected: false,
      keySaved: false,
      popular: true,
    },
    {
      slug: "codex",
      name: "Codex CLI",
      tagline: "OpenAI agentic CLI",
      category: "AI & Automation",
      mechanism: "cli",
      connected: false,
      keySaved: false,
    },
  ]

  const render = (company: BoardCompany | null = null) =>
    renderToStaticMarkup(
      React.createElement(UnifiedConnectionsBoard, {
        initialConnectStatus: mockConnectStatus,
        initialCatalog: mockCatalog,
        company,
        offers: [],
        composioEnabled: false,
      })
    )
  const acme = (over: Partial<BoardCompany> = {}): BoardCompany => ({
    id: "acme",
    name: "Acme",
    executorId: "claude-code",
    granted: ["mcp:figma"],
    tools: [
      { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", url: "https://mcp.figma.com/mcp", readTools: [], inChat: "custom" },
      { id: "mcp:canva", kind: "mcp", name: "canva", label: "Canva", url: "https://mcp.canva.com/mcp", readTools: [], inChat: "custom" },
    ],
    ...over,
  })
  const section = (html: string, from: string, to: string) => html.slice(html.indexOf(from), to ? html.indexOf(to) : undefined)

  it("is one searchable list: header, sentence, search and Add by address", () => {
    advancedMode = false
    const html = render()
    expect(html).toContain("Connected tools")
    expect(html).toContain(CONNECTED_TOOLS_SENTENCE)
    expect(html).toMatch(/<input[^>]*type="search"[^>]*aria-label="Search tools"/)
    expect(html).toContain("Add by address")
    expect(html).toContain("Re-check")
    expect(html).toContain("Help")
  })

  it("orders Connected, Ready to connect, More tools, then Composio last", () => {
    advancedMode = false
    const html = render()
    const at = (s: string) => html.indexOf(s)
    expect(at("Connected<")).toBeGreaterThan(-1)
    expect(at("Connected<")).toBeLessThan(at("Ready to connect"))
    expect(at("Ready to connect")).toBeLessThan(at("More tools ("))
    expect(at("More tools (")).toBeLessThan(at(">Composio<"))
    expect(html).toMatch(/<details class="[^"]*"><summary[^>]*>More tools \(/)
    // Claude Code is connected and manages; Beeper waits under Ready with Set up.
    const connected = section(html, "Connected<", "Ready to connect")
    expect(connected).toContain("Claude Code")
    expect(connected).toContain(">Manage<")
    const ready = section(html, "Ready to connect", "More tools (")
    expect(ready).toContain("Beeper")
    expect(ready).toContain(">Set up<")
    expect(section(html, ">Composio<", "")).toContain("Off")
  })

  it("says how the open company's assistant uses each tool, in words", () => {
    advancedMode = false
    const html = render(acme())
    const connected = section(html, "Connected<", "Ready to connect")
    const figma = section(connected, ">Figma<", ">Canva<")
    expect(figma).toContain("Your assistant may use it")
    const canva = section(connected, ">Canva<", ">Claude Code<")
    expect(canva).toContain("Your assistant may not use it yet")
    expect(canva).toContain('href="/c/acme/agents#tools"')
    expect(section(connected, ">Claude Code<", "")).toContain("Your assistant runs on it")
    // The catalog's Figma is not repeated beside the company's own.
    expect(html.match(/>Figma</g)).toHaveLength(1)
  })

  it("with no company to speak for, says so plainly instead of guessing per row", () => {
    advancedMode = false
    const html = render()
    expect(html).toContain(NO_COMPANY_USE_LINE)
    expect(render(acme())).not.toContain(NO_COMPANY_USE_LINE)
    expect(html).not.toContain("Your assistant may")
    expect(html).not.toContain("Your assistant runs on it")
    expect(html).not.toContain("Not used in chat")
  })

  it("has no mechanism pills in either mode; the key file editor is Advanced only", () => {
    advancedMode = false
    const simple = render()
    expect(simple).not.toContain("MCP Servers (")
    expect(simple).not.toContain("API Keys Panel")
    advancedMode = true
    const adv = render()
    expect(adv).not.toContain("MCP Servers (")
    expect(adv).toContain("API Keys Panel")
    expect(adv).toContain("Slack")
  })

  it("draws real marks from Simple Icons and a lettermark where none is bundled", () => {
    expect(renderToStaticMarkup(React.createElement(BrandLogo, { slug: "github", name: "GitHub" }))).toContain(BRAND_ICONS.github.path)
    expect(renderToStaticMarkup(React.createElement(BrandLogo, { slug: "slack", name: "Slack" }))).not.toContain("<path")
  })

  // Looked up in simple-icons 16.39.0 by slug and title. A vendor moves off this list only by
  // gaining a real mark in scripts/generate-brand-icons.mjs; the changelog names the rest.
  it("letters only the catalog tools the Simple Icons dataset has no mark for", () => {
    const lettered = INTEGRATIONS.filter((i) => !renderToStaticMarkup(React.createElement(BrandLogo, { slug: i.slug, name: i.name })).includes("<path")).map((i) => i.slug).sort()
    expect(lettered).toEqual(["arcads", "attio", "beehiiv", "canva", "codex", "docusign", "freee", "gbrain", "gohighlevel", "lovable", "manychat", "outlook", "slack", "trakyo", "webinarjam", "zernio"])
    for (const slug of ["stripe", "obsidian", "miro", "meta", "airtable", "jira", "sentry"]) {
      expect(renderToStaticMarkup(React.createElement(BrandLogo, { slug, name: slug }))).toContain(BRAND_ICONS[slug as keyof typeof BRAND_ICONS].path)
    }
  })

  // Design review: G-Brain and Slack Bot used to drop their status to a second line under the
  // icon, with "Managed" floating at the far left. Every row is one block now: mark, name over
  // status, and the button (or "Managed") on the same right edge.
  it("lays key and managed tools into the same two-line row as every other tool", () => {
    const row = (entry: CatalogEntry) => renderToStaticMarkup(React.createElement(ConnectionCard, { entry, use: { kind: "not-yet" } }))
    const head = /^<li[^>]*><div class="flex min-w-0 items-center gap-3">.*<div class="min-w-0 flex-1">.*<\/div><\/div>(.*)<\/div><\/li>$/
    const gbrain = row({ slug: "gbrain", name: "G-Brain", tagline: "t", category: "Knowledge", mechanism: "cli", connected: true, keySaved: false })
    const m = gbrain.match(head)
    expect(m?.[1]).toMatch(/^<span[^>]*>Managed<\/span>$/)
    expect(gbrain).toMatch(/G-Brain<\/div><div class="flex[^"]*"><span>Connected<\/span>/)
    const slack = row({ slug: "slack", name: "Slack Bot", tagline: "t", category: "Communication", mechanism: "api-key", connected: false, keySaved: false, envKeys: ["SLACK_BOT_TOKEN"] })
    expect(slack.match(head)?.[1]).toMatch(/^<button[^>]*>Set up<\/button>$/)
    expect(slack).toMatch(/Slack Bot<\/div><div class="flex[^"]*"><span>Not connected<\/span>/)
  })

  it("paints a mark in the vendor's own colour in the light theme, not the lightened dark-ground fill", () => {
    const html = renderToStaticMarkup(React.createElement(BrandLogo, { slug: "github", name: "GitHub" }))
    expect(html).toContain(`--logo-light:${BRAND_ICONS.github.hex}`)
    expect(html).toContain(`--logo-dark:${BRAND_ICONS.github.onDark}`)
    expect(html).not.toContain("fill=")
  })
})
