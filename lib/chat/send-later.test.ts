import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, readRecentTurns, type ChatRef } from "./conversation"
import { cancelChatSend, listQueuedSends, queueChatSend, runDueChatSends, type SendLaterDeps } from "./send-later"
import type { ChatStart } from "@/lib/chat-engine/sessions"
import type { AssistantTurn, UserTurn } from "./thread"

const TURN = "11111111-2222-4333-8444-555555555555"
const RESET = "2026-11-05T15:00:00.000Z"
const CHAT: ChatRef = { companyId: "acme", chatId: "aaaaaaaa-2222-4333-8444-555555555555" }
const OTHER: ChatRef = { ...CHAT, chatId: "bbbbbbbb-2222-4333-8444-555555555555" }

let dataDir: string
let clock: Date
let started: Array<{ companyId: string; chatId: unknown; turnId: unknown; text: unknown; queueAtStart: number }>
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
      started.push({ ...input, queueAtStart: (await listQueuedSends(CHAT, { dataDir })).length })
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
  await appendTurn(CHAT, user, { dataDir })
  await appendTurn(CHAT, failed(), { dataDir })
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe("queueChatSend (AC35)", () => {
  it("queues at the reset time stored with the failure, owner-only, and the entry survives a re-read", async () => {
    expect(await queueChatSend(CHAT, TURN, deps())).toMatchObject({ ok: true, sendAt: RESET, label: "3:00 pm" })
    expect((await stat(path.join(dataDir, "send-later.json"))).mode & 0o777).toBe(0o600)
    expect(await listQueuedSends(CHAT, { dataDir })).toEqual([{ ...CHAT, turnId: TURN, sendAt: RESET, label: "3:00 pm", queuedAt: clock.toISOString() }])
    expect(await queueChatSend(CHAT, TURN, deps())).toMatchObject({ ok: true })
    expect(await listQueuedSends(CHAT, { dataDir })).toHaveLength(1)
  })

  // Risk note 9: the queue's filter must not require the bot slug it no longer writes, or every new entry is dropped.
  it("a new entry carries no bot slug and is still kept; an entry saved with one (from before) is kept and sent too", async () => {
    await queueChatSend(CHAT, TURN, deps())
    const raw = JSON.parse(await readFile(path.join(dataDir, "send-later.json"), "utf-8"))
    expect(raw.entries[0]).not.toHaveProperty("botSlug")
    await writeFile(path.join(dataDir, "send-later.json"), JSON.stringify({ v: 1, entries: [{ ...raw.entries[0], botSlug: "assistant" }] }))
    expect(await listQueuedSends(CHAT, { dataDir })).toHaveLength(1)
    clock = new Date("2026-11-05T16:00:00.000Z")
    await runDueChatSends(deps())
    expect(started).toEqual([expect.objectContaining({ ...CHAT, text: "Plan my week" })])
  })

  it("refuses when the failure named no time", async () => {
    await appendTurn(CHAT, failed({ id: "a-9", failure: { kind: "out-of-usage", message: "x" } }), { dataDir })
    expect(await queueChatSend(CHAT, TURN, deps())).toEqual({ ok: false, message: "There's no reset time to wait for, so use Try again instead." })
    expect(await listQueuedSends(CHAT, { dataDir })).toEqual([])
  })

  it("can be cancelled, and a second cancel says it has already gone", async () => {
    await queueChatSend(CHAT, TURN, deps())
    expect(await cancelChatSend(CHAT, TURN, deps())).toMatchObject({ ok: true })
    expect(await listQueuedSends(CHAT, { dataDir })).toEqual([])
    expect(await cancelChatSend(CHAT, TURN, deps())).toEqual({ ok: false, message: "It's already been sent." })
  })
})

