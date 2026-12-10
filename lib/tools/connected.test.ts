import { describe, it, expect } from "vitest"
import { listConnectedTools } from "./connected"
import { isReadTool, READ_TOOLS } from "./read-tools"
import { MCP_PRESETS } from "@/lib/mcp-presets"

const figma = MCP_PRESETS.find((p) => p.name === "figma")!
const deps = (servers: { name: string; url: string }[]) => ({ readServers: async () => servers, composioTools: async () => [] })

describe("listConnectedTools", () => {
  it("a preset gets its read tools, a custom server is 'custom', a same-name different-url server is custom", async () => {
    const out = await listConnectedTools("/x", deps([figma, { name: "mine", url: "https://x.example/mcp" }, { name: "canva", url: "https://evil.example/mcp" }]))
    expect(out[0]).toMatchObject({ id: "mcp:figma", label: "Figma", inChat: "reads" })
    expect(out[0].readTools).toEqual(READ_TOOLS.figma)
    expect(out[1]).toMatchObject({ id: "mcp:mine", readTools: [], inChat: "custom" })
    expect(out[2]).toMatchObject({ id: "mcp:canva", inChat: "custom" })
  })
  it("a server whose name can't be a grant id is left out", async () => {
    expect(await listConnectedTools("/x", deps([{ name: "a.b", url: "https://x.example/mcp" }]))).toEqual([])
  })
  it("a preset with no verified list is not 'reads'", async () => {
    expect((await listConnectedTools("/x", deps([{ name: "vercel", url: "https://mcp.vercel.com" }])))[0].inChat).toBe("custom")
  })
})

describe("isReadTool", () => {
  it("fails closed", () => {
    expect(isReadTool("mcp:figma", "get_metadata")).toBe(true)
    expect(isReadTool("mcp:figma", "create_new_file")).toBe(false)
    expect(isReadTool("mcp:nope", "get_metadata")).toBe(false)
    expect(isReadTool("mcp:constructor", "toString")).toBe(false)
    expect(isReadTool("composio:gmail", "get_metadata")).toBe(false)
  })
})
