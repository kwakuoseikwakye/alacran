import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { open } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, chatArchivedFile, clearChatPinned, markChatPinned, clearChatArchived, markChatArchived, chatFile, chatMarksFile, chatLockFile, chatUnreadFile, clearChatUnread, isChatRef, LIST_MAX_CHATS, listChats, markChatUnread, readRecentTurns, READ_MAX_BYTES, type ChatRef, type ConversationDeps, type OpenedFile } from "./conversation"
import type { ChatTurn, UserTurn } from "./thread"

const ACME: ChatRef = { companyId: "acme", chatId: "11111111-2222-4333-8444-555555555555" }
const chat = (n: number, over: Partial<ChatRef> = {}): ChatRef => ({ ...ACME, chatId: `${String(n).padStart(8, "0")}-2222-4333-8444-555555555555`, ...over })

let dataDir: string
let deps: ConversationDeps

const user = (n: number, text = `message ${n}`): UserTurn => ({ v: 1, id: `u-${n}`, role: "user", text, at: new Date(Date.UTC(2026, 10, 5, 0, 0, n)).toISOString() })
const answer = (n: number): ChatTurn => ({
  v: 1, id: `a-${n}`, role: "assistant", replyTo: `u-${n}`, status: "finished", text: `answer ${n}`, sources: [], cards: [], executorId: "claude-code", at: user(n).at,
})

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-"))
  deps = { dataDir }
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe("appendTurn (AC14)", () => {
  it("writes owner-only under the data folder, one JSON line per turn", async () => {
    await appendTurn(ACME, user(1), deps)
    await appendTurn(ACME, answer(1), deps)
    const file = chatFile(ACME, deps)
    expect(file.startsWith(dataDir)).toBe(true)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700)
    expect((await readFile(file, "utf-8")).trim().split("\n")).toHaveLength(2)
    expect((await readRecentTurns(ACME, {}, deps)).map((t) => t.id)).toEqual(["u-1", "a-1"])
  })

  it("keeps each company's conversation apart (AC17)", async () => {
    await appendTurn(ACME, user(1), deps)
    await appendTurn({ ...ACME, companyId: "other" }, user(2), deps)
    expect((await readRecentTurns(ACME, {}, deps)).map((t) => t.id)).toEqual(["u-1"])
  })

  it("keeps two chats apart, both in the assistant's folder", async () => {
    await appendTurn(chat(1), user(1), deps)
    await appendTurn(chat(2), user(2), deps)
    expect((await readRecentTurns(chat(1), {}, deps)).map((t) => t.id)).toEqual(["u-1"])
    expect((await readRecentTurns(chat(2), {}, deps)).map((t) => t.id)).toEqual(["u-2"])
    expect(chatFile(chat(1), deps)).toBe(path.join(dataDir, "acme", "assistant", `${chat(1).chatId}.jsonl`))
    expect(chatLockFile(chat(1), deps)).toBe(path.join(dataDir, "acme", "assistant", `${chat(1).chatId}.lock`))
  })

  // AC5: a chat saved before there was one assistant, under assistant/, is the same chat at its new address.
  it("opens a chat stored before the change under assistant/, and appends to that same file", async () => {
    const file = path.join(dataDir, "acme", "assistant", `${ACME.chatId}.jsonl`)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `${JSON.stringify(user(1, "from before"))}\n`)
    expect(isChatRef({ companyId: "acme", chatId: ACME.chatId })).toBe(true)
    expect((await readRecentTurns({ companyId: "acme", chatId: ACME.chatId }, {}, deps)).map((t) => t.text)).toEqual(["from before"])
    await appendTurn({ companyId: "acme", chatId: ACME.chatId }, answer(1), deps)
    expect((await readFile(file, "utf-8")).trim().split("\n")).toHaveLength(2)
    expect((await listChats("acme", deps)).map((c) => c.chatId)).toEqual([ACME.chatId])
  })

  it("never lists or reads a chat left under another old bot's folder", async () => {
    const other = path.join(dataDir, "acme", "sales", `${ACME.chatId}.jsonl`)
    await mkdir(path.dirname(other), { recursive: true })
    await writeFile(other, `${JSON.stringify(user(1, "sales chat"))}\n`)
    expect(await listChats("acme", deps)).toEqual([])
    expect(await readRecentTurns(ACME, {}, deps)).toEqual([])
    expect(await readFile(other, "utf-8")).toContain("sales chat")
  })

  it.each([
    ["company", { companyId: "../x" }],
    ["chat", { chatId: "../../etc/passwd" }],
  ])("refuses a bad %s segment: no path, no write, an empty read", async (_n, over) => {
    const bad = { ...ACME, ...over }
    expect(() => chatFile(bad, deps)).toThrow()
    expect(() => chatLockFile(bad, deps)).toThrow()
    await expect(appendTurn(bad, user(1), deps)).rejects.toThrow()
    expect(await readRecentTurns(bad, {}, deps)).toEqual([])
    expect(await listChats(bad.companyId, deps)).toEqual([])
  })
})

