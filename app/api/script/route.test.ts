import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ check: vi.fn(async (h: string | null) => h === "Bearer good"), run: vi.fn(async (_b: unknown) => ({ status: 200, body: { ok: true } })) }))
vi.mock("@/lib/scripting/access", () => ({ checkScriptKey: m.check }))
vi.mock("@/lib/scripting/script-impl", () => ({ runScriptCall: m.run, SCRIPT_BODY_MAX: 64 }))
const { POST, dynamic } = await import("./route")

const post = (over: { host?: string; auth?: string; body?: string; headers?: Record<string, string> } = {}) =>
  POST(new Request("http://127.0.0.1:4319/api/script", { method: "POST", headers: { host: over.host ?? "127.0.0.1:4319", ...(over.auth === "" ? {} : { authorization: over.auth ?? "Bearer good" }), ...over.headers }, body: over.body ?? '{"action":"companies"}' }))

beforeEach(() => vi.clearAllMocks())

describe("POST /api/script", () => {
  it("runs a call with the right key, and nothing keeps the answer", async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(m.run).toHaveBeenCalledWith({ action: "companies" })
    expect(dynamic).toBe("force-dynamic")
  })

  it("refuses another host before looking at the key", async () => {
    expect((await post({ host: "evil.example" })).status).toBe(403)
    expect(m.check).not.toHaveBeenCalled()
  })

  it("refuses a missing or wrong key before reading the body", async () => {
    for (const auth of ["", "Bearer bad"]) {
      const request = new Request("http://127.0.0.1:4319/api/script", { method: "POST", headers: { host: "127.0.0.1:4319", ...(auth ? { authorization: auth } : {}) }, body: "{}" })
      expect((await POST(request)).status).toBe(401)
      expect(request.bodyUsed).toBe(false)
    }
    expect(m.run).not.toHaveBeenCalled()
  })

  it("refuses a web page, even one that somehow had the key", async () => {
    expect((await post({ headers: { origin: "http://127.0.0.1:4319" } })).status).toBe(403)
    expect((await post({ headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403)
    expect(m.run).not.toHaveBeenCalled()
  })

  it("refuses a body that is too big or isn't JSON", async () => {
    expect((await post({ body: "x".repeat(65) })).status).toBe(413)
    expect((await post({ body: "nope" })).status).toBe(400)
    expect(m.run).not.toHaveBeenCalled()
  })
})
