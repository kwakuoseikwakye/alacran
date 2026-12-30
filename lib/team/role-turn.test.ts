import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { _resetForTests, MAX_WORKING, sendMessage, type EngineDeps, type SessionSetup } from "@/lib/chat-engine/sessions"

vi.mock("@/lib/chat-engine/sessions", async (orig) => {
  const real = await orig<typeof import("@/lib/chat-engine/sessions")>()
  return { ...real, sendMessage: vi.fn(real.sendMessage) }
})
import type { Driver, DriverStart, EngineEvent, Selection, Step } from "@/lib/chat-engine/types"
import type { ChatTurn } from "@/lib/chat/thread"
import { bringsOutsideText, runRoleTurn } from "./role-turn"
import { runDir } from "./store"
import { ROLE_TURN_MS } from "./types"

class FakeDriver implements Driver {
  started: DriverStart | null = null
  sent: string[] = []
  stops = 0
  closes = 0
  private listener: (e: EngineEvent) => void = () => {}
  onEvent(l: (e: EngineEvent) => void) { this.listener = l }
  async start(input: DriverStart) { this.started = input }
  send(t: string) { this.sent.push(t) }
  answers: Array<{ requestId: string; allow: boolean }> = []
  answer(requestId: string, allow: boolean) { this.answers.push({ requestId, allow }) }
  stop() { this.stops++ }
  close() { this.closes++ }
  emit(e: EngineEvent) { this.listener(e) }
}

const SEL: Selection = { agentId: "claude-code", model: "opus", level: "auto-edits" }
const step = (id: string, kind: Step["kind"], status: Step["status"] = "done", extra: Partial<Step> = {}): Step => ({ id, kind, title: kind, status, startedAt: "t", ...extra })
const PARENT: ChatTurn[] = [{ v: 1, id: "p1", role: "user", text: "earlier", at: "t" }]

let dir: string
let driver: FakeDriver
let timers: Array<{ ms: number; fire: () => void; cancelled: boolean }>
let ids: number
let cardsCalled: number
let spawned = 0

