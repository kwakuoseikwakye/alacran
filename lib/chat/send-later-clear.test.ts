import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { readdir, rm, stat } from "node:fs/promises"
import path from "node:path"
import { appendTurn, chatFile, type ChatRef } from "./conversation"
import { clearChatImpl, deleteChatImpl } from "./chat-files"
import { queueChatSend, runDueChatSends, type SendLaterDeps } from "./send-later"
import { _resetForTests, startChat, type ChatStart } from "@/lib/chat-engine/sessions"
import type { AssistantTurn, UserTurn } from "./thread"
import { saveSelectionImpl } from "@/lib/chat-engine/selection"
import { claudeLines, makeHarness, until, type Harness } from "./test-chat-harness"
import { READ_ALL, readRecentTurns } from "./conversation"

const TURN = "11111111-2222-4333-8444-555555555555"
const RESET = "2026-12-10T15:00:00.000Z"
const CHAT = "aaaaaaaa-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }

const user: UserTurn = { v: 1, id: TURN, role: "user", text: "Plan my week", at: "2026-12-10T10:00:00.000Z" }
const outOfUsage: AssistantTurn = {
  v: 1, id: "a-1", role: "assistant", replyTo: TURN, status: "failed", text: "", sources: [], cards: [], executorId: "claude-code", at: "2026-12-10T10:00:05.000Z",
  failure: { kind: "out-of-usage", message: "You've used this session's Claude Code allowance.", resetAt: RESET, resetLabel: "3:00 pm" },
}

let h: Harness
let clock: Date
beforeEach(async () => {
  h = await makeHarness()
  clock = new Date("2026-12-10T10:01:00.000Z")
  await appendTurn(REF, user, { dataDir: h.chatDir })
  await appendTurn(REF, outOfUsage, { dataDir: h.chatDir })
})
afterEach(async () => {
  _resetForTests()
  await rm(h.base, { recursive: true, force: true })
})

const clear = () => clearChatImpl("acme", CHAT, { dataDir: h.chatDir, trashRoot: path.join(h.base, "trash"), agents: async () => [{ id: "acme" }] })
const later = (start: SendLaterDeps["start"]): SendLaterDeps => ({ dataDir: h.chatDir, now: () => clock, sleep: () => new Promise((r) => setImmediate(r)), start, chat: h.deps() })
const due = () => (clock = new Date("2026-12-10T15:02:00.000Z"))
const exists = (p: string) => stat(p).then(() => true, () => false)

describe("AC8: a message queued to send later never sends into, or recreates, a cleared chat", () => {
  it("queued, then cleared: when it comes due nothing starts and no chat file appears", async () => {
    let calls = 0
    const start = async (): Promise<ChatStart> => (calls++, { ok: false, status: 500, message: "never" })
    expect((await queueChatSend(REF, TURN, later(start))).ok).toBe(true)
    expect((await clear()).ok).toBe(true)
    due()
    await runDueChatSends(later(start))
    expect(calls).toBe(0)
    expect(await exists(chatFile(REF, { dataDir: h.chatDir }))).toBe(false)
  })

  it("queued, then deleted from the sidebar: when it comes due nothing starts and no chat file appears", async () => {
    let calls = 0
    const start = async (): Promise<ChatStart> => (calls++, { ok: false, status: 500, message: "never" })
    expect((await queueChatSend(REF, TURN, later(start))).ok).toBe(true)
    expect((await deleteChatImpl("acme", CHAT, { dataDir: h.chatDir, trashRoot: path.join(h.base, "trash"), agents: async () => [{ id: "acme" }] })).ok).toBe(true)
    due()
    await runDueChatSends(later(start))
    expect(calls).toBe(0)
    expect(await exists(chatFile(REF, { dataDir: h.chatDir }))).toBe(false)
  })

  it("cleared while it was being started (409): the couldn't-send line never recreates the chat", async () => {
    const start = async (): Promise<ChatStart> => {
      await clear()
      return { ok: false, status: 409, message: "I'm still answering your last message, so wait for that to finish first." }
    }
    expect((await queueChatSend(REF, TURN, later(start))).ok).toBe(true)
    due()
    await runDueChatSends(later(start))
    expect(await exists(chatFile(REF, { dataDir: h.chatDir }))).toBe(false)
  })

  it("the real engine, asked to resend into a cleared chat, refuses with 410 under the lock and writes nothing", async () => {
    expect((await clear()).ok).toBe(true)
    const started = await startChat({ companyId: "acme", chatId: CHAT, turnId: TURN, text: "Plan my week", resend: true }, h.deps())
    expect(started).toMatchObject({ ok: false, status: 410 })
    expect(await exists(chatFile(REF, { dataDir: h.chatDir }))).toBe(false)
    expect(h.spawns).toEqual([])
    // Its lock was released, so a fresh message in a new chat isn't held up either.
    expect((await readdir(path.dirname(chatFile(REF, { dataDir: h.chatDir })))).filter((n) => n.endsWith(".lock"))).toEqual([])
  })

  it("and through runDueChatSends with the real engine: skipped, no file, no AI", async () => {
    expect((await queueChatSend(REF, TURN, later(startChat))).ok).toBe(true)
    // Cleared after the due-time read found the message: the engine's own check under the lock is what refuses.
    const start: typeof startChat = async (input, deps) => {
      await clear()
      return startChat(input, deps)
    }
    due()
    await runDueChatSends(later(start))
    expect(h.spawns).toEqual([])
    expect(await exists(chatFile(REF, { dataDir: h.chatDir }))).toBe(false)
  })
})

describe("a queued message is found however long the chat has grown", () => {
  it("more than 200 records after it: it can still be queued, and it still sends when due", async () => {
    const sent: string[] = []
    const start = async (input: { turnId: unknown }): Promise<ChatStart> => (sent.push(String(input.turnId)), { ok: false, status: 409, message: "busy" })
    // Queued while it was recent, so the due-time read is the one under test as well as the queue's own.
    expect((await queueChatSend(REF, TURN, later(start))).ok).toBe(true)
    for (let i = 0; i < 210; i++) {
      await appendTurn(REF, { v: 1, id: `22222222-2222-4333-8444-${String(i).padStart(12, "0")}`, role: "user", text: `later ${i}`, at: "2026-12-10T10:00:30.000Z" }, { dataDir: h.chatDir })
    }
    expect((await queueChatSend(REF, TURN, later(start))).ok).toBe(true)
    due()
    await runDueChatSends(later(start))
    expect(sent).toEqual([TURN])
  })
})

describe("a queued message is answered by the chat's choice when it is sent, unattended", () => {
  it("a model chosen after queueing is the one that answers, and the answer is marked unattended", async () => {
    expect((await queueChatSend(REF, TURN, later(startChat))).ok).toBe(true)
    expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "sonnet", level: "ask" }, "chat", { dataDir: h.chatDir, agents: async () => [{ id: "acme" }] })).toEqual({ ok: true })
    due()
    const running = runDueChatSends(later(startChat))
    await until(() => h.spawns.length === 1 && h.spawns[0].child.written.length > 0)
    const s = h.spawns[0]
    expect(s.args[s.args.indexOf("--model") + 1]).toBe("sonnet")
    for (const line of claudeLines("Sent.")) s.child.out(line)
    s.child.close(0)
    await running
    const last = (await readRecentTurns(REF, READ_ALL, { dataDir: h.chatDir })).filter((t): t is AssistantTurn => t.role === "assistant").at(-1)
    expect(last).toMatchObject({ status: "finished", text: "Sent.", model: "sonnet", unattended: true })
  })
})
