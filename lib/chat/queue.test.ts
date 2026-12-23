import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mkdtemp, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { chatQueueFile, QUEUE_MAX, readQueue, withQueue } from "./queue"

const id = (n: number) => `bbbbbbbb-2222-4333-8444-${String(n).padStart(12, "0")}`
const REF = { companyId: "acme", chatId: "cccccccc-2222-4333-8444-555555555555" }
let dataDir: string
beforeEach(async () => void (dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-queue-"))))
afterEach(() => rm(dataDir, { recursive: true, force: true }))

describe("the chat's queue file", () => {
  it("keeps every message in order when several are added at once, private to the person, and goes when empty", async () => {
    await mkdir(path.dirname(chatQueueFile(REF, { dataDir })), { recursive: true })
    await Promise.all(["a", "b", "c"].map((t, i) => withQueue(REF, { dataDir }, (q) => [...q, { id: id(i), text: t }])))
    expect((await readQueue(REF, { dataDir })).map((m) => m.text)).toEqual(["a", "b", "c"])
    expect((await stat(chatQueueFile(REF, { dataDir }))).mode & 0o777).toBe(0o600)
    await withQueue(REF, { dataDir }, () => [])
    await expect(readFile(chatQueueFile(REF, { dataDir }))).rejects.toThrow()
  })

  it("a broken or tampered file is only what's valid in it, capped", async () => {
    const file = chatQueueFile(REF, { dataDir })
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, "{nope")
    expect(await readQueue(REF, { dataDir })).toEqual([])
    await writeFile(file, JSON.stringify([{ id: "../x", text: "a" }, { id: id(99), text: "" }, null, ...Array.from({ length: 30 }, (_, i) => ({ id: id(i), text: "t" }))]))
    expect(await readQueue(REF, { dataDir })).toHaveLength(QUEUE_MAX)
  })
})
