import { describe, expect, it, vi } from "vitest"
import { run, HELP } from "../../templates/tools/chat-cli.mjs"

const CHAT = "11111111-1111-4111-8111-111111111111"
type Body = Record<string, unknown>

/** A stand-in app: each call takes the next answer, the last one repeats. */
function app(...answers: { status?: number; body: Body }[]) {
  const sent: Body[] = []
  const fetch = vi.fn(async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body))
    const a = answers[Math.min(sent.length, answers.length) - 1]
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 })
  })
  const ctx = { fetch, readKeyFile: async () => JSON.stringify({ v: 1, url: "http://127.0.0.1:4319/api/script", key: "K".repeat(43) }), readStdin: async () => "from a pipe\n", sleep: async () => {}, say: vi.fn(), now: () => 0 }
  return { sent, fetch, ctx }
}

describe("alacran-chat", () => {
  it("explains itself with no arguments, help or --help, without calling the app", async () => {
    const a = app({ body: {} })
    for (const argv of [[], ["help"], ["--help"], ["new", "--help"]]) expect(await run(argv, a.ctx)).toEqual({ out: HELP, code: 0 })
    expect(a.fetch).not.toHaveBeenCalled()
  })

  it("sends the key only as a bearer pass, to the address in the key file, and follows no redirect", async () => {
    const a = app({ body: { ok: true, companies: [{ id: "bakery", name: "Bakery" }] } })
    expect(await run(["companies"], a.ctx)).toEqual({ out: "bakery\tBakery", code: 0 })
    const [url, init] = a.fetch.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: string; redirect: string }]
    expect(url).toBe("http://127.0.0.1:4319/api/script")
    expect(init.headers.Authorization).toBe(`Bearer ${"K".repeat(43)}`)
    expect(init.redirect).toBe("error")
    expect(init.body).not.toContain("KKK")
  })

  it("never sends the key anywhere but this computer", async () => {
    const a = app({ body: {} })
    for (const url of ["http://evil.example/api/script", "http://127.0.0.1.evil.example/api/script", "https://127.0.0.1/x", "nope"]) {
      const res = await run(["companies"], { ...a.ctx, readKeyFile: async () => JSON.stringify({ url, key: "K" }) })
      expect(res.code, url).toBe(1)
    }
    expect(a.fetch).not.toHaveBeenCalled()
  })

  it("opens a chat and prints its id, so a script can keep it", async () => {
    const a = app({ body: { ok: true, chat: CHAT, turn: "t", state: "working" } })
    expect(await run(["new", "bakery", "Plan the week", "--name", "Week 52", "--copy"], a.ctx)).toEqual({ out: CHAT, code: 0 })
    expect(a.sent).toEqual([{ action: "new", company: "bakery", text: "Plan the week", name: "Week 52", copy: true }])
  })

  it("reads the message from a pipe with -", async () => {
    const a = app({ body: { ok: true, chat: CHAT, turn: "t", state: "working" } })
    await run(["send", "bakery", CHAT, "-"], a.ctx)
    expect(a.sent).toEqual([{ action: "send", company: "bakery", chat: CHAT, text: "from a pipe" }])
  })

  it("--wait asks until the answer is there, says once that it needs an OK, and prints the answer", async () => {
    const a = app(
      { body: { ok: true, chat: CHAT, turn: "t1", state: "working" } },
      { body: { ok: true, state: "working" } },
      { body: { ok: true, state: "waiting" } },
      { body: { ok: true, state: "waiting" } },
      { body: { ok: true, state: "finished", answer: "Bake bread" } }
    )
    expect(await run(["new", "bakery", "Plan", "--wait"], a.ctx)).toEqual({ out: "Bake bread", code: 0 })
    expect(a.sent[1]).toEqual({ action: "read", company: "bakery", chat: CHAT, turn: "t1" })
    expect(a.ctx.say.mock.calls.flat().filter((l: string) => l.includes("OK"))).toHaveLength(1)
    expect(a.ctx.say.mock.calls.flat().join("\n")).toContain(CHAT)
  })

  it("--wait ends with 1 when the answer failed, was stopped, or never came", async () => {
    for (const state of ["failed", "stopped", "unanswered"]) {
      const a = app({ body: { ok: true, chat: CHAT, turn: "t1", state: "working" } }, { body: { ok: true, state, message: "No usage left." } })
      const res = await run(["new", "bakery", "Plan", "--wait"], a.ctx)
      expect(res.code, state).toBe(1)
      expect(res.err, state).toContain("No usage left.")
    }
  })

  it("--wait gives up after --timeout minutes and leaves the chat working", async () => {
    const a = app({ body: { ok: true, chat: CHAT, turn: "t1", state: "working" } }, { body: { ok: true, state: "working" } })
    let t = 0
    const res = await run(["new", "bakery", "Plan", "--wait", "--timeout", "2"], { ...a.ctx, now: () => (t += 30_000) })
    expect(res.code).toBe(1)
    expect(res.err).toContain("2 minutes")
    expect(res.err).toContain(CHAT)
  })

  it("--json gives the app's own answer", async () => {
    const body = { ok: true, chat: CHAT, turn: "t", state: "working" }
    const a = app({ body })
    expect(JSON.parse((await run(["new", "bakery", "Plan", "--json"], a.ctx)).out!)).toEqual(body)
  })

  it("prints a chat list and a chat's messages plainly", async () => {
    const list = app({ body: { ok: true, chats: [{ chat: CHAT, title: "Plan\tthe week", updatedAt: "2026-12-25T10:00:00.000Z", working: true }] } })
    expect((await run(["chats", "bakery"], list.ctx)).out).toBe(`${CHAT}\tworking\tPlan the week`)
    const read = app({ body: { ok: true, messages: [{ from: "you", text: "Plan" }, { from: "assistant", text: "Bake" }] } })
    expect((await run(["read", "bakery", CHAT], read.ctx)).out).toBe("you: Plan\n\nassistant: Bake")
  })

  it("prints no terminal control codes an answer carries", async () => {
    const a = app({ body: { ok: true, chat: CHAT, turn: "t", state: "finished", answer: "line\u001b[2J one\n\tline two\u009b" } })
    expect((await run(["new", "bakery", "Plan", "--wait"], a.ctx)).out).toBe("line[2J one\n\tline two")
  })

  it("an app refusal is one sentence and code 1", async () => {
    const a = app({ status: 429, body: { ok: false, message: "Twelve chats are already working." } })
    expect(await run(["new", "bakery", "Plan"], a.ctx)).toEqual({ err: "Twelve chats are already working.", code: 1 })
  })

  it("says what to do when it is off, when the app is closed, and when the key is old", async () => {
    const a = app({ body: {} })
    const off = await run(["companies"], { ...a.ctx, readKeyFile: async () => Promise.reject(new Error("ENOENT")) })
    expect(off).toEqual({ err: expect.stringContaining("Preferences"), code: 1 })
    const closed = await run(["companies"], { ...a.ctx, fetch: async () => Promise.reject(new TypeError("fetch failed")) })
    expect(closed).toEqual({ err: expect.stringContaining("isn't open"), code: 1 })
    expect((await run(["companies"], app({ status: 401, body: { error: "Unauthorized" } }).ctx)).code).toBe(1)
  })

  it("a wrong command is code 2 and sends nothing", async () => {
    const a = app({ body: {} })
    for (const argv of [["frobnicate"], ["new"], ["new", "bakery"], ["send", "bakery", CHAT], ["read", "bakery"], ["chats"], ["new", "bakery", "hi", "--nmae", "x"], ["new", "bakery", "hi", "extra"], ["new", "bakery", "hi", "--name"], ["new", "bakery", "hi", "--timeout", "soon"]])
      expect((await run(argv, a.ctx)).code, argv.join(" ")).toBe(2)
    expect(a.fetch).not.toHaveBeenCalled()
  })
})
