/** The Connected tools page's groups, top to bottom: AI agents lead. Each is shown under this name. */
export const INTEGRATION_CATEGORIES = [
  "AI agents",
  "Chats",
  "Mail, calendar and notes",
  "Code and websites",
  "Money",
  "Design and documents",
] as const

export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number]

export type ConnectionMechanism = "cli" | "mcp" | "api-key"

export type Integration = {
  slug: string
  name: string
  /** One line, in plain words, shown under the name on every row. */
  tagline: string
  category: IntegrationCategory
  mechanism: ConnectionMechanism
  connectorId?: string
  envKeys?: string[]
  mcpUrl?: string
}

/**
 * Only tools Alacrán can actually do something with. Removed on 2026-12-10 because nothing in the app
 * read them: G-Brain (its status was hard-coded "connected") and Notes Vault (it only checked that a
 * folder existed); WhatsApp (Beeper is how WhatsApp connects); and ten key-only tools whose saved key
 * no feature ever read (ManyChat, Attio, GoHighLevel, beehiiv, Meta Ads, Zernio, WebinarJam, Trakyo,
 * Miro, Arcads). Composio is the route to apps like those.
 */
export const INTEGRATIONS: Integration[] = [
  // AI agents. Antigravity sits second: it comes back to the chat once its key check passes.
  { slug: "claude-code", name: "Claude Code", tagline: "The AI that does the work in Alacrán", category: "AI agents", mechanism: "cli", connectorId: "claude-code", envKeys: ["ANTHROPIC_API_KEY"] },
  { slug: "antigravity", name: "Google Antigravity", tagline: "Google's AI agent, for chats and the Terminal", category: "AI agents", mechanism: "cli", connectorId: "antigravity", envKeys: ["GEMINI_API_KEY"] },
  { slug: "kiro", name: "Kiro", tagline: "Amazon's AI agent, for the Terminal", category: "AI agents", mechanism: "cli", connectorId: "kiro" },
  { slug: "codex", name: "Codex CLI", tagline: "OpenAI's AI agent, for chats and the Terminal", category: "AI agents", mechanism: "cli", connectorId: "codex", envKeys: ["OPENAI_API_KEY"] },
  { slug: "kimi", name: "Kimi", tagline: "Moonshot AI's agent, for the Terminal", category: "AI agents", mechanism: "cli", connectorId: "kimi" },

  // Chats
  { slug: "beeper", name: "Beeper", tagline: "Your chats in one place: WhatsApp, iMessage, Signal, Telegram and more", category: "Chats", mechanism: "cli", connectorId: "beeper", envKeys: [] },
  { slug: "slack", name: "Slack Bot", tagline: "A bot that can post in your Slack channels", category: "Chats", mechanism: "api-key", connectorId: "slack", envKeys: ["SLACK_BOT_TOKEN"] },

  // Mail, calendar and notes
  { slug: "google", name: "Google", tagline: "Gmail, Calendar and Drive, from your own Google account", category: "Mail, calendar and notes", mechanism: "cli", connectorId: "google", envKeys: [] },
  { slug: "outlook", name: "Outlook", tagline: "Mail and calendar from Outlook.com and Microsoft 365", category: "Mail, calendar and notes", mechanism: "cli", connectorId: "outlook", envKeys: [] },
  { slug: "notion", name: "Notion", tagline: "Your Notion pages and databases, read so nothing gets missed", category: "Mail, calendar and notes", mechanism: "api-key", connectorId: "notion", envKeys: ["NOTION_API_KEY"] },

  // Code and websites
  { slug: "github", name: "GitHub", tagline: "Back up each company privately, and work with your code", category: "Code and websites", mechanism: "cli", connectorId: "github", envKeys: ["GITHUB_TOKEN"] },
  { slug: "vercel", name: "Vercel", tagline: "Your websites: deployments and domains", category: "Code and websites", mechanism: "mcp", mcpUrl: "https://mcp.vercel.com" },
  // Linear and Sentry were listed here as mechanism "mcp" with no mcpUrl, so the
  // setup modal invented https://mcp.linear.com/mcp and https://mcp.sentry.com/mcp,
  // wrote them into the company's .mcp.json and reported success. Removed rather
  // than guessed at: an endpoint nobody verified is a host somebody else can
  // register, and an MCP server serves tool definitions to the agent.
  //
  // To add either back: run the DCR pair documented in lib/mcp-presets.ts against
  // the real endpoint, then declare mcpUrl. catalog.test.ts fails on an MCP entry
  // without one, so this cannot regress silently.

  // Money
  { slug: "stripe", name: "Stripe", tagline: "Payments, subscriptions and checkout", category: "Money", mechanism: "api-key", connectorId: "payments", envKeys: ["STRIPE_SECRET_KEY"] },
  { slug: "freee", name: "freee", tagline: "Japanese accounting, invoices and payroll", category: "Money", mechanism: "mcp", mcpUrl: "https://mcp.freee.co.jp/mcp" },

  // Design and documents
  { slug: "figma", name: "Figma", tagline: "Your designs and prototypes", category: "Design and documents", mechanism: "mcp", mcpUrl: "https://mcp.figma.com/mcp" },
  { slug: "canva", name: "Canva", tagline: "Graphics, slides and social posts", category: "Design and documents", mechanism: "mcp", mcpUrl: "https://mcp.canva.com/mcp" },
  { slug: "lovable", name: "Lovable", tagline: "Build a web app by describing it", category: "Design and documents", mechanism: "mcp", mcpUrl: "https://mcp.lovable.dev" },
  { slug: "docusign", name: "Docusign", tagline: "Send contracts out for e-signature", category: "Design and documents", mechanism: "mcp", mcpUrl: "https://mcp.docusign.com/mcp" },
]