describe("readRecentTurns (AC16)", () => {
  it("skips a torn last line and garbage lines, and never throws", async () => {
    const file = chatFile(ACME, deps)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, [JSON.stringify(user(1)), "not json", JSON.stringify({ v: 1, id: "x", role: "nobody" }), JSON.stringify(answer(1)), `{"v":1,"id":"u-2","role":"us`].join("\n"))
    expect((await readRecentTurns(ACME, {}, deps)).map((t) => t.id)).toEqual(["u-1", "a-1"])
  })

  it("an append after a torn line keeps every earlier readable turn and makes the new one readable", async () => {
    const file = chatFile(ACME, deps)
    await appendTurn(ACME, user(1), deps)
    await appendFile(file, `{"v":1,"id":"u-2","ro`)
    await appendTurn(ACME, user(3), deps)
    expect((await readRecentTurns(ACME, {}, deps)).map((t) => t.id)).toEqual(["u-1", "u-3"])
  })

  it("with thousands of turns, returns only the most recent 200, in order, reading only the last 256 KiB", async () => {
    const file = chatFile(ACME, deps)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, Array.from({ length: 5000 }, (_, i) => JSON.stringify(user(i + 1, `message ${i + 1} ${"x".repeat(200)}`))).join("\n") + "\n")
    const reads: Array<{ position: number; length: number }> = []
    const spy: ConversationDeps = {
      dataDir,
      openFile: async (f) => {
        const handle = await open(f, "r")
        const { size } = await handle.stat()
        const opened: OpenedFile = {
          size,
          read: async (position, length) => {
            reads.push({ position, length })
            const buffer = Buffer.alloc(length)
            const { bytesRead } = await handle.read(buffer, 0, length, position)
            return buffer.subarray(0, bytesRead)
          },
          close: () => handle.close(),
        }
        return opened
      },
    }
    const turns = await readRecentTurns(ACME, {}, spy)
    expect(turns).toHaveLength(200)
    expect(turns[0].id).toBe("u-4801")
    expect(turns[199].id).toBe("u-5000")
    expect(reads.reduce((n, r) => n + r.length, 0)).toBeLessThanOrEqual(READ_MAX_BYTES)
    expect(Math.min(...reads.map((r) => r.position))).toBeGreaterThan(0)
  })

  it("a missing conversation is empty", async () => {
    expect(await readRecentTurns({ ...ACME, companyId: "nobody" }, {}, deps)).toEqual([])
  })
})

describe("listChats", () => {
  it("newest first, titled by the first message's first 60 characters", async () => {
    await appendTurn(chat(1), user(1, "What do we sell?"), deps)
    await appendTurn(chat(1), answer(1), deps)
    await appendTurn(chat(2), user(2, `  A long\nquestion ${"y".repeat(100)}`), deps)
    await utimes(chatFile(chat(1), deps), new Date("2026-11-01"), new Date("2026-11-01"))
    await utimes(chatFile(chat(2), deps), new Date("2026-11-02"), new Date("2026-11-02"))
    const list = await listChats("acme", deps)
    expect(list.map((c) => c.chatId)).toEqual([chat(2).chatId, chat(1).chatId])
    expect(list[0].title).toBe(`A long question ${"y".repeat(44)}`)
    expect(list[0].title).toHaveLength(60)
    expect(list[1]).toEqual({ chatId: chat(1).chatId, title: "What do we sell?", updatedAt: new Date("2026-11-01").toISOString(), unread: false })
  })

  it("caps at LIST_MAX_CHATS, ignores files that aren't chats, and is empty for a company with none", async () => {
    for (let n = 1; n <= LIST_MAX_CHATS + 3; n++) await appendTurn(chat(n), user(n), deps)
    const dir = path.dirname(chatFile(ACME, deps))
    await writeFile(path.join(dir, "notes.txt"), "x")
    await writeFile(path.join(dir, `${ACME.chatId}.lock`), "1")
    expect(await listChats("acme", deps)).toHaveLength(LIST_MAX_CHATS)
    expect(await listChats("other", deps)).toEqual([])
  })

  // The sidebar asks for a few on every render; only those are opened for a title.
  it("returns only the newest `limit` chats when asked", async () => {
    for (let n = 1; n <= 5; n++) {
      await appendTurn(chat(n), user(n), deps)
      await utimes(chatFile(chat(n), deps), new Date(Date.UTC(2026, 10, n)), new Date(Date.UTC(2026, 10, n)))
    }
    const list = await listChats("acme", deps, 2)
    expect(list.map((c) => c.chatId)).toEqual([chat(5).chatId, chat(4).chatId])
  })

  it("an unreadable first line is still listed, as New chat", async () => {
    const file = chatFile(ACME, deps)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, "garbage\n")
    expect(await listChats("acme", deps)).toEqual([{ chatId: ACME.chatId, title: "New chat", updatedAt: expect.any(String), unread: false }])
  })

  it("F4: a routine's chat is titled by the routine's name, not its message", async () => {
    await appendTurn(ACME, { ...user(1, "Check the morning numbers"), routine: { id: "morning", name: "Morning check" } }, deps)
    expect((await listChats("acme", deps))[0].title).toBe("Morning check")
  })
})

