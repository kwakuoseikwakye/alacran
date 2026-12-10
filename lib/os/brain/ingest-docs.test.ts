import { describe, it, expect, vi } from "vitest"
import { ingestDocs } from "./ingest-docs"

const file = (name: string, text: string, type = "") => ({ name, type, size: text.length, text: async () => text }) as unknown as File
const ok = (body: Record<string, unknown> = {}) => vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => body }))

describe("ingestDocs", () => {
  it("skips and counts a file that isn't text", async () => {
    const post = ok({ embedded: true })
    expect(await ingestDocs([file("a.md", "hello"), file("photo.png", "x")], { companyId: "acme" }, post)).toEqual({ ok: true, saved: 1, skipped: 1, embedded: 1 })
    expect(post).toHaveBeenCalledTimes(1)
  })

  it("refuses when nothing is text", async () => {
    const post = ok()
    expect(await ingestDocs([file("photo.png", "x")], {}, post)).toEqual({ ok: false, message: expect.stringContaining("only text documents") })
    expect(post).not.toHaveBeenCalled()
  })

  it("fails a file over 1MB by its name", async () => {
    const big2 = file("big.txt", "x")
    Object.defineProperty(big2, "size", { value: 1_000_001 })
    expect(await ingestDocs([big2], {}, ok())).toEqual({ ok: false, message: "big.txt is over 1MB" })
  })

  it("posts each text file as { text, title without extension, companyId } to the brain route", async () => {
    const post = ok()
    await ingestDocs([file("Price list.csv", "a,b"), file("notes.md", "hi")], { companyId: "acme" }, post)
    expect(post.mock.calls.map(([url]) => url)).toEqual(["/api/brain/dump", "/api/brain/dump"])
    const bodies = post.mock.calls.map(([, init]) => JSON.parse(String(init.body)))
    expect(bodies).toEqual([
      { text: "a,b", title: "Price list", companyId: "acme" },
      { text: "hi", title: "notes", companyId: "acme" },
    ])
  })

  it("passes on the route's refusal", async () => {
    const post = vi.fn(async () => ({ ok: false, json: async () => ({ error: "too big" }) }))
    expect(await ingestDocs([file("a.md", "x")], {}, post)).toEqual({ ok: false, message: "too big" })
  })
})