export type CatalogEntry = Integration & { connected: boolean; keySaved: boolean }

/**
 * The env var names the connect flow may write for an entry.
 * Explicit envKeys win; for MCP servers, returns [] since MCP connects via .mcp.json.
 * For API-key tools without declared keys, defaults to <SLUG>_API_KEY.
 */
export function connectKeysFor(entry: Integration): string[] {
  if (entry.mechanism === "mcp") return []
  if (entry.envKeys) return entry.envKeys
  return [`${entry.slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_API_KEY`]
}

/** The apps a chat reaches with a command: `COMMAND_APPS` in connect-status-impl.ts, which a page can't import (a test keeps them equal). */
const COMMAND_APP_SLUGS: ReadonlySet<string> = new Set(["google", "outlook", "github", "beeper"])

/** How the open company's assistant relates to a tool, said in words (never colour alone). */
export type AssistantUse = "may-use" | "not-yet" | "runs-on" | "pick-in-chat" | "every-chat" | "once-connected" | "not-in-chat"

export const ASSISTANT_USE_LABEL: Record<AssistantUse, string> = {
  "may-use": "Your assistant may use it",
  "not-yet": "Your assistant may not use it yet",
  "runs-on": "Your assistant runs on it",
  "pick-in-chat": "You can pick it in a chat",
  "every-chat": "Your chats can use it",
  "once-connected": "Your chats can use it once it's connected",
  "not-in-chat": "Not used in chat",
}

/**
 * A company tool (`mcp:`/`composio:` id) is used only when granted; the
 * company's own AI is what the assistant runs on; another agent that can chat is
 * one the person can pick there; an app reached by a command is every chat's
 * once it is connected (lib/connect/connected-apps.ts); nothing else reaches the chat.
 */
export function assistantUse(id: string, granted: readonly string[], executorSlug: string | null, chatSlugs: readonly string[] = [], connected = false): AssistantUse {
  if (id.startsWith("mcp:") || id.startsWith("composio:")) return granted.includes(id) ? "may-use" : "not-yet"
  if (id === executorSlug) return "runs-on"
  if (COMMAND_APP_SLUGS.has(id)) return connected ? "every-chat" : "once-connected"
  return chatSlugs.includes(id) ? "pick-in-chat" : "not-in-chat"
}

/**
 * Filter integrations by connection mechanism.
 */
export function integrationsByMechanism(
  mechanism: ConnectionMechanism,
  entries: Integration[] = INTEGRATIONS
): Integration[] {
  return entries.filter((i) => i.mechanism === mechanism)
}

/**
 * Merge live connector state onto the catalog.
 * - connected is true when a linked connector reports 'connected' OR an MCP server is configured in .mcp.json.
 * - keySaved means all connect-flow keys sit in .env.local.
 */
export function connectionCatalog(
  statuses: Array<{ id: string; state?: string; status?: string; detail?: string }>,
  savedEnv: Record<string, string> = {},
  mcpServers: Array<{ name: string; url?: string }> = []
): CatalogEntry[] {
  const byId = new Map(statuses.map((s) => [s.id, s]))
  const mcpNames = new Set(mcpServers.map((s) => s.name.toLowerCase()))

  return INTEGRATIONS.map((i) => {
    const keys = connectKeysFor(i)
    const st = i.connectorId ? byId.get(i.connectorId) : undefined
    let isConn = st ? (st.state ?? st.status) === "connected" : false

    if (i.mechanism === "mcp") {
      isConn = isConn || mcpNames.has(i.slug.toLowerCase())
    }

    const saved = keys.length > 0 && keys.every((k) => Boolean(savedEnv[k]))
    // Nothing tests a pasted key against its vendor — an API-key connector's
    // "connected" only means a non-empty string exists. A typo'd, revoked and
    // working key all looked identical under a green "Connected", so the most
    // an API-key tool can say is "Key saved".
    if (i.mechanism === "api-key") {
      return { ...i, connected: false, keySaved: saved || isConn }
    }

    return {
      ...i,
      connected: isConn,
      keySaved: saved,
    }
  })
}
