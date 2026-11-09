import { randomBytes } from "node:crypto"
import type { RelayIssuer } from "./run-config"

/**
 * One pass per chat run, for the Composio relay. 32 random bytes; lives only in this process's
 * memory, keyed on globalThis because Next bundles the chat route and the relay route separately.
 * The pass names the exact read tools it may call, fixed when it is issued.
 */
export type RelayGrant = { companyId: string; botSlug: string; toolkits: string[]; tools: Map<string, string>; expiresAt: number }

const g = globalThis as unknown as { __alacranRelayTokens?: Map<string, RelayGrant> }
const tokens: Map<string, RelayGrant> = (g.__alacranRelayTokens ??= new Map())

export const RELAY_SERVER = "alacran-apps"

export function relayUrl(port: string | undefined = process.env.PORT): string {
  return `http://127.0.0.1:${port && /^\d{1,5}$/.test(port) ? port : "3000"}/api/tools/relay`
}

export const issueRelayToken: RelayIssuer = ({ companyId, botSlug, toolkits, readTools = {}, ttlMs }, now = Date.now) => {
  const tools = new Map<string, string>()
  for (const toolkit of toolkits) for (const slug of readTools[toolkit] ?? []) tools.set(slug, toolkit)
  const token = randomBytes(32).toString("base64url")
  tokens.set(token, { companyId, botSlug, toolkits, tools, expiresAt: now() + ttlMs })
  return {
    url: relayUrl(),
    token,
    tools: [...tools.keys()].map((slug) => `mcp__${RELAY_SERVER}__${slug}`),
    revoke: () => revokeRelayToken(token),
  }
}

export function checkRelayToken(token: string | null | undefined, now: number = Date.now()): RelayGrant | null {
  if (!token) return null
  const grant = tokens.get(token)
  if (!grant) return null
  if (grant.expiresAt <= now) {
    tokens.delete(token)
    return null
  }
  return grant
}

export function revokeRelayToken(token: string): void {
  tokens.delete(token)
}
