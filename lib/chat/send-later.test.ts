import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, readRecentTurns } from "./conversation"
import { cancelChatSend, listQueuedSends, queueChatSend, runDueChatSends, type SendLaterDeps } from "./send-later"
import type { ChatStart } from "./answer"
import type { AssistantTurn, UserTurn } from "./thread"

const TURN = "11111111-2222-4333-8444-555555555555"
const RESET = "2026-11-05T15:00:00.000Z"

let dataDir: string
let clock: Date
let started: Array<{ companyId: string; turnId: unknown; text: unknown; queueAtStart: number }>
let next: ChatStart | null
let ids: number

const user: UserTurn = { v: 1, id: TURN, role: "user", text: "Plan my week", at: "2026-11-05T10:00:00.000Z" }
const failed = (over: Partial<AssistantTurn> = {}): AssistantTurn => ({
  v: 1, id: "a-1", role: "assistant", replyTo: TURN, status: "failed", text: "", sources: [], cards: [], executorId: "claude-code", at: "2026-11-05T10:00:05.000Z",
  failure: { kind: "out-of-usage", message: "You've used this session's Claude Code allowance.", resetAt: RESET, resetLabel: "3:00 pm" },
  ...over,
})

function deps(): SendLaterDeps {
  return {
    dataDir,
    now: () => clock,
    sleep: () => new Promise((r) => setImmediate(r)),
    newId: () => `id-${++ids}`,
    // The chat engine stands in here; route-impl.test.ts covers the engine itself.
    start: async (input) => {
      started.push({ ...input, queueAtStart: (await listQueuedSends("acme", { dataDir })).length })
      return next ?? { ok: true, turn: user, done: Promise.resolve(failed({ id: "a-2", status: "finished", failure: undefined, at: clock.toISOString() })) }
    },
  }
}

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-send-later-"))
  clock = new Date("2026-11-05T10:01:00.000Z")
  started = []
  next = null
  ids = 0
  await appendTurn("acme", user, { dataDir })
  await appendTurn("acme", failed(), { dataDir })
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe("queueChatSend (AC35)", () => {
  it("queues at the reset time stored with the failure, owner-only, and the entry survives a re-read", async () => {
    expect(await queueChatSend("acme", TURN, deps())).toMatchObject({ ok: true, sendAt: RESET, label: "3:00 pm" })
    expect((await stat(path.join(dataDir, "send-later.json"))).mode & 0o777).toBe(0o600)
    expect(await listQueuedSends("acme", { dataDir })).toEqual([{ companyId: "acme", turnId: TURN, sendAt: RESET, label: "3:00 pm", queuedAt: clock.toISOString() }])
    expect(await queueChatSend("acme", TURN, deps())).toMatchObject({ ok: true })
    expect(await listQueuedSends("acme", { dataDir })).toHaveLength(1)
  })

  it("refuses when the failure named no time", async () => {
    await appendTurn("acme", failed({ id: "a-9", failure: { kind: "out-of-usage", message: "x" } }), { dataDir })
    expect(await queueChatSend("acme", TURN, deps())).toEqual({ ok: false, message: "There's no reset time to wait for, so use Try again instead." })
    expect(await listQueuedSends("acme", { dataDir })).toEqual([])
  })

  it("can be cancelled, and a second cancel says it has already gone", async () => {
    await queueChatSend("acme", TURN, deps())
    expect(await cancelChatSend("acme", TURN, deps())).toMatchObject({ ok: true })
    expect(await listQueuedSends("acme", { dataDir })).toEqual([])
    expect(await cancelChatSend("acme", TURN, deps())).toEqual({ ok: false, message: "It's already been sent." })
  })
})

describe("runDueChatSends (AC35)", () => {
  it("does nothing before the time, sends once after it, and a second tick sends nothing", async () => {
    await queueChatSend("acme", TURN, deps())
    clock = new Date("2026-11-05T14:59:00.000Z")
    await runDueChatSends(deps())
    expect(started).toEqual([])
    clock = new Date("2026-11-05T15:02:00.000Z")
    await runDueChatSends(deps())
    await runDueChatSends(deps())
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ companyId: "acme", turnId: TURN, text: "Plan my week" })
  })

  it("takes the entry out of the queue before the AI starts", async () => {
    await queueChatSend("acme", TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    await runDueChatSends(deps())
    expect(started[0].queueAtStart).toBe(0)
  })

  it("a send that fails is not retried by itself", async () => {
    await queueChatSend("acme", TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    next = { ok: true, turn: user, done: Promise.resolve(failed({ id: "a-3", at: clock.toISOString() })) }
    await runDueChatSends(deps())
    await runDueChatSends(deps())
    expect(started).toHaveLength(1)
  })

  it("a busy refusal lands in the conversation as a failed answer", async () => {
    await queueChatSend("acme", TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    next = { ok: false, status: 409, message: "I'm still answering your last message, so wait for that to finish first." }
    await runDueChatSends(deps())
    const last = (await readRecentTurns("acme", {}, { dataDir })).at(-1) as AssistantTurn
    expect(last).toMatchObject({ role: "assistant", replyTo: TURN, status: "failed" })
    expect(last.failure?.message).toContain("I couldn't send this at 3:00 pm.")
    expect(last.failure?.message).toContain("Your message is still here.")
  })

  it("skips a message that was answered again after it was queued", async () => {
    await queueChatSend("acme", TURN, deps())
    await appendTurn("acme", failed({ id: "a-4", status: "finished", failure: undefined, at: "2026-11-05T12:00:00.000Z" }), { dataDir })
    clock = new Date("2026-11-05T16:00:00.000Z")
    await runDueChatSends(deps())
    expect(started).toEqual([])
    expect(await listQueuedSends("acme", { dataDir })).toEqual([])
  })
})
