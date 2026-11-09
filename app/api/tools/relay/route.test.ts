import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "./route"
import { issueRelayToken } from "@/lib/tools/relay-tokens"

beforeEach(() => void vi.stubEnv("PORT", "4319"))

const post = (headers: Record<string, string>, body: BodyInit | null = "{}") =>
  new Request("http://127.0.0.1:4319/api/tools/relay", { method: "POST", headers: { host: "127.0.0.1:4319", ...headers }, body })

describe("POST /api/tools/relay", () => {
  it("checks the pass before reading the body", async () => {
    // A body that throws if anything tries to read it.
    const untouchable = new ReadableStream({ pull() { throw new Error("read the body") } })
    const req = new Request("http://127.0.0.1:4319/api/tools/relay", { method: "POST", headers: { host: "127.0.0.1:4319" }, body: untouchable, duplex: "half" } as RequestInit)
    expect((await POST(req)).status).toBe(401)
  })
  it("refuses a body over 1 MB, by Content-Length and by size", async () => {
    const { token, revoke } = issueRelayToken({ companyId: "a", botSlug: "b", toolkits: [], ttlMs: 60_000 })!
    const auth = { authorization: `Bearer ${token}` }
    expect((await POST(post({ ...auth, "content-length": String(2 * 1024 * 1024) }))).status).toBe(413)
    expect((await POST(post(auth, JSON.stringify({ x: "y".repeat(1024 * 1024 + 1) })))).status).toBe(413)
    expect((await POST(post(auth, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })))).status).toBe(202)
    revoke()
  })
  it("refuses a non-loopback Host", async () => {
    expect((await POST(post({ host: "evil.com" }))).status).toBe(403)
  })
})
