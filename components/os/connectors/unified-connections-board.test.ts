import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, it, expect, vi } from "vitest"
import { UnifiedConnectionsBoard, CONNECTED_TOOLS_SENTENCE, NO_COMPANY_USE_LINE, COMPOSIO_GROUP, COMPOSIO_TAGLINE, type BoardCompany } from "./unified-connections-board"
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
      category: "AI agents",
      mechanism: "cli",
      connected: true,
      keySaved: true,
    },
    {
      slug: "antigravity",
      name: "Google Antigravity",
      tagline: "An AI agent from Google",
      category: "AI agents",
      mechanism: "cli",
      connected: false,
      keySaved: false,
    },
    {
      slug: "beeper",
      name: "Beeper",
      tagline: "Unified local chat bridge",
      category: "Chats",
      mechanism: "cli",
      connected: false,
      keySaved: false,
    },
    {
      slug: "slack",
      name: "Slack",
      tagline: "Channels and messages",
      category: "Chats",
      mechanism: "api-key",
      connected: true,
      keySaved: true,
    },
    {
      slug: "notion",
      name: "Notion",
      tagline: "Docs and databases",
      category: "Mail, calendar and notes",
      mechanism: "api-key",
      connected: false,
      keySaved: false,
    },
    {
      slug: "figma",
      name: "Figma",
      tagline: "Design tokens via Figma MCP",
      category: "Design and documents",
      mechanism: "mcp",
      mcpUrl: "https://mcp.figma.com/mcp",
      connected: false,
      keySaved: false,
    },
    {
      slug: "codex",
      name: "Codex CLI",
      tagline: "OpenAI agentic CLI",
      category: "AI agents",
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

  it("puts AI agents in their own group at the top, then Composio, then the tools by what they're for", () => {
    advancedMode = false
    const html = render()
    const at = (s: string) => html.indexOf(`aria-label="${s}"`)
    const order = ["AI agents", COMPOSIO_GROUP, "Chats", "Mail, calendar and notes", "Design and documents"]
    for (const label of order) expect(at(label), label).toBeGreaterThan(-1)
    expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b))
    // Claude Code leads the agents and Antigravity is back beside it; Codex is with them, not with the tools.
    const agents = section(html, 'aria-label="AI agents"', `aria-label="${COMPOSIO_GROUP}"`)
    expect(agents.indexOf(">Claude Code<")).toBeLessThan(agents.indexOf(">Google Antigravity<"))
    expect(agents).toContain(">Codex CLI<")
    expect(agents).toContain(">Manage<")
    // Composio is the first row under the agents, with its own description.
    const composio = section(html, `aria-label="${COMPOSIO_GROUP}"`, 'aria-label="Chats"')
    expect(composio).toContain(">Composio<")
    expect(composio).toContain(COMPOSIO_TAGLINE)
    expect(composio).toContain("Off")
    expect(section(html, 'aria-label="Chats"', 'aria-label="Mail, calendar and notes"')).toContain(">Set up<")
    expect(html).not.toContain("More tools (")
  })

  it("shows every row's one-line description, and the catalog has one for every tool", () => {
    advancedMode = false
    const html = render()
    for (const entry of mockCatalog) expect(html, entry.slug).toContain(`>${entry.tagline}<`)
    for (const entry of INTEGRATIONS) expect(entry.tagline.trim().length, entry.slug).toBeGreaterThan(10)
  })

  it("lists only tools Alacrán can do something with", () => {
    const slugs = INTEGRATIONS.map((i) => i.slug)
    for (const gone of ["gbrain", "obsidian", "whatsapp", "manychat", "attio", "gohighlevel", "beehiiv", "meta", "zernio", "webinarjam", "trakyo", "miro", "arcads"]) {
      expect(slugs, gone).not.toContain(gone)
    }
  })

  it("says how the open company's assistant uses each tool, in words", () => {
    advancedMode = false
    const html = render(acme())
    const own = section(html, 'aria-label="Added to Acme"', 'aria-label="Chats"')
    const figma = section(own, ">Figma<", ">Canva<")
    expect(figma).toContain("Your assistant may use it")
    const canva = section(own, ">Canva<", "")
    expect(canva).toContain("Your assistant may not use it yet")
    expect(canva).toContain('href="/c/acme/agents#tools"')
    expect(section(html, ">Claude Code<", ">Google Antigravity<")).toContain("Your assistant runs on it")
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
    expect(lettered).toEqual(["canva", "codex", "docusign", "freee", "lovable", "outlook", "slack"])
    for (const slug of ["stripe", "github", "figma", "airtable", "jira", "sentry"]) {
      expect(renderToStaticMarkup(React.createElement(BrandLogo, { slug, name: slug }))).toContain(BRAND_ICONS[slug as keyof typeof BRAND_ICONS].path)
    }
  })

  // Design review: every row is one block: mark, then name, description and status stacked, and the
  // button (or "Managed") on the same right edge.
  it("lays key and managed tools into the same row as every other tool", () => {
    const row = (entry: CatalogEntry) => renderToStaticMarkup(React.createElement(ConnectionCard, { entry, use: { kind: "not-yet" } }))
    const head = /^<li[^>]*><div class="flex min-w-0 items-center gap-3">.*<div class="min-w-0 flex-1">.*<\/div><\/div>(.*)<\/div><\/li>$/
    const managed = row({ slug: "kiro", name: "Kiro", tagline: "An agent", category: "AI agents", mechanism: "cli", connected: true, keySaved: false })
    expect(managed).toMatch(/Kiro<\/div><div class="line-clamp-2[^"]*" title="An agent">An agent<\/div><div class="[^"]*flex[^"]*"><span>Connected<\/span>/)
    const slack = row({ slug: "slack", name: "Slack Bot", tagline: "A bot", category: "Chats", mechanism: "api-key", connected: false, keySaved: false, envKeys: ["SLACK_BOT_TOKEN"] })
    expect(slack.match(head)?.[1]).toMatch(/^<button[^>]*>Set up<\/button>$/)
    expect(slack).toMatch(/Slack Bot<\/div><div class="line-clamp-2[^"]*" title="A bot">A bot<\/div><div class="[^"]*flex[^"]*"><span>Not connected<\/span>/)
  })

  it("paints a mark in the vendor's own colour in the light theme, not the lightened dark-ground fill", () => {
    const html = renderToStaticMarkup(React.createElement(BrandLogo, { slug: "github", name: "GitHub" }))
    expect(html).toContain(`--logo-light:${BRAND_ICONS.github.hex}`)
    expect(html).toContain(`--logo-dark:${BRAND_ICONS.github.onDark}`)
    expect(html).not.toContain("fill=")
  })
})
