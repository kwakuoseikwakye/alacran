import { randomBytes } from "node:crypto"
import type { RelayIssuer } from "./run-config"

/**
 * One pass per chat run, for the Composio relay. 32 random bytes; lives only in this process's
 * memory, keyed on globalThis because Next bundles the chat route and the relay route separately.
 * The pass names the exact tools it may call, fixed when it is issued: the read ones, and with the person in the
 * chat (`act`) the app's others too.
 */
export type RelayGrant = { companyId: string; toolkits: string[]; tools: Map<string, string>; act: boolean; expiresAt: number }

const g = globalThis as unknown as { __alacranRelayTokens?: Map<string, RelayGrant> }
const tokens: Map<string, RelayGrant> = (g.__alacranRelayTokens ??= new Map())

export const RELAY_SERVER = "alacran-apps"

/**
 * Null when PORT isn't a real port: guessing 3000 could hand the run's pass to whatever else listens there.
 * No URL means no pass, and the chat runs without Composio reads.
 */
export function relayUrl(port: string | undefined = process.env.PORT): string | null {
  const n = port && /^\d{1,5}$/.test(port) ? Number(port) : 0
  return n >= 1 && n <= 65535 ? `http://127.0.0.1:${n}/api/tools/relay` : null
}

export const issueRelayToken: RelayIssuer = ({ companyId, toolkits, readTools = {}, actTools, ttlMs }, now = Date.now, port = process.env.PORT) => {
  const url = relayUrl(port)
  if (!url) return null
  const tools = new Map<string, string>()
  // ponytail: keyed by slug, so two toolkits sharing a slug keep the last one (it runs against that toolkit or is refused); Composio slugs carry their toolkit prefix in practice. Key on toolkit/slug if that ever stops holding.
  for (const toolkit of toolkits) for (const slug of readTools[toolkit] ?? []) tools.set(slug, toolkit)
  const reads = [...tools.keys()]
  for (const toolkit of toolkits) for (const slug of actTools?.[toolkit] ?? []) if (!tools.has(slug)) tools.set(slug, toolkit)
  const token = randomBytes(32).toString("base64url")
  tokens.set(token, { companyId, toolkits, tools, act: actTools !== undefined, expiresAt: now() + ttlMs })
  return {
    url,
    token,
    tools: reads.map((slug) => `mcp__${RELAY_SERVER}__${slug}`),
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
