import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { readAiLimits, readChatModel, recordAiLimits, type ChatAiStoreDeps } from "./chat-ai-store"
import type { LimitWindow } from "./ai-limits"

let dir: string
const deps = (): ChatAiStoreDeps => ({ dataDir: dir })

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-ai-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// The old AI menu's per-company model: read only now, as that company's chat default (lib/chat-engine/selection.ts).
describe("the chat model store", () => {
  it("reads a company's saved model back from disk, and none as Default", async () => {
    expect(await readChatModel("acme", deps())).toBeNull()
    await writeFile(path.join(dir, "chat-models.json"), JSON.stringify({ acme: "opus" }))
    expect(await readChatModel("acme", { dataDir: dir })).toBe("opus")
    expect(await readChatModel("side", deps())).toBeNull()
  })

  it("never throws: junk on disk reads as Default", async () => {
    await writeFile(path.join(dir, "chat-models.json"), "{not json")
    expect(await readChatModel("acme", deps())).toBeNull()
    await writeFile(path.join(dir, "chat-models.json"), JSON.stringify({ acme: 4 }))
    expect(await readChatModel("acme", deps())).toBeNull()
  })
})

// AC13: the usage reading is per AI, survives a restart and a cleared or deleted chat.
describe("the usage reading store", () => {
  const w = (over: Partial<LimitWindow>): LimitWindow => ({ type: "five_hour", at: "2026-12-10T10:00:00.000Z", status: "allowed", ...over })

  it("merges by window type, each window keeping its own as-of", async () => {
    await recordAiLimits("claude-code", [w({}), w({ type: "seven_day", utilization: 0.3 })], { dataDir: dir })
    await recordAiLimits("claude-code", [w({ status: "rejected", at: "2026-12-10T11:00:00.000Z" })], { dataDir: dir })
    expect(await readAiLimits("claude-code", { dataDir: dir })).toEqual([
      w({ status: "rejected", at: "2026-12-10T11:00:00.000Z" }),
      w({ type: "seven_day", utilization: 0.3 }),
    ])
    expect(await readAiLimits("kiro", { dataDir: dir })).toEqual([])
    expect((await stat(path.join(dir, "ai-limits.json"))).mode & 0o777).toBe(0o600)
  })

  it("survives the chat it came from being deleted", async () => {
    await mkdir(path.join(dir, "acme", "assistant"), { recursive: true })
    await writeFile(path.join(dir, "acme", "assistant", "x.jsonl"), "")
    await recordAiLimits("claude-code", [w({})], { dataDir: dir })
    await rm(path.join(dir, "acme"), { recursive: true, force: true })
    expect(await readAiLimits("claude-code", { dataDir: dir })).toEqual([w({})])
  })

  it("drops junk from the file rather than showing it", async () => {
    await writeFile(path.join(dir, "ai-limits.json"), JSON.stringify({ "claude-code": [w({}), { type: "overage", at: "x" }, "junk", { type: "seven_day", at: "2026-12-10T10:00:00.000Z", utilization: 7 }] }))
    expect(await readAiLimits("claude-code", { dataDir: dir })).toEqual([w({})])
    await writeFile(path.join(dir, "ai-limits.json"), "[]")
    expect(await readAiLimits("claude-code", { dataDir: dir })).toEqual([])
  })
})
