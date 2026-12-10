import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import { readAiLimits, readChatModel, recordAiLimits, setChatModelImpl, type ChatAiStoreDeps } from "./chat-ai-store"
import type { LimitWindow } from "./ai-limits"

let dir: string
let executorId: AiExecutorId
const deps = (): ChatAiStoreDeps => ({
  dataDir: dir,
  agents: async () => [
    { id: "acme", kind: "command-set" },
    { id: "side", kind: "external" },
  ],
  resolveExecutor: async () => AI_EXECUTORS[executorId],
})

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-ai-"))
  executorId = "claude-code"
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

// AC7: the chat's model, remembered per company across restarts (a fresh read from disk).
describe("the chat model store", () => {
  it("saves a listed model, reads it back from disk, and Default removes it", async () => {
    expect(await readChatModel("acme", deps())).toBeNull()
    expect(await setChatModelImpl("acme", "opus", deps())).toEqual({ ok: true })
    expect(await readChatModel("acme", { dataDir: dir })).toBe("opus")
    expect(JSON.parse(await readFile(path.join(dir, "chat-models.json"), "utf8"))).toEqual({ acme: "opus" })
    expect((await stat(path.join(dir, "chat-models.json"))).mode & 0o777).toBe(0o600)
    expect(await setChatModelImpl("acme", null, deps())).toEqual({ ok: true })
    expect(await readChatModel("acme", deps())).toBeNull()
    expect(JSON.parse(await readFile(path.join(dir, "chat-models.json"), "utf8"))).toEqual({})
  })

  it("refuses an unknown company, an external folder, and a model the company's AI doesn't list, in a sentence", async () => {
    for (const [id, model] of [["ghost", "opus"], ["side", "opus"], ["acme", "haiku"], ["acme", "__proto__"]] as const) {
      const r = await setChatModelImpl(id, model, deps())
      expect(r.ok, `${id} ${model}`).toBe(false)
      if (!r.ok) expect(r.message).toMatch(/^[A-Z].*\.$/)
    }
    executorId = "kiro"
    expect(await setChatModelImpl("acme", "opus", deps())).toMatchObject({ ok: false })
    await expect(stat(path.join(dir, "chat-models.json"))).rejects.toThrow()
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
