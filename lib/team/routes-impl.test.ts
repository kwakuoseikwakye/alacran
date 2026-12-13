import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("./runner", () => ({
  createRun: vi.fn(), startRun: vi.fn(), cancelRun: vi.fn(), stopRun: vi.fn(), addRounds: vi.fn(),
  settleRunGate: vi.fn(), approveRun: vi.fn(), undoRun: vi.fn(), readRun: vi.fn(), runDiff: vi.fn(),
}))
import * as runner from "./runner"
import { handleAction, handleCreate, handleRead } from "./routes-impl"

const R = runner as unknown as Record<string, ReturnType<typeof vi.fn>>
const CO = "acme"
const ID = "11111111-2222-3333-4444-555555555555"
const post = (body: unknown, over: Record<string, string> = {}) =>
  new Request("http://127.0.0.1:3000/x", {
    method: "POST",
    headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "content-type": "application/json", ...over },
    body: typeof body === "string" ? body : JSON.stringify(body),
  })
const get = (q = "") => new Request(`http://127.0.0.1:3000/x${q}`, { headers: { host: "127.0.0.1:3000" } })

beforeEach(() => vi.resetAllMocks())

describe("rejected before the runner", () => {
  it("non-local origin -> 403", async () => {
    const res = await handleAction(post({ action: "stop" }, { origin: "http://evil.example" }), CO, ID)
    expect(res.status).toBe(403)
    expect(R.stopRun).not.toHaveBeenCalled()
  })
  it("no json content type -> 415", async () => {
    expect((await handleCreate(post({}, { "content-type": "text/plain" }), CO)).status).toBe(415)
  })
  it("unknown action -> 400", async () => {
    expect((await handleAction(post({ action: "nuke" }), CO, ID)).status).toBe(400)
  })
  it("malformed bodies -> 400", async () => {
    expect((await handleAction(post("{nope"), CO, ID)).status).toBe(400)
    expect((await handleAction(post({ action: "start", items: [1] }), CO, ID)).status).toBe(400)
    expect((await handleAction(post({ action: "gate", approve: "yes" }), CO, ID)).status).toBe(400)
    expect((await handleCreate(post({ chatId: "x", request: "hi" }), CO)).status).toBe(400)
    expect((await handleCreate(post({ chatId: ID, request: 5 }), CO)).status).toBe(400)
    expect((await handleRead(get(), "bad/id", ID)).status).toBe(400)
    expect((await handleAction(post({ action: "stop" }), CO, "nope")).status).toBe(400)
    expect(Object.values(R).every((f) => !f.mock.calls.length)).toBe(true)
  })
})

describe("answers", () => {
  it("create passes through", async () => {
    R.createRun.mockResolvedValue({ ok: true, run: { id: ID }, turn: { id: "t" } })
    const res = await handleCreate(post({ chatId: ID, request: "build it" }), CO)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, run: { id: ID } })
    expect(R.createRun.mock.calls[0][0]).toEqual({ companyId: CO, chatId: ID, request: "build it" })
  })
  it("runner refusal maps to its status", async () => {
    R.stopRun.mockResolvedValue({ ok: false, status: 409, message: "Not running." })
    const res = await handleAction(post({ action: "stop" }), CO, ID)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ ok: false, message: "Not running." })
  })
  it("dispatches start, gate and undo", async () => {
    R.startRun.mockResolvedValue({ ok: true })
    R.settleRunGate.mockResolvedValue({ ok: true })
    R.undoRun.mockResolvedValue({ ok: true, leftAlone: ["a.md"] })
    await handleAction(post({ action: "start", items: ["a"] }), CO, ID)
    expect(R.startRun.mock.calls[0].slice(0, 3)).toEqual([CO, ID, ["a"]])
    await handleAction(post({ action: "gate", approve: false }), CO, ID)
    expect(R.settleRunGate.mock.calls[0].slice(0, 3)).toEqual([CO, ID, false])
    expect(await (await handleAction(post({ action: "undo" }), CO, ID)).json()).toEqual({ ok: true, leftAlone: ["a.md"] })
  })
  it("GET returns the run, ?diff=1 the rows, missing -> 404", async () => {
    R.readRun.mockResolvedValueOnce({ id: ID, live: null })
    expect(await (await handleRead(get(), CO, ID)).json()).toMatchObject({ ok: true, run: { id: ID } })
    R.runDiff.mockResolvedValueOnce([{ path: "a", before: null, after: "x" }])
    expect(await (await handleRead(get("?diff=1"), CO, ID)).json()).toEqual({ ok: true, diff: [{ path: "a", before: null, after: "x" }] })
    R.readRun.mockResolvedValueOnce(null)
    expect((await handleRead(get(), CO, ID)).status).toBe(404)
    R.runDiff.mockResolvedValueOnce(null)
    expect((await handleRead(get("?diff=1"), CO, ID)).status).toBe(404)
  })
})

describe("never throws", () => {
  it("runner throw -> 500 sentence", async () => {
    R.stopRun.mockRejectedValue(new Error("boom"))
    const res = await handleAction(post({ action: "stop" }), CO, ID)
    expect(res.status).toBe(500)
    expect((await res.json()).message).toBe("That didn't go through, so nothing changed. Try again.")
  })
})
