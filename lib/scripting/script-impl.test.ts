import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtemp, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { appendTurn, chatFile, chatTitle, chatUnreadFile, markChatArchived, hasArchivedChats } from "@/lib/chat/conversation"
import type { AssistantTurn } from "@/lib/chat/thread"
import { withQueue } from "@/lib/chat/queue"
import { runScriptCall, type ScriptDeps } from "./script-impl"

const CHAT = "11111111-1111-4111-8111-111111111111"
const at = "2026-12-25T10:00:00.000Z"
let dir: string
let busy: boolean
let live: { activity: string } | null
let finish: (a: AssistantTurn) => void
let start: ReturnType<typeof vi.fn>
let queue: ReturnType<typeof vi.fn>
let copy: ReturnType<typeof vi.fn>
let deps: ScriptDeps

const answer = (replyTo: string, text: string, status: AssistantTurn["status"] = "finished"): AssistantTurn => ({ v: 1, id: "22222222-2222-4222-8222-222222222222", role: "assistant", replyTo, status, text, sources: [], cards: [], executorId: "claude-code", at }) as AssistantTurn
const call = (body: unknown) => runScriptCall(body, deps)

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "alacran-script-"))
  busy = false
  live = null
  start = vi.fn(async (i: { companyId: string; chatId: string; turnId: string; text: string }) => {
    await appendTurn(i, { v: 1, id: i.turnId, role: "user", text: i.text, at }, { dataDir: dir })
    return { ok: true, turn: { id: i.turnId }, done: new Promise<AssistantTurn>((r) => (finish = r)) }
  })
  queue = vi.fn(async () => ({ ok: true, items: [] }))
  copy = vi.fn(async (_c: string, chatId: string) => ({ ok: true, chatId }))
  deps = {
    dataDir: dir,
    agents: async () => [{ id: "bakery", name: "Bakery", rootPath: "/co", kind: "command-set" }] as never,
    start: start as never,
    queue: queue as never,
    copy: copy as never,
    hasRoom: () => true,
    isAnswering: () => busy,
    live: () => live as never,
  }
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe("what a script can do", () => {
  it("lists the companies, by id and name only", async () => {
    expect(await call({ action: "companies" })).toEqual({ status: 200, body: { ok: true, companies: [{ id: "bakery", name: "Bakery" }] } })
  })

  it("opens a chat with its first message, attended, so an approval waits in the app", async () => {
    const res = await call({ action: "new", company: "bakery", text: "Plan the week" })
    expect(res.status).toBe(200)
    const { chat, turn } = res.body as { chat: string; turn: string }
    expect(start.mock.calls[0][0]).toEqual({ companyId: "bakery", chatId: chat, turnId: turn, text: "Plan the week" })
    expect(copy).not.toHaveBeenCalled()
    expect(await chatTitle({ companyId: "bakery", chatId: chat }, { dataDir: dir })).toBe("Plan the week")
  })

  it("finds a company by its name too, whatever the capitals", async () => {
    expect((await call({ action: "new", company: "bakery", text: "hi" })).status).toBe(200)
    expect((await call({ action: "new", company: "BAKERY", text: "hi" })).status).toBe(200)
    expect(await call({ action: "new", company: "nope", text: "hi" })).toEqual({ status: 404, body: { ok: false, message: expect.stringContaining("nope") } })
  })

  it("names the chat and gives it its own copy when asked, before the message is sent", async () => {
    copy.mockImplementation(async (_c: string, chatId: string) => {
      expect(start).not.toHaveBeenCalled()
      return { ok: true, chatId, note: "Unsaved changes aren't in it." }
    })
    const res = await call({ action: "new", company: "bakery", text: "Plan", name: "Week 52", copy: true })
    const { chat, note } = res.body as { chat: string; note: string }
    expect(note).toBe("Unsaved changes aren't in it.")
    expect(await chatTitle({ companyId: "bakery", chatId: chat }, { dataDir: dir })).toBe("Week 52")
  })

  it("sends nothing when the copy can't be made", async () => {
    copy.mockResolvedValue({ ok: false, message: "This company has no saved version yet." })
    expect(await call({ action: "new", company: "bakery", text: "Plan", copy: true })).toEqual({ status: 409, body: { ok: false, message: "This company has no saved version yet." } })
    expect(start).not.toHaveBeenCalled()
  })

  it("makes no copy and no chat when every place is taken", async () => {
    deps.hasRoom = () => false
    expect((await call({ action: "new", company: "bakery", text: "Plan", copy: true })).status).toBe(429)
    expect(copy).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  it("says which chat was made when its copy is there but the message was refused", async () => {
    start.mockResolvedValue({ ok: false, status: 429, message: "Twelve chats are already working." })
    const res = await call({ action: "new", company: "bakery", text: "hi", copy: true })
    expect(res).toEqual({ status: 429, body: { ok: false, message: expect.stringMatching(/^Twelve chats are already working\. .*[0-9a-f-]{36}/) } })
  })

  it("passes a refusal on in the app's own words", async () => {
    start.mockResolvedValue({ ok: false, status: 409, message: "A team is working in this company." })
    expect(await call({ action: "new", company: "bakery", text: "hi" })).toEqual({ status: 409, body: { ok: false, message: "A team is working in this company." } })
  })

  it("a finished chat gets the unread dot, like a routine's", async () => {
    const res = await call({ action: "new", company: "bakery", text: "hi" })
    const { chat, turn } = res.body as { chat: string; turn: string }
    const file = chatUnreadFile({ companyId: "bakery", chatId: chat }, { dataDir: dir })
    expect(await stat(file).catch(() => null)).toBeNull()
    finish(answer(turn, "Done"))
    await vi.waitFor(async () => expect(await stat(file)).toBeTruthy())
  })

  it("sends to a chat that exists, and brings an archived one back", async () => {
    const ref = { companyId: "bakery", chatId: CHAT }
    await appendTurn(ref, { v: 1, id: "33333333-3333-4333-8333-333333333333", role: "user", text: "first", at }, { dataDir: dir })
    await markChatArchived(ref, { dataDir: dir })
    expect((await call({ action: "send", company: "bakery", chat: CHAT, text: "more" })).body).toMatchObject({ ok: true, chat: CHAT, state: "working" })
    expect(await hasArchivedChats("bakery", { dataDir: dir })).toBe(false)
  })

  it("queues while the chat is answering", async () => {
    await appendTurn({ companyId: "bakery", chatId: CHAT }, { v: 1, id: "33333333-3333-4333-8333-333333333333", role: "user", text: "first", at }, { dataDir: dir })
    busy = true
    const res = await call({ action: "send", company: "bakery", chat: CHAT, text: "next" })
    expect(res.body).toMatchObject({ ok: true, state: "queued" })
    expect(queue.mock.calls[0].slice(0, 2)).toEqual([{ companyId: "bakery", chatId: CHAT }, { id: (res.body as { turn: string }).turn, text: "next" }])
    expect(start).not.toHaveBeenCalled()
  })

  it("never makes a chat by sending to one that isn't there", async () => {
    for (const chat of [CHAT, "../../etc", "", undefined]) expect((await call({ action: "send", company: "bakery", chat, text: "hi" })).status, String(chat)).toBe(404)
    expect(start).not.toHaveBeenCalled()
    expect(await stat(chatFile({ companyId: "bakery", chatId: CHAT }, { dataDir: dir })).catch(() => null)).toBeNull()
  })

  it("lists a company's chats", async () => {
    await call({ action: "new", company: "bakery", text: "Plan the week" })
    const { chats } = (await call({ action: "chats", company: "bakery" })).body as { chats: object[] }
    expect(chats).toEqual([{ chat: expect.any(String), title: "Plan the week", updatedAt: expect.any(String), working: false }])
  })

  it("reads a chat: who said what, and how the asked-about message is going", async () => {
    const { chat, turn } = (await call({ action: "new", company: "bakery", text: "Plan" })).body as { chat: string; turn: string }
    const state = async () => ((await call({ action: "read", company: "bakery", chat, turn })).body as { state: string }).state
    busy = true
    expect(await state()).toBe("working")
    live = { activity: "waiting" }
    expect(await state()).toBe("waiting")
    await appendTurn({ companyId: "bakery", chatId: chat }, answer(turn, "Bake bread"), { dataDir: dir })
    busy = false
    live = null
    expect((await call({ action: "read", company: "bakery", chat, turn })).body).toEqual({
      ok: true,
      chat,
      title: "Plan",
      state: "finished",
      answer: "Bake bread",
      messages: [
        { from: "you", text: "Plan", at },
        { from: "assistant", text: "Bake bread", at, status: "finished" },
      ],
    })
  })

  it("says so when a message is queued, failed, or was never answered", async () => {
    const ref = { companyId: "bakery", chatId: CHAT }
    const turn = "33333333-3333-4333-8333-333333333333"
    const read = async () => (await call({ action: "read", company: "bakery", chat: CHAT, turn })).body as { state: string; message?: string }
    await appendTurn(ref, { v: 1, id: turn, role: "user", text: "first", at }, { dataDir: dir })
    expect((await read()).state).toBe("unanswered")
    await withQueue(ref, { dataDir: dir }, () => [{ id: turn, text: "first" }])
    expect((await read()).state).toBe("queued")
    await appendTurn(ref, { ...answer(turn, ""), status: "failed", failure: { kind: "other", message: "No usage left." } } as AssistantTurn, { dataDir: dir })
    expect(await read()).toMatchObject({ state: "failed", message: "No usage left." })
  })

  it("refuses anything else, and never throws", async () => {
    for (const body of [null, 3, "x", [], {}, { action: "delete" }, { action: "constructor" }]) expect((await call(body)).status, JSON.stringify(body)).toBe(400)
    deps.agents = async () => {
      throw new Error("disk")
    }
    expect(await call({ action: "companies" })).toEqual({ status: 500, body: { ok: false, message: expect.not.stringContaining("disk") } })
  })
})
