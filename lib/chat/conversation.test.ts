import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { open } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, conversationFile, readRecentTurns, READ_MAX_BYTES, type ConversationDeps, type OpenedFile } from "./conversation"
import type { ChatTurn, UserTurn } from "./thread"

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
    await appendTurn("acme", user(1), deps)
    await appendTurn("acme", answer(1), deps)
    const file = conversationFile("acme", deps)
    expect(file.startsWith(dataDir)).toBe(true)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect((await stat(path.dirname(file))).mode & 0o777).toBe(0o700)
    expect((await readFile(file, "utf-8")).trim().split("\n")).toHaveLength(2)
    expect((await readRecentTurns("acme", {}, deps)).map((t) => t.id)).toEqual(["u-1", "a-1"])
  })

  it("keeps each company's conversation apart (AC17)", async () => {
    await appendTurn("acme", user(1), deps)
    await appendTurn("other", user(2), deps)
    expect((await readRecentTurns("acme", {}, deps)).map((t) => t.id)).toEqual(["u-1"])
  })
})

describe("readRecentTurns (AC16)", () => {
  it("skips a torn last line and garbage lines, and never throws", async () => {
    const file = conversationFile("acme", deps)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, [JSON.stringify(user(1)), "not json", JSON.stringify({ v: 1, id: "x", role: "nobody" }), JSON.stringify(answer(1)), `{"v":1,"id":"u-2","role":"us`].join("\n"))
    expect((await readRecentTurns("acme", {}, deps)).map((t) => t.id)).toEqual(["u-1", "a-1"])
  })

  it("an append after a torn line keeps every earlier readable turn and makes the new one readable", async () => {
    const file = conversationFile("acme", deps)
    await appendTurn("acme", user(1), deps)
    await appendFile(file, `{"v":1,"id":"u-2","ro`)
    await appendTurn("acme", user(3), deps)
    expect((await readRecentTurns("acme", {}, deps)).map((t) => t.id)).toEqual(["u-1", "u-3"])
  })

  it("with thousands of turns, returns only the most recent 200, in order, reading only the last 256 KiB", async () => {
    const file = conversationFile("acme", deps)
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
    const turns = await readRecentTurns("acme", {}, spy)
    expect(turns).toHaveLength(200)
    expect(turns[0].id).toBe("u-4801")
    expect(turns[199].id).toBe("u-5000")
    expect(reads.reduce((n, r) => n + r.length, 0)).toBeLessThanOrEqual(READ_MAX_BYTES)
    expect(Math.min(...reads.map((r) => r.position))).toBeGreaterThan(0)
  })

  it("a missing conversation is empty", async () => {
    expect(await readRecentTurns("nobody", {}, deps)).toEqual([])
  })
})
