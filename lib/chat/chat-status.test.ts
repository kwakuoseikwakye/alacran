import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, chatAskingFile, clearChatAsking, markChatArchived, markChatAsking } from "./conversation"
import { chatStates } from "./chat-status"

const chat = (n: number, companyId = "acme") => ({ companyId, chatId: `cccccccc-2222-4333-8444-${String(n).padStart(12, "0")}` })
let dataDir: string
const say = (ref: { companyId: string; chatId: string }) => appendTurn(ref, { v: 1, id: "u1", role: "user", text: "Hi", at: "2026-12-29T10:00:00Z" }, { dataDir })
beforeEach(async () => void (dataDir = await mkdtemp(path.join(os.tmpdir(), "chat-status-"))))
afterEach(() => rm(dataDir, { recursive: true, force: true }))

describe("the asking marker", () => {
  it("is an owner-only file beside the chat that says which kind; the newest kind wins", async () => {
    await markChatAsking(chat(1), "question", { dataDir })
    await markChatAsking(chat(1), "approval", { dataDir })
    const file = chatAskingFile(chat(1), { dataDir })
    expect(await readFile(file, "utf-8")).toBe("approval")
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })
  it("clears once, and only the kind asked for", async () => {
    await markChatAsking(chat(1), "approval", { dataDir })
    expect(await clearChatAsking(chat(1), { dataDir }, "question")).toBe(false)
    expect(await clearChatAsking(chat(1), { dataDir })).toBe(true)
    expect(await clearChatAsking(chat(1), { dataDir })).toBe(false)
    await markChatAsking(chat(1), "question", { dataDir })
    expect(await clearChatAsking(chat(1), { dataDir }, "question")).toBe(true)
  })
  it("refuses a chat id that isn't one", async () => {
    await expect(markChatAsking({ companyId: "acme", chatId: "../x" }, "question", { dataDir })).rejects.toThrow()
    await expect(clearChatAsking({ companyId: "acme", chatId: "../x" }, { dataDir })).rejects.toThrow()
  })
})

describe("chatStates", () => {
  it("has every company's chats that are working or asking, and no others", async () => {
    for (const ref of [chat(1), chat(2), chat(3, "bakery")]) await say(ref)
    await markChatAsking(chat(2), "question", { dataDir })
    const live = new Map([[`bakery/${chat(3).chatId}`, "working" as const]])
    expect(await chatStates({ dataDir }, live)).toEqual({ acme: { [chat(2).chatId]: "asking" }, bakery: { [chat(3).chatId]: "working" } })
  })
  it("a chat that is working again is working, whatever it asked before", async () => {
    await say(chat(1))
    await markChatAsking(chat(1), "question", { dataDir })
    expect(await chatStates({ dataDir }, new Map([[`acme/${chat(1).chatId}`, "working" as const]]))).toEqual({ acme: { [chat(1).chatId]: "working" } })
  })
  it("leaves out an archived chat and a marker whose chat is gone", async () => {
    await say(chat(1))
    await markChatArchived(chat(1), { dataDir })
    await markChatAsking(chat(1), "question", { dataDir })
    await markChatAsking(chat(2), "question", { dataDir })
    expect(await chatStates({ dataDir }, new Map())).toEqual({})
  })
  it("no chats folder yet is nothing, never an error", async () => {
    expect(await chatStates({ dataDir: path.join(dataDir, "nope") }, new Map())).toEqual({})
  })
})