describe("runDueChatSends (AC35)", () => {
  it("does nothing before the time, sends once after it, and a second tick sends nothing", async () => {
    await queueChatSend(CHAT, TURN, deps())
    clock = new Date("2026-11-05T14:59:00.000Z")
    await runDueChatSends(deps())
    expect(started).toEqual([])
    clock = new Date("2026-11-05T15:02:00.000Z")
    await runDueChatSends(deps())
    await runDueChatSends(deps())
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ ...CHAT, turnId: TURN, text: "Plan my week" })
  })

  it("takes the entry out of the queue before the AI starts", async () => {
    await queueChatSend(CHAT, TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    await runDueChatSends(deps())
    expect(started[0].queueAtStart).toBe(0)
  })

  it("a send that fails is not retried by itself", async () => {
    await queueChatSend(CHAT, TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    next = { ok: true, turn: user, done: Promise.resolve(failed({ id: "a-3", at: clock.toISOString() })) }
    await runDueChatSends(deps())
    await runDueChatSends(deps())
    expect(started).toHaveLength(1)
  })

  it("a busy refusal lands in the conversation as a failed answer", async () => {
    await queueChatSend(CHAT, TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    next = { ok: false, status: 409, message: "I'm still answering your last message, so wait for that to finish first." }
    await runDueChatSends(deps())
    const last = (await readRecentTurns(CHAT, {}, { dataDir })).at(-1) as AssistantTurn
    expect(last).toMatchObject({ role: "assistant", replyTo: TURN, status: "failed" })
    expect(last.failure?.message).toContain("I couldn't send this at 3:00 pm.")
    expect(last.failure?.message).toContain("Your message is still here.")
  })

  it("skips a message that was answered again after it was queued", async () => {
    await queueChatSend(CHAT, TURN, deps())
    await appendTurn(CHAT, failed({ id: "a-4", status: "finished", failure: undefined, at: "2026-11-05T12:00:00.000Z" }), { dataDir })
    clock = new Date("2026-11-05T16:00:00.000Z")
    await runDueChatSends(deps())
    expect(started).toEqual([])
    expect(await listQueuedSends(CHAT, { dataDir })).toEqual([])
  })
})

describe("send-later is per chat", () => {
  it("lists and cancels only in its own chat, and fires into the chat it was queued from", async () => {
    await appendTurn(OTHER, { ...user, text: "Other chat" }, { dataDir })
    await appendTurn(OTHER, failed(), { dataDir })
    await queueChatSend(CHAT, TURN, deps())
    expect(await listQueuedSends(OTHER, { dataDir })).toEqual([])
    expect(await cancelChatSend(OTHER, TURN, deps())).toMatchObject({ ok: false })
    expect(await listQueuedSends(CHAT, { dataDir })).toHaveLength(1)
    clock = new Date("2026-11-05T16:00:00.000Z")
    await runDueChatSends(deps())
    expect(started).toEqual([expect.objectContaining({ ...CHAT, text: "Plan my week" })])
  })

  it("refuses an id that would not be a chat, before reading anything", async () => {
    expect(await queueChatSend({ ...CHAT, companyId: "../x" }, TURN, deps())).toMatchObject({ ok: false })
    expect(await queueChatSend({ ...CHAT, chatId: "../../x" }, TURN, deps())).toMatchObject({ ok: false })
  })

  it("a busy refusal from the chat it fires into lands in THAT chat only", async () => {
    await queueChatSend(CHAT, TURN, deps())
    clock = new Date("2026-11-05T16:00:00.000Z")
    next = { ok: false, status: 409, message: "I'm still answering your last message, so wait for that to finish first." }
    await runDueChatSends(deps())
    expect((await readRecentTurns(CHAT, {}, { dataDir })).at(-1)).toMatchObject({ status: "failed", executorId: "send-later" })
    expect(await readRecentTurns(OTHER, {}, { dataDir })).toEqual([])
  })

  it("an old entry with no bot or chat is dropped by the reader, never thrown on", async () => {
    await writeFile(
      path.join(dataDir, "send-later.json"),
      JSON.stringify({ v: 1, entries: [{ companyId: "acme", turnId: TURN, sendAt: RESET, label: "3:00 pm", queuedAt: RESET }] })
    )
    expect(await listQueuedSends(CHAT, { dataDir })).toEqual([])
    clock = new Date("2026-11-05T16:00:00.000Z")
    await expect(runDueChatSends(deps())).resolves.toBeUndefined()
    expect(started).toEqual([])
  })

  it("queues the same turn id separately in two chats", async () => {
    for (const ref of [CHAT, OTHER]) {
      await appendTurn(ref, user, { dataDir })
      await appendTurn(ref, failed(), { dataDir })
      expect((await queueChatSend(ref, TURN, deps())).ok).toBe(true)
    }
    expect(await listQueuedSends(CHAT, { dataDir })).toHaveLength(1)
    expect(await listQueuedSends(OTHER, { dataDir })).toHaveLength(1)
  })
})
