import { describe, expect, it } from "vitest"
import { addServer, removeServer } from "./company-tool-list"

const a = { name: "canva", url: "https://mcp.canva.com/mcp" }
describe("company tool list", () => {
  it("keeps client module free of node imports", async () => {
    const { readFileSync } = await import("node:fs")
    expect(readFileSync(new URL("./company-tool-list.ts", import.meta.url), "utf8")).not.toMatch(/mcp-servers-config|node:/)
    expect(readFileSync(new URL("../mcp-validation.ts", import.meta.url), "utf8")).not.toMatch(/node:/)
  })
  it("save payload is existing plus new, in order", () => {
    const r = addServer([a], { name: " figma ", url: " https://mcp.figma.com/mcp " })
    expect(r.ok && r.servers.map((s) => s.name)).toEqual(["canva", "figma"])
  })
  it("adds after existing", () => {
    expect(addServer([a], { name: "figma", url: "https://mcp.figma.com/mcp" })).toEqual({
      ok: true,
      servers: [a, { name: "figma", url: "https://mcp.figma.com/mcp" }],
    })
  })
  it("refuses non-https, bad name, duplicate", () => {
    expect(addServer([], { name: "x", url: "http://a.com" })).toMatchObject({ ok: false, message: expect.stringContaining("https") })
    expect(addServer([], { name: "bad name!", url: "https://a.com" })).toMatchObject({ ok: false, message: expect.stringContaining("name") })
    expect(addServer([a], { name: "CANVA", url: "https://a.com" })).toMatchObject({ ok: false, message: expect.stringContaining("already") })
  })
  it("remove keeps others; empty stays empty", () => {
    expect(removeServer([a, { name: "b", url: "https://b.com" }], "canva")).toEqual([{ name: "b", url: "https://b.com" }])
    expect(removeServer([], "x")).toEqual([])
  })
})
