import { describe, it, expect, vi } from "vitest"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { ConnectedTool } from "./connected"
import { planChatTools, writeRunMcpConfig } from "./run-config"
import { checkRelayToken, issueRelayToken } from "./relay-tokens"

const gmail: ConnectedTool = { id: "composio:gmail", kind: "composio", name: "gmail", label: "Gmail", readTools: [], inChat: "reads" }
const figma: ConnectedTool = { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", url: "https://mcp.figma.com/mcp", readTools: ["whoami", "make_everything"], inChat: "reads" }
const input = (granted: string[]) => ({ companyId: "acme", botSlug: "b", granted, connected: [gmail, figma], ttlMs: 60_000 })

describe("planChatTools", () => {
  it("names only allowlisted read tools, and ignores a grant that is not connected", () => {
    const plan = planChatTools(input(["mcp:figma", "mcp:gone"]))
    expect(plan.mcpTools).toEqual(["mcp__figma__whoami"])
    expect(plan.grants.map((g) => g.id)).toEqual(["mcp:figma"])
  })
  it("Composio adds the relay only with an issuer that returns a token, and its pass is revocable", async () => {
    expect(planChatTools(input(["composio:gmail"])).relay).toBeNull()
    expect(planChatTools(input(["composio:gmail"]), () => null).relay).toBeNull()
    const revoke = vi.fn()
    const plan = planChatTools(input(["composio:gmail"]), () => ({ url: "http://127.0.0.1:1/api/tools/relay", token: "t", tools: ["mcp__alacran-apps__GMAIL_FETCH"], revoke }))
    const dir = await mkdtemp(path.join(os.tmpdir(), "rc-"))
    const { path: file, cleanup } = await writeRunMcpConfig(plan, dir)
    expect(JSON.parse(await readFile(file, "utf-8")).mcpServers["alacran-apps"].headers.Authorization).toBe("Bearer t")
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    await cleanup()
    await cleanup()
    await expect(stat(file)).rejects.toThrow()
    plan.revoke()
    plan.revoke()
    expect(revoke).toHaveBeenCalledTimes(1)
    const empty = vi.fn()
    expect(planChatTools(input(["composio:gmail"]), () => ({ url: "u", token: "t", tools: [], revoke: empty })).relay).toBeNull()
    expect(empty).toHaveBeenCalledTimes(1)
    await rm(dir, { recursive: true, force: true })
  })
  it("the real issuer gets each toolkit's read tools and its pass names exactly those", () => {
    const plan = planChatTools({ ...input(["composio:gmail"]), connected: [{ ...gmail, readTools: ["GMAIL_FETCH"] }] }, (i, now) => issueRelayToken(i, now, "4319"))
    expect(plan.mcpTools).toEqual(["mcp__alacran-apps__GMAIL_FETCH"])
    expect(plan.relay?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/tools\/relay$/)
    expect([...checkRelayToken(plan.relay!.token)!.tools]).toEqual([["GMAIL_FETCH", "gmail"]])
    plan.revoke()
    expect(checkRelayToken(plan.relay!.token)).toBeNull()
  })
})
