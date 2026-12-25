import { COMMAND_APPS } from "@/lib/connect/connect-status-impl"
import { describe, expect, test } from "vitest"
import {
  INTEGRATIONS,
  connectKeysFor,
  integrationsByMechanism,
  assistantUse,
  ASSISTANT_USE_LABEL,
  connectionCatalog,
} from "./integrations-catalog"

describe("integrations-catalog.ts", () => {
  test("connectKeysFor returns declared envKeys or defaults to <SLUG>_API_KEY", () => {
    const notion = INTEGRATIONS.find((i) => i.slug === "notion")!
    expect(connectKeysFor(notion)).toEqual(["NOTION_API_KEY"])

    const beeper = INTEGRATIONS.find((i) => i.slug === "beeper")!
    expect(connectKeysFor(beeper)).toEqual([]) // Guidance only

    const stripe = INTEGRATIONS.find((i) => i.slug === "stripe")!
    expect(connectKeysFor(stripe)).toEqual(["STRIPE_SECRET_KEY"])
  })

  test("MCP tools return empty envKeys because they connect via .mcp.json directly", () => {
    const figma = INTEGRATIONS.find((i) => i.slug === "figma")!
    expect(figma.mechanism).toBe("mcp")
    expect(connectKeysFor(figma)).toEqual([])

    const canva = INTEGRATIONS.find((i) => i.slug === "canva")!
    expect(canva.mechanism).toBe("mcp")
    expect(connectKeysFor(canva)).toEqual([])

    const vercel = INTEGRATIONS.find((i) => i.slug === "vercel")!
    expect(vercel.mechanism).toBe("mcp")
    expect(connectKeysFor(vercel)).toEqual([])
  })

  test("consolidates Google sub-apps into unified Google connector via gog CLI", () => {
    const google = INTEGRATIONS.find((i) => i.slug === "google")!
    expect(google).toBeDefined()
    expect(google.mechanism).toBe("cli")
    expect(google.tagline).toContain("Gmail")

    // Sub-apps are not separate cards
    const slugs = INTEGRATIONS.map((i) => i.slug)
    expect(slugs).not.toContain("gmail")
    expect(slugs).not.toContain("googlecalendar")
    expect(slugs).not.toContain("googlesheets")
    expect(slugs).not.toContain("googledocs")
    expect(slugs).not.toContain("googledrive")
    expect(slugs).not.toContain("googlemeet")
  })

  test("integrationsByMechanism correctly groups tools by execution tier", () => {
    const mcpTools = integrationsByMechanism("mcp")
    expect(mcpTools.map((t) => t.slug)).toEqual(
      expect.arrayContaining(["figma", "canva", "vercel", "lovable", "docusign", "freee"])
    )

    const cliTools = integrationsByMechanism("cli")
    expect(cliTools.map((t) => t.slug)).toEqual(
      expect.arrayContaining(["google", "github", "beeper", "claude-code", "antigravity"])
    )

    const apiKeyTools = integrationsByMechanism("api-key")
    expect(apiKeyTools.map((t) => t.slug)).toEqual(
      expect.arrayContaining(["stripe", "notion", "slack"])
    )
  })

  test("assistantUse: a granted company tool, an ungranted one, the company's AI, and everything else", () => {
    expect(assistantUse("mcp:figma", ["mcp:figma"], "claude-code")).toBe("may-use")
    expect(assistantUse("composio:gmail", ["composio:gmail"], null)).toBe("may-use")
    expect(assistantUse("mcp:canva", ["mcp:figma"], "claude-code")).toBe("not-yet")
    expect(assistantUse("claude-code", [], "claude-code")).toBe("runs-on")
    expect(assistantUse("codex", [], "claude-code", ["claude-code", "codex"])).toBe("pick-in-chat")
    expect(assistantUse("kiro", [], "claude-code", ["claude-code", "codex"])).toBe("not-in-chat")
    expect(assistantUse("stripe", ["stripe"], "claude-code")).toBe("not-in-chat")
    expect(assistantUse("notion", [], "claude-code", [], true)).toBe("not-in-chat")
    expect(ASSISTANT_USE_LABEL["not-yet"]).toBe("Your assistant may not use it yet")
  })

  // Owner, 2026-12-25: a chat can use an app connected on the Apps page, and the page said "Not used in chat".
  test("assistantUse: an app reached by a command is every chat's once it is connected", () => {
    for (const id of Object.keys(COMMAND_APPS)) {
      expect(assistantUse(id, [], "claude-code", [], true), id).toBe("every-chat")
      expect(assistantUse(id, [], "claude-code", [], false), id).toBe("once-connected")
    }
  })

  test("connectionCatalog merges real connector statuses and stored keys honestly", () => {
    const statuses = [
      { id: "notion", state: "connected" },
      { id: "slack", state: "not_configured" },
    ]
    const savedEnv = {
      NOTION_API_KEY: "secret_val",
      STRIPE_SECRET_KEY: "stripe_val",
    }
    const mcpServers = [{ name: "figma", url: "https://mcp.figma.com/mcp" }]

    const catalog = connectionCatalog(statuses, savedEnv, mcpServers)

    // An API key is never tested against its vendor, so even a connector that
    // reports "connected" (a key exists) is only ever "Key saved".
    const notion = catalog.find((c) => c.slug === "notion")!
    expect(notion.connected).toBe(false)
    expect(notion.keySaved).toBe(true)

    const slack = catalog.find((c) => c.slug === "slack")!
    expect(slack.connected).toBe(false)
    expect(slack.keySaved).toBe(false)

    // Stripe reports no live status here, so connected must be false, but keySaved is true
    const stripe = catalog.find((c) => c.slug === "stripe")!
    expect(stripe.connected).toBe(false)
    expect(stripe.keySaved).toBe(true)

    // Figma is in mcpServers, so connected is true
    const figma = catalog.find((c) => c.slug === "figma")!
    expect(figma.connected).toBe(true)
  })
})

describe("every MCP entry declares the endpoint it will write", () => {
  /**
   * The modal used to fall back to `https://mcp.<slug>.com/mcp` when an entry
   * declared none, write that into the company's `.mcp.json`, and report
   * success. `linear` and `sentry` shipped that way.
   *
   * An invented MCP endpoint is not a broken link. If the host does not exist
   * today it can be registered by someone else tomorrow, and every install that
   * pressed the button then has an agent pointed at a stranger's MCP server —
   * which serves TOOL DEFINITIONS. That is a supply-chain exposure, and it is
   * the same class of mistake `lib/mcp-presets.ts` already documents paying
   * for: "an MCP endpoint is exactly the kind of value that looks plausible
   * when invented."
   *
   * So: no declared URL, no MCP mechanism. Verify the endpoint (the DCR curl
   * pair in mcp-presets.ts) before adding one back.
   */
  test("no entry claims mechanism 'mcp' without an mcpUrl", () => {
    const guessed = INTEGRATIONS.filter((i) => i.mechanism === "mcp" && !i.mcpUrl).map((i) => i.slug)
    expect(guessed).toEqual([])
  })

  test("every declared mcpUrl parses as https", () => {
    // Deliberately NOT "the host must not look like mcp.<slug>.com" — that was
    // the first version of this test and it rejected mcp.vercel.com, which is
    // the real, verified Vercel endpoint. The fallback's problem was never the
    // URL's shape, it was that nobody declared it.
    for (const entry of INTEGRATIONS.filter((i) => i.mechanism === "mcp")) {
      expect(new URL(entry.mcpUrl as string).protocol).toBe("https:")
    }
  })
})
