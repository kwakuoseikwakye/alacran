import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { EventEmitter } from "node:events"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AI_EXECUTORS, type AiExecutorId } from "@/lib/ai-executors"
import type { MemoryCoreDeps } from "@/lib/memory-core/proposals"
import { startChatAnswer, type ChatDeps } from "./answer"
import { appendTurn, readRecentTurns, type ChatRef } from "./conversation"
import { queueChatSend, runDueChatSends } from "./send-later"
import type { AssistantTurn } from "./thread"

// ---------- fakes: no real process, no real clock (the harness from route-impl.test.ts) ----------

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  kill() {
    return true
  }
  out(text: string) {
    this.stdout.emit("data", Buffer.from(text))
  }
  close(code: number | null = 0) {
    this.emit("close", code)
  }
}
type Spawned = { command: string; args: string[]; child: FakeChild }

let base: string
let root: string
let chatDir: string
let spawns: Spawned[]
let executorId: AiExecutorId
let ids: number

const AGENTS = () => [{ id: "acme", name: "Acme Bakes", rootPath: root, kind: "command-set" as const }]
const memory = (): MemoryCoreDeps => ({
  agents: async () => AGENTS(),
  storeDir: path.join(base, "data", "memory-proposals"),
  runDataRoot: path.join(base, "data", "company-runs"),
  execFile: async () => ({ stdout: "", stderr: "" }),
  now: () => new Date("2026-11-05T10:00:00Z"),
  sleep: () => new Promise((r) => setImmediate(r)),
  starterPath: path.join(process.cwd(), "templates/company-starter/docs/templates/ontology-starter.yaml"),
})
const deps = (): ChatDeps => ({
  agents: async () => AGENTS(),
  resolveExecutor: async () => AI_EXECUTORS[executorId],
  spawn: (command, args) => {
    const child = new FakeChild()
    spawns.push({ command, args, child })
    return child
  },
  startTimer: () => () => {},
  now: () => new Date("2026-11-05T10:00:00Z"),
  newId: () => `answer-${++ids}`,
  dataDir: chatDir,
  scratchDir: path.join(base, "data", "chat-scratch"),
  runTmpDir: path.join(base, "data", "run-tmp"),
  execFile: async () => {
    throw new Error("fatal: path does not exist in HEAD")
  },
  readPersona: async () => null,
  gatherContext: async () => "",
  memory: memory(),
  answerLocally: async () => null,
  newNonce: () => "0123456789abcdef",
  sharedKnowledge: async () => "",
  readSettings: async () => ({ tools: [], routines: [] }),
  readSkills: async () => [],
})

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const REF: ChatRef = { companyId: "acme", chatId: CHAT }
const TURN = "11111111-2222-4333-8444-555555555555"
const TURN2 = "66666666-7777-4888-8999-aaaaaaaaaaaa"

const claudeLines = (text: string, extra: object[] = []) =>
  [
    { type: "system", subtype: "init" },
    ...extra,
    { type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } },
    { type: "result", subtype: "success", is_error: false, result: text },
  ].map((o) => JSON.stringify(o) + "\n")

// Waits on a deadline, not a count of event-loop turns: the same file and lock
// work takes far more turns on a loaded CI runner than on a laptop, so a turn
// count passed locally and timed out in CI.
async function until(check: () => boolean, ms = 4_000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 2))
  if (!check()) throw new Error("timed out waiting")
}

/** One message, answered by whatever `executorId` says when it starts. */
async function send(text: string, turnId: string, reply: (child: FakeChild) => void): Promise<{ answer: AssistantTurn; spawned: Spawned }> {
  const before = spawns.length
  const started = await startChatAnswer({ companyId: "acme", chatId: CHAT, turnId, text }, deps())
  if (!started.ok) throw new Error(started.message)
  await until(() => spawns.length > before)
  const spawned = spawns[spawns.length - 1]
  reply(spawned.child)
  return { answer: await started.done, spawned }
}
const promptOf = (s: Spawned) => s.args.reduce((a, b) => (b.length > a.length ? b : a), "")
const claudeSays = (text: string, extra: object[] = []) => (c: FakeChild) => {
  for (const line of claudeLines(text, extra)) c.out(line)
  c.close(0)
}
const kiroSays = (text: string) => (c: FakeChild) => {
  c.out(text)
  c.close(0)
}

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "alacran-chat-answer-"))
  root = path.join(base, "acme")
  chatDir = path.join(base, "data", "chats")
  await mkdir(path.join(root, "definitions/ontology"), { recursive: true })
  await writeFile(path.join(root, "definitions/ontology/company.yaml"), "company_summary:\n  name: Acme Bakes\n")
  spawns = []
  executorId = "claude-code"
  ids = 0
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

// AC5: switching AI carries the same conversation on, from the same chat file.
describe("a switch between two sends keeps the conversation", () => {
  it("the second AI's prompt holds the first exchange, nothing is forked, and each answer names its own AI", async () => {
    await send("What do we sell?", TURN, claudeSays("We sell bread."))
    executorId = "kiro"
    const { spawned } = await send("What else?", TURN2, kiroSays("Cakes too."))
    expect(spawned.command).toBe("kiro-cli")
    expect(promptOf(spawned)).toContain("What do we sell?")
    expect(promptOf(spawned)).toContain("We sell bread.")
    const turns = await readRecentTurns(REF, {}, { dataDir: chatDir })
    expect(turns).toHaveLength(4)
    expect(turns.filter((t): t is AssistantTurn => t.role === "assistant").map((t) => t.executorId)).toEqual(["claude-code", "kiro"])
  })
})