describe("unread marker (F4)", () => {
  it("is an owner-only empty file beside the chat, reported by listChats; marking and clearing are idempotent", async () => {
    await appendTurn(ACME, user(1), deps)
    await appendTurn(chat(2), user(2), deps)
    await markChatUnread(ACME, deps)
    await markChatUnread(ACME, deps)
    const s = await stat(chatUnreadFile(ACME, deps))
    expect(s.size).toBe(0)
    expect(s.mode & 0o777).toBe(0o600)
    const list = await listChats("acme", deps)
    expect(Object.fromEntries(list.map((c) => [c.chatId, c.unread]))).toEqual({ [ACME.chatId]: true, [chat(2).chatId]: false })
    expect(await clearChatUnread(ACME, deps)).toBe(true)
    expect(await clearChatUnread(ACME, deps)).toBe(false)
    expect((await listChats("acme", deps)).every((c) => !c.unread)).toBe(true)
  })

  it("refuses a chat id that isn't one", async () => {
    await expect(markChatUnread({ ...ACME, chatId: "../x" }, deps)).rejects.toThrow()
    await expect(clearChatUnread({ ...ACME, chatId: "../x" }, deps)).rejects.toThrow()
  })
})

describe("chatTitle with a stored title", () => {
  it("prefers meta.title over the first message", async () => {
    await appendTurn(ACME, user(1, "derived"), deps)
    expect((await listChats("acme", deps))[0].title).toBe("derived")
    await writeFile(chatMarksFile(ACME, deps), JSON.stringify({ v: 1, title: "Stored" }))
    expect((await listChats("acme", deps))[0].title).toBe("Stored")
  })
})

describe("pinned chats", () => {
  it("come first with pinnedFirst, outside the cap; every other caller still gets plain newest-first", async () => {
    for (let n = 1; n <= 5; n++) {
      await appendTurn(chat(n), user(n), deps)
      await utimes(chatFile(chat(n), deps), new Date(Date.UTC(2026, 10, n)), new Date(Date.UTC(2026, 10, n)))
    }
    for (const n of [1, 2, 2]) await markChatPinned(chat(n), deps)
    const ids = (ns: number[]) => ns.map((n) => chat(n).chatId)
    const sidebar = await listChats("acme", deps, 2, false, true)
    expect(sidebar.map((c) => c.chatId)).toEqual(ids([2, 1, 5, 4]))
    expect(sidebar.map((c) => c.pinned ?? false)).toEqual([true, true, false, false])
    // "/chat" opens the newest chat, pinned or not.
    expect((await listChats("acme", deps, 1)).map((c) => c.chatId)).toEqual(ids([5]))
    await clearChatPinned(chat(2), deps)
    await clearChatPinned(chat(2), deps)
    expect((await listChats("acme", deps, 2, false, true)).map((c) => c.chatId)).toEqual(ids([1, 5, 4]))
  })

  it("a chat's icon rides along from its marks; one this app doesn't know is dropped", async () => {
    await appendTurn(ACME, user(1), deps)
    await writeFile(chatMarksFile(ACME, deps), JSON.stringify({ v: 1, icon: "megaphone" }))
    expect((await listChats("acme", deps))[0]).toMatchObject({ icon: "megaphone", title: "message 1" })
    await writeFile(chatMarksFile(ACME, deps), JSON.stringify({ v: 1, icon: "<svg>" }))
    expect((await listChats("acme", deps))[0].icon).toBeUndefined()
  })
})

describe("archive marker (AC8, AC9)", () => {
  it("archived chats leave the normal list BEFORE the cap, so it still fills; the archived list holds only them, newest first", async () => {
    for (let n = 1; n <= 12; n++) {
      await appendTurn(chat(n), user(n), deps)
      await utimes(chatFile(chat(n), deps), new Date(Date.UTC(2026, 10, n)), new Date(Date.UTC(2026, 10, n)))
    }
    for (const n of [10, 11, 12]) await markChatArchived(chat(n), deps)
    const normal = await listChats("acme", deps, 9)
    // Cap-then-filter would give 6.
    expect(normal.map((c) => c.chatId)).toEqual([9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => chat(n).chatId))
    expect((await listChats("acme", deps, 50, true)).map((c) => c.chatId)).toEqual([12, 11, 10].map((n) => chat(n).chatId))
  })

  it("is an owner-only empty file; marking and clearing are idempotent; never makes a folder", async () => {
    await appendTurn(ACME, user(1), deps)
    await markChatArchived(ACME, deps)
    await markChatArchived(ACME, deps)
    const s = await stat(chatArchivedFile(ACME, deps))
    expect([s.size, s.mode & 0o777]).toEqual([0, 0o600])
    expect(await clearChatArchived(ACME, deps)).toBe(true)
    expect(await clearChatArchived(ACME, deps)).toBe(false)
    await expect(markChatArchived({ ...ACME, companyId: "nofolder" }, deps)).rejects.toThrow()
    await expect(stat(path.join(dataDir, "nofolder"))).rejects.toThrow()
    await expect(markChatArchived({ ...ACME, chatId: "../x" }, deps)).rejects.toThrow()
  })
})
