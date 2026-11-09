// Pure (no node: imports) so "use client" modules can validate too.
export type McpServer = { name: string; url: string }

/**
 * A server name is a JSON key, the thing the user types after `/mcp`, and
 * would become an argv value if a login button is ever added. Keep it boring
 * at the one chokepoint rather than escaping it at each use site — same
 * reasoning as isSafeAccountEmail in google-accounts-config.ts.
 */
export function isSafeServerName(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value)
}

/**
 * This value decides where a company's data goes, so https only. There is
 * deliberately no localhost exception: a local server is the stdio case,
 * which this slice doesn't ship (`claude mcp add` covers it for power users).
 */
export function isSafeServerUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

