import { describe, it, expect, vi } from "vitest"

const chatStates = vi.hoisted(() => vi.fn(async () => ({ acme: { c1: "working" } })))
vi.mock("@/lib/chat/chat-status", () => ({ chatStates }))

import { GET } from "./route"

const get = (host: string) => GET(new Request("http://127.0.0.1:4319/api/chat-status", { headers: { host } }))

describe("GET /api/chat-status", () => {
  it("answers the app's own page", async () => {
    const res = await get("127.0.0.1:4319")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ chats: { acme: { c1: "working" } } })
  })
  it("refuses any other host before reading anything", async () => {
    chatStates.mockClear()
    expect((await get("evil.example")).status).toBe(403)
    expect(chatStates).not.toHaveBeenCalled()
  })
})