// AC7, AC6, AC8 through the engine: the chosen model reaches Claude's argv and the saved turn; nothing elsewhere.
describe("the chat's model", () => {
  const storeModel = async (model: string) => {
    await mkdir(chatDir, { recursive: true })
    await writeFile(path.join(chatDir, "chat-models.json"), JSON.stringify({ acme: model }))
  }

  it("a stored alias ends Claude Code's argv and is saved on the turn", async () => {
    await storeModel("opus")
    const { answer, spawned } = await send("hi", TURN, claudeSays("Hello."))
    expect(spawned.args.slice(-2)).toEqual(["--model", "opus"])
    expect(answer.model).toBe("opus")
    expect((await readRecentTurns(REF, {}, { dataDir: chatDir }))[1]).toMatchObject({ model: "opus" })
  })

  it("nothing stored: no --model and no model on the turn", async () => {
    const { answer, spawned } = await send("hi", TURN, claudeSays("Hello."))
    expect(spawned.args).not.toContain("--model")
    expect(answer).not.toHaveProperty("model")
  })

  it("on Kiro a stored alias is ignored and the history still travels", async () => {
    await storeModel("opus")
    await send("What do we sell?", TURN, claudeSays("We sell bread."))
    executorId = "kiro"
    const { answer, spawned } = await send("What else?", TURN2, kiroSays("Cakes."))
    expect(spawned.args).not.toContain("--model")
    expect(answer).not.toHaveProperty("model")
    expect(promptOf(spawned)).toContain("We sell bread.")
  })
})

// AC13 through the engine: the reading is kept per AI, failed answers included.
describe("the usage reading is recorded from the answer's own events", () => {
  const limits = () => path.join(chatDir, "ai-limits.json")
  const rateLimit = (status: string) => ({ type: "rate_limit_event", rate_limit_info: { status, rateLimitType: "five_hour", utilization: 0.4, resetsAt: 1_900_000_000 } })

  it("a Claude Code answer's rate_limit_event lands in ai-limits.json", async () => {
    await send("hi", TURN, claudeSays("Hello.", [rateLimit("allowed")]))
    expect(JSON.parse(await readFile(limits(), "utf8"))["claude-code"]).toEqual([
      { type: "five_hour", at: "2026-11-05T10:00:00.000Z", status: "allowed", utilization: 0.4, resetsAt: new Date(1_900_000_000_000).toISOString() },
    ])
  })

  it("a failed answer's reading is kept too", async () => {
    const { answer } = await send("hi", TURN, (c) => {
      for (const line of claudeLines("", [rateLimit("rejected")])) c.out(line)
      c.close(1)
    })
    expect(answer.status).toBe("failed")
    expect(JSON.parse(await readFile(limits(), "utf8"))["claude-code"][0]).toMatchObject({ status: "rejected" })
  })

  it("Kiro writes nothing", async () => {
    executorId = "kiro"
    await send("hi", TURN, kiroSays(JSON.stringify(rateLimit("allowed"))))
    await expect(stat(limits())).rejects.toThrow()
  })
})

// AC15, server side: the AI is resolved when an answer starts.
describe("a switch never changes an answer already running", () => {
  it("switching while an answer is live leaves that answer on the AI it started with", async () => {
    const { answer } = await send("hi", TURN, (c) => {
      executorId = "kiro"
      claudeSays("Hello.")(c)
    })
    expect(answer.executorId).toBe("claude-code")
  })

  it("a message queued with send-later is answered by the AI chosen when it is sent", async () => {
    const reset = "2026-11-05T09:00:00.000Z"
    await appendTurn(REF, { v: 1, id: TURN2, role: "user", text: "queued one", at: "2026-11-05T08:00:00.000Z" }, { dataDir: chatDir })
    await appendTurn(
      REF,
      { v: 1, id: "f-1", role: "assistant", replyTo: TURN2, status: "failed", text: "", sources: [], cards: [], executorId: "claude-code", at: "2026-11-05T08:00:01.000Z", failure: { kind: "out-of-usage", message: "x", resetAt: reset, resetLabel: "9:00 am" } },
      { dataDir: chatDir }
    )
    const later = { dataDir: chatDir, now: () => new Date("2026-11-05T08:30:00Z"), sleep: () => new Promise<void>((r) => setImmediate(r)), chat: deps() }
    expect(await queueChatSend(REF, TURN2, later)).toMatchObject({ ok: true })
    executorId = "kiro"
    const running = runDueChatSends({ ...later, now: () => new Date("2026-11-05T10:00:00Z") })
    await until(() => spawns.length > 0)
    expect(spawns[0].command).toBe("kiro-cli")
    kiroSays("Sent.")(spawns[0].child)
    await running
    const last = (await readRecentTurns(REF, {}, { dataDir: chatDir })).filter((t): t is AssistantTurn => t.role === "assistant").at(-1)
    expect(last).toMatchObject({ executorId: "kiro", status: "finished" })
  })
})