const newId = () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`
const engine = (): EngineDeps => ({
  driverFor: () => ((driver = new FakeDriver()), spawned++, driver),
  setup: async (ref, _t, message): Promise<SessionSetup> => {
    return { seed: { system: "R", firstMessage: `SEED:${message}`, tainted: false }, cwd: "/c", keyPaths: [], agent: { id: "acme", rootPath: "/c", canSave: true }, grants: [], close: async () => {} }
  },
  startTimer: () => () => {},
  dataDir: path.join(dir, "chats"),
  readClaudeDefaultLevel: async () => null,
})
const deps = (over: Partial<Parameters<typeof runRoleTurn>[1]> = {}) => ({
  engine: engine(),
  store: { dataDir: dir },
  newId,
  now: () => new Date("2026-12-03T10:00:00Z"),
  startTimer: (ms: number, fire: () => void) => {
    const t = { ms, fire, cancelled: false }
    timers.push(t)
    return () => void (t.cancelled = true)
  },
  ...over,
})
const input = (role: "plan" | "build" | "check" = "build", extra = {}) => ({ companyId: "acme", runId: "00000000-0000-4000-8000-0000000000aa", role, selection: SEL, message: "do it", ...extra })
const until = async (check: () => boolean) => {
  const end = Date.now() + 2000
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 1))
  if (!check()) throw new Error("timed out")
}
const finish = (text = "Done.") => { driver.emit({ type: "text", delta: text }); driver.emit({ type: "done", stop: "finished", usage: [] }) }
const lines = async (chatId: string) => (await readFile(path.join(runDir("acme", "00000000-0000-4000-8000-0000000000aa", { dataDir: dir }), "turns", `${chatId}.jsonl`), "utf-8")).trim().split("\n").map((l) => JSON.parse(l))

beforeEach(async () => {
  _resetForTests()
  dir = await mkdtemp(path.join(os.tmpdir(), "role-turn-"))
  driver = undefined as unknown as FakeDriver
  spawned = 0
  timers = []
  ids = 0
  cardsCalled = 0
})
afterEach(async () => {
  _resetForTests()
  await rm(dir, { recursive: true, force: true })
})

describe("runRoleTurn", () => {
  it("runs in a new chat with team, not unattended, the given selection; saves both turns to the run", async () => {
    const onChat = vi.fn()
    const p = runRoleTurn(input("build", { onChat }), deps())
    await until(() => Boolean(driver?.started))
    expect(driver.started!.selection).toEqual(SEL)
    expect(driver.started!.unattended).toBeUndefined()
    expect(driver.started!.readOnly).toBeUndefined()
    finish()
    const r = await p
    expect(onChat).toHaveBeenCalledWith(r.chatId)
    const saved = await lines(r.chatId)
    expect(saved.map((t) => t.role)).toEqual(["user", "assistant"])
    expect(saved[0].text).toBe("do it")
    expect(await readdir(path.join(dir, "chats")).catch(() => [])).toEqual([])
    expect(r.answer.status).toBe("finished")
  })

  it.each([
    ["plan", PARENT],
    ["build", []],
    ["check", []],
  ] as const)("%s: sees %j as history", async (role, history) => {
    const sent = vi.mocked(sendMessage)
    sent.mockClear()
    const p = runRoleTurn(input(role, { parentTurns: PARENT }), deps())
    await until(() => Boolean(driver?.started))
    const eng = sent.mock.calls[0][3] as EngineDeps
    expect(await eng.readTurns!({ companyId: "acme", chatId: "x" })).toEqual(history)
    expect(driver.started!.readOnly).toBe(role === "build" ? undefined : true)
    if (role !== "plan") expect(await eng.sharedKnowledge!("acme")).toBe("")
    expect(await eng.answerLocally!("what is due?", {} as never, {} as never)).toBeNull()
    finish()
    await p
  })

  it("a done fetch step is outside text: stops the answer", async () => {
    const p = runRoleTurn(input(), deps())
    await until(() => Boolean(driver?.started))
    driver.emit({ type: "step", step: step("s1", "fetch") })
    await until(() => driver.stops > 0)
    driver.emit({ type: "done", stop: "stopped" })
    const r = await p
    expect(r.outside).toBe(true)
    expect(r.ranCommand).toBe(false)
  })

  it("a command step is ranCommand, not outside", async () => {
    const p = runRoleTurn(input(), deps())
    await until(() => Boolean(driver?.started))
    driver.emit({ type: "step", step: step("s1", "command") })
    await new Promise((r) => setTimeout(r, 20))
    finish()
    const r = await p
    expect(r.ranCommand).toBe(true)
    expect(r.outside).toBe(false)
    expect(driver.stops).toBe(0)
  })

  it("names the paths its own file tools changed: finished edit, write, delete and move steps only (2b)", async () => {
    const p = runRoleTurn(input(), deps())
    await until(() => Boolean(driver?.started))
    driver.emit({ type: "step", step: step("s1", "edit", "running", { target: "early.md" }) })
    driver.emit({ type: "step", step: step("s1", "edit", "done", { target: "a.md" }) })
    driver.emit({ type: "step", step: step("s2", "create", "done", { target: "notes/new.md" }) })
    driver.emit({ type: "step", step: step("s3", "edit", "failed", { target: "b.md" }) })
    driver.emit({ type: "step", step: step("s4", "read", "done", { target: "c.md" }) })
    driver.emit({ type: "step", step: step("s5", "command", "done", { target: "sed -i x d.md" }) })
    await new Promise((r) => setTimeout(r, 20))
    finish()
    expect((await p).changedPaths.sort()).toEqual(["a.md", "notes/new.md"])
  })

  it("the time limit stops the answer", async () => {
    const p = runRoleTurn(input(), deps())
    await until(() => timers.length > 0 && Boolean(driver?.started))
    expect(timers[0].ms).toBe(ROLE_TURN_MS)
    timers[0].fire()
    await until(() => driver.stops > 0)
    driver.emit({ type: "done", stop: "stopped" })
    const r = await p
    expect(r.timedOut).toBe(true)
    expect(timers[0].cancelled).toBe(true)
  })

  it("a timer that fires during start-up cuts the turn, and the late session never runs", async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const e = engine()
    const base = e.setup!
    e.setup = async (...a) => { await gate; return base(...a) }
    const p = runRoleTurn(input(), deps({ engine: e }))
    await until(() => timers.length > 0)
    timers[0].fire()
    release()
    const r = await p
    expect(r.timedOut).toBe(true)
    expect(r.answer.status).toBe("failed")
    await new Promise((x) => setTimeout(x, 20))
    expect(driver.sent).toEqual([])
    expect(driver.closes).toBe(1)
  })

  it("a setup that never resolves is cut at the time limit and the session is ended", async () => {
    const e = engine()
    e.setup = () => new Promise<SessionSetup>(() => {})
    const p = runRoleTurn(input(), deps({ engine: e }))
    await until(() => timers.length > 0 && spawned > 0)
    timers[0].fire()
    const r = await p
    expect(r.timedOut).toBe(true)
    expect(r.answer.status).toBe("failed")
    expect(driver.closes).toBe(1)
  })

  it("an answer that finishes normally is not timed out", async () => {
    const p = runRoleTurn(input(), deps())
    await until(() => Boolean(driver?.started))
    finish()
    expect((await p).timedOut).toBe(false)
  })

  it("a refused send (every slot working) resolves to a failed answer and never throws", async () => {
    const live = Array.from({ length: MAX_WORKING }, () => runRoleTurn(input(), deps()))
    await until(() => spawned === MAX_WORKING)
    const r = await runRoleTurn(input(), deps())
    expect(r.answer.status).toBe("failed")
    expect(r.answer.failure?.message).toContain("chats are already working")
    _resetForTests()
    void live
  })

  it("ends the session after the answer, and keeps gate cards but no fact/job/note cards", async () => {
    const p = runRoleTurn(input(), deps({ engine: { ...engine(), cards: async () => { cardsCalled++; return { text: "", sources: [], cards: [{ kind: "note" } as never], empty: true } } } }))
    await until(() => Boolean(driver?.started))
    finish('Drafted.\n<gate>\n{"row":"publication","title":"Email","draft":"Hi","next":"Send"}\n</gate>')
    const r = await p
    expect(cardsCalled).toBe(0)
    expect(r.answer.cards.map((c) => c.kind)).toEqual(["gate"])
    // session is gone: a second send in the same chat id would start a new driver
    expect(driver.closes).toBe(1)
  })

  it("the session is closed exactly once after a stop by outside text and after a timeout", async () => {
    let p = runRoleTurn(input(), deps())
    await until(() => Boolean(driver?.started))
    driver.emit({ type: "step", step: step("s1", "fetch") })
    await until(() => driver.stops > 0)
    driver.emit({ type: "done", stop: "stopped" })
    await p
    expect(driver.closes).toBe(1)
    p = runRoleTurn(input(), deps())
    await until(() => timers.length > 1 && Boolean(driver?.started))
    timers[1].fire()
    await until(() => driver.stops > 0)
    driver.emit({ type: "done", stop: "stopped" })
    await p
    expect(driver.closes).toBe(1)
  })

  it("after outside text a late permission request is denied", async () => {
    const p = runRoleTurn(input(), deps())
    await until(() => Boolean(driver?.started))
    driver.emit({ type: "step", step: step("s1", "fetch") })
    await until(() => driver.stops > 0)
    driver.emit({ type: "permission", request: { requestId: "r1", stepId: "s2", kind: "edit", toolName: "Edit", verb: "edit", target: "/c/a.md", paths: ["/c/a.md"] } })
    await until(() => (driver as FakeDriver & { answers?: unknown[] }).answers?.length === 1)
    expect((driver as unknown as { answers: Array<{ allow: boolean }> }).answers[0].allow).toBe(false)
    driver.emit({ type: "done", stop: "stopped" })
    await p
  })
})

describe("bringsOutsideText", () => {
  it.each([
    [step("a", "fetch"), true],
    [step("a", "fetch", "running"), false],
    [step("a", "tool"), true],
    [step("a", "tool", "failed"), true],
    [step("a", "fetch", "failed"), true],
    [step("a", "fetch", "denied"), false],
    [step("a", "command"), false],
    [step("a", "read", "done", { outside: true }), true],
    [step("a", "read"), false],
  ])("%j", (s, want) => expect(bringsOutsideText(s)).toBe(want))
})
