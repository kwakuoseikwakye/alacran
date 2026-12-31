import { randomUUID } from "node:crypto"
import type { PolicyInput } from "./policy"
import type { ConnectedTool } from "@/lib/tools/connected"
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, chatAskingFile, markChatAsking } from "@/lib/chat/conversation"
import { setChatProfile, toggleReaction } from "@/lib/chat/meta"
import { copyFolder, writeOwnCopy } from "@/lib/chat/own-copy"
import { CARD_BREAK, cardsOf, isChatTurn, type AssistantTurn, type ChatEvent, type ChatTurn, type UserTurn } from "@/lib/chat/thread"
import {
  _resetForTests,
  answerPermission,
  BUSY_MESSAGE,
  FULL_MESSAGE,
  IDLE_MS,
  UNATTENDED_QUIET_MS,
  endSession,
  refreshCompany,
  refreshSession,
  liveSnapshot,
  queueMessage,
  sendQueuedNow,
  unqueueMessage,
  hasRoom,
  MAX_IDLE,
  MAX_WORKING,
  sendMessage,
  liveStates,
  settleGate,
  startChat,
  stopAnswer,
  subscribe,
  type EngineDeps,
  type SessionSetup,
} from "./sessions"
import { DENY_MESSAGE } from "./policy"
import { _registerTeamForTests, TEAM_WORKING, teamRegistry } from "@/lib/team/live"
import { AUTO_UNAVAILABLE } from "./claude-driver"
import { readAiLimits } from "@/lib/chat/chat-ai-store"
import type { Driver, DriverStart, EngineEvent, PermissionRequest, Selection, Step } from "./types"

// The tray's count reads this computer's own app data, which no test may depend on.
vi.mock("@/lib/os/pending-approvals", async (original) => ({ ...(await original<typeof import("@/lib/os/pending-approvals")>()), countWaitingApprovals: async () => 0 }))

class FakeDriver implements Driver {
  started: DriverStart | null = null
  sent: string[] = []
  answers: Array<{ requestId: string; allow: boolean; message?: string }> = []
  stops = 0
  closed = false
  private listener: (e: EngineEvent) => void = () => {}
  onEvent(l: (e: EngineEvent) => void) {
    this.listener = l
  }
  async start(input: DriverStart) {
    this.started = input
  }
  send(text: string) {
    this.sent.push(text)
  }
  answer(requestId: string, allow: boolean, message?: string) {
    this.answers.push({ requestId, allow, ...(message ? { message } : {}) })
  }
  stop() {
    this.stops++
  }
  close() {
    this.closed = true
  }
  emit(e: EngineEvent) {
    this.listener(e)
  }
}

const CHAT = (n: number) => `cccccccc-2222-4333-8444-${String(n).padStart(12, "0")}`
const REF = { companyId: "acme", chatId: CHAT(0) }
const SEL: Selection = { agentId: "claude-code", model: "opus", effort: "high", level: "ask" }
const user = (id: string, text = "Tidy the notes"): UserTurn => ({ v: 1, id, role: "user", text, at: "2026-12-03T10:00:00Z" })
const step = (id: string, kind: Step["kind"], status: Step["status"] = "running"): Step => ({ id, kind, title: `${kind} ${id}`, status, startedAt: "t" })
const ask = (requestId: string, kind: Step["kind"], paths: string[], stepId = `s-${requestId}`): EngineEvent => ({
  type: "permission",
  request: { requestId, stepId, kind, toolName: kind === "command" ? "Bash" : "Edit", verb: kind, target: paths[0] ?? "git push", paths } satisfies PermissionRequest,
})

let drivers: FakeDriver[]
let saved: ChatTurn[]
let timers: Array<{ ms: number; fire: () => void; cancelled: boolean }>
let closes: number
let seedTainted: boolean
let ids: number
let cards: ReturnType<typeof vi.fn>

function deps(over: Partial<EngineDeps> = {}): EngineDeps {
  return {
    driverFor: () => {
      const d = new FakeDriver()
      drivers.push(d)
      return d
    },
    setup: async (_ref, _turnId, message): Promise<SessionSetup> => ({
      seed: { system: "RULES", firstMessage: `SEED:${message}`, tainted: seedTainted },
      cwd: "/c",
      keyPaths: ["/data/run-tmp/"],
      agent: { id: "acme", rootPath: "/c", canSave: true },
      grants: [],
      close: async () => void closes++,
    }),
    appendTurn: async (_ref, turn) => void saved.push(turn),
    readTurns: async () => saved,
    connectedApps: async () => ({ apps: [] }),
    waitingTools: async () => [],
    cards: cards as unknown as EngineDeps["cards"],
    startTimer: (ms, fire) => {
      const t = { ms, fire, cancelled: false }
      timers.push(t)
      return () => void (t.cancelled = true)
    },
    now: () => new Date("2026-12-03T10:00:00Z"),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`,
    readClaudeDefaultLevel: async () => null,
    ...over,
  }
}

async function until(check: () => boolean, ms = 2_000) {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 1))
  if (!check()) throw new Error("timed out waiting")
}
const answers = () => saved.filter((t): t is AssistantTurn => t.role === "assistant")
const listen = (ref = REF) => {
  const events: ChatEvent[] = []
  const off = subscribe(ref, (e) => events.push(e))
  return { events, off }
}
async function send(over: { ref?: typeof REF; turnId?: string; selection?: Selection; unattended?: boolean; d?: EngineDeps } = {}) {
  const r = await sendMessage(over.ref ?? REF, user(over.turnId ?? "u1"), { selection: over.selection ?? SEL, unattended: over.unattended ?? false }, over.d ?? deps())
  if (!r.ok) throw new Error(r.message)
  return { done: r.done, driver: drivers[drivers.length - 1] }
}
const finished = (driver: FakeDriver, text = "Done.") => {
  driver.emit({ type: "text", delta: text })
  driver.emit({ type: "done", stop: "finished", usage: [] })
}
const timerOf = (ms: number) => [...timers].reverse().find((t) => t.ms === ms && !t.cancelled)
const idleTimer = () => timerOf(IDLE_MS)!

beforeEach(() => {
  _resetForTests()
  drivers = []
  saved = []
  timers = []
  closes = 0
  seedTainted = false
  ids = 0
  cards = vi.fn(async (input: { text: string }) => ({ text: input.text, cards: [], sources: [], empty: !input.text }))
})
afterEach(() => _resetForTests())

describe("sessions", () => {
  it("a carded edit waits until answered, then allow reaches the driver", async () => {
    const { events } = listen()
    const { driver } = await send()
    expect(driver.sent).toEqual(["SEED:Tidy the notes"])
    driver.emit({ type: "step", step: step("s-r1", "edit") })
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    await until(() => events.some((e) => e.type === "card"))
    expect(events.find((e) => e.type === "card")).toEqual({ type: "card", card: { kind: "permission", requestId: "r1", stepId: "s-r1", verb: "edit", target: "/c/notes/plan.md", outcome: "pending" } })
    expect(driver.answers).toEqual([])
    expect(answerPermission(REF, "r1", true)).toEqual({ ok: true })
    expect(driver.answers).toEqual([{ requestId: "r1", allow: true }])
  })

  it("a second answer to the same card gets 409 and nothing more is written", async () => {
    const { events } = listen()
    const { driver } = await send()
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    await until(() => events.some((e) => e.type === "card"))
    answerPermission(REF, "r1", false)
    const before = { answers: driver.answers.length, events: events.length }
    expect(answerPermission(REF, "r1", true)).toEqual({ ok: false, status: 409 })
    expect(driver.answers.length).toBe(before.answers)
    expect(events.length).toBe(before.events)
    expect(driver.answers[0]).toEqual({ requestId: "r1", allow: false, message: DENY_MESSAGE.person })
  })

  it("answering an unknown request gets 404", async () => {
    await send()
    expect(answerPermission(REF, "nope", true)).toEqual({ ok: false, status: 404 })
    expect(answerPermission({ companyId: "acme", chatId: CHAT(9) }, "nope", true)).toEqual({ ok: false, status: 404 })
  })

  it("a message during an answer is refused with BUSY_MESSAGE", async () => {
    await send()
    expect(await sendMessage(REF, user("u2"), { selection: SEL, unattended: false }, deps())).toEqual({ ok: false, status: 409, message: BUSY_MESSAGE })
  })

  // Owner, 2026-12-25: "run several tasks side by side".
  it("a dozen chats can work at once; one more is refused with FULL_MESSAGE, a chat that is only open included", async () => {
    expect(MAX_WORKING).toBe(12)
    const open = { companyId: "acme", chatId: CHAT(99) }
    const { driver, done } = await send({ ref: open })
    finished(driver)
    await done
    for (let i = 0; i < MAX_WORKING; i++) await send({ ref: { companyId: "acme", chatId: CHAT(i) } })
    const full = { ok: false, status: 429, message: FULL_MESSAGE }
    expect(await sendMessage({ companyId: "acme", chatId: CHAT(50) }, user("u9"), { selection: SEL, unattended: false }, deps())).toEqual(full)
    expect(hasRoom(open)).toBe(false)
    expect(await sendMessage(open, user("u9"), { selection: SEL, unattended: false }, deps())).toEqual(full)
    expect(drivers).toHaveLength(MAX_WORKING + 1)
    finished(drivers[3])
    await until(() => hasRoom(open))
  })

  it("only the newest few finished chats keep their AI open; the oldest is closed, and a working one never is", async () => {
    await send({ ref: { companyId: "acme", chatId: CHAT(90) } })
    for (let i = 0; i <= MAX_IDLE; i++) {
      const { driver, done } = await send({ ref: { companyId: "acme", chatId: CHAT(i) }, d: deps({ now: () => new Date(Date.UTC(2026, 11, 3, 10, i)) }) })
      finished(driver)
      await done
    }
    await until(() => closes === 1)
    expect(drivers.map((d) => d.closed)).toEqual([false, true, ...Array(MAX_IDLE).fill(false)])
  })

  // 2026-12-23: a card nobody had pressed yet, or a long quiet command, ended the answer after 15 minutes and the
  // whole job had to be asked for, and paid for, again.
  it("a quiet answer is never ended by the idle timer: a card can wait, and the answer goes on once it is pressed", async () => {
    const { events } = listen()
    const { driver, done } = await send()
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    await until(() => events.some((e) => e.type === "card"))
    for (let i = 0; i < 3; i++) idleTimer().fire()
    expect(driver.closed).toBe(false)
    expect(answers()).toEqual([])
    expect(answerPermission(REF, "r1", true)).toEqual({ ok: true })
    finished(driver)
    expect(await done).toMatchObject({ status: "finished", cards: [{ requestId: "r1", outcome: "allowed" }] })
    idleTimer().fire()
    expect(driver.closed).toBe(true)
    await until(() => closes === 1)
  })

  // Owner, 2026-12-25: "longer sessions".
  it("a chat someone is using stays open for two quiet hours, and is reused all day", async () => {
    expect(IDLE_MS).toBe(2 * 60 * 60_000)
    const { driver, done } = await send()
    finished(driver)
    await done
    const later = new Date("2026-12-04T06:00:00Z")
    const again = await send({ turnId: "u2", d: deps({ now: () => later }) })
    expect(again.driver).toBe(driver)
  })

  it("an unattended answer, which nobody can press Stop on, still ends after 15 quiet minutes", async () => {
    const { driver, done } = await send({ unattended: true })
    expect(UNATTENDED_QUIET_MS).toBe(15 * 60_000)
    timerOf(UNATTENDED_QUIET_MS)!.fire()
    expect(await done).toMatchObject({ status: "stopped" })
    expect(driver.closed).toBe(true)
  })

  it("driver crash saves a failed turn, expires pending cards, and the next message starts a fresh driver with a seed", async () => {
    const { events } = listen()
    const { driver, done } = await send()
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    await until(() => events.some((e) => e.type === "card"))
    driver.emit({ type: "done", stop: "failed", error: "Claude Code exited (code 1).", exited: true })
    expect(await done).toMatchObject({ status: "failed", failure: { kind: expect.any(String) }, cards: [{ outcome: "expired" }] })
    await until(() => closes === 1)
    const next = await send({ turnId: "u2" })
    expect(next.driver).not.toBe(driver)
    expect(next.driver.sent).toEqual(["SEED:Tidy the notes"])
  })

  it("unattended: every permission request is denied with DENY_MESSAGE.unattended and no card is emitted", async () => {
    const { events } = listen()
    const { driver } = await send({ unattended: true })
    driver.emit({ type: "step", step: step("s-r1", "edit") })
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    driver.emit(ask("r2", "read", ["/c/notes/plan.md"]))
    await until(() => driver.answers.length === 2)
    // Each request's policy check is its own promise: under load the second can settle first.
    expect([...driver.answers].sort((a, b) => a.requestId.localeCompare(b.requestId))).toEqual([
      { requestId: "r1", allow: false, message: DENY_MESSAGE.unattended },
      { requestId: "r2", allow: false, message: DENY_MESSAGE.unattended },
    ])
    expect(events.some((e) => e.type === "card")).toBe(false)
    expect(events.filter((e) => e.type === "step").pop()).toMatchObject({ step: { id: "s-r1", status: "denied" } })
  })

  it("only a Claude Code session is given Claude's memory folder; another agent's is not", async () => {
    const seen: Array<string | undefined> = []
    const policy = (async (i: { memoryDir?: string }) => (seen.push(i.memoryDir), "allow" as const)) as unknown as EngineDeps["policy"]
    const claude = await send({ d: deps({ policy }) })
    claude.driver.emit(ask("r1", "read", ["/c/notes/a.md"]))
    await until(() => seen.length === 1)
    const kiro = await send({ ref: { companyId: "acme", chatId: CHAT(1) }, selection: { ...SEL, agentId: "kiro" }, d: deps({ policy }) })
    kiro.driver.emit(ask("r2", "read", ["/c/notes/a.md"]))
    await until(() => seen.length === 2)
    expect(seen[0]).toEqual(expect.stringContaining("/memory"))
    expect(seen[1]).toBeUndefined()
  })

  it("an unattended turn never starts the agent in a mode that approves itself", async () => {
    const { driver } = await send({ unattended: true, selection: { ...SEL, level: "approve-for-me" } })
    expect(driver.started?.selection.level).toBe("ask")
  })

  // Owner, 2026-12-12: Auto works like the Terminal. A finished command still taints the session, but at Auto an
  // ordinary in-company edit after it goes ahead with no card; the company memory is what turns into a card.
  it("after a finished command, an Auto edit in notes goes ahead with no card, and a definitions/ edit is a card", async () => {
    const { events } = listen()
    const { driver } = await send({ selection: { ...SEL, level: "auto-edits" } })
    driver.emit(ask("r1", "edit", ["/c/notes/a.md"]))
    await until(() => driver.answers.length === 1)
    expect(driver.answers[0]).toEqual({ requestId: "r1", allow: true })
    driver.emit({ type: "step", step: step("s-r2", "command") })
    driver.emit({ type: "step", step: step("s-r2", "command", "done") })
    driver.emit(ask("r3", "edit", ["/c/notes/b.md"]))
    await until(() => driver.answers.length === 2)
    expect(driver.answers[1]).toEqual({ requestId: "r3", allow: true })
    expect(events.some((e) => e.type === "card")).toBe(false)
    driver.emit(ask("r4", "edit", ["/c/definitions/x.yaml"]))
    await until(() => events.some((e) => e.type === "card"))
    expect(events.filter((e) => e.type === "card").pop()).toMatchObject({ card: { requestId: "r4", outcome: "pending" } })
    expect(driver.answers).toHaveLength(2)
  })

  it("AC14: a driver that stopped because Auto couldn't start leaves a failed turn naming Ask", async () => {
    const { driver, done } = await send({ selection: { ...SEL, level: "auto-edits" } })
    driver.emit({ type: "done", stop: "failed", error: AUTO_UNAVAILABLE, usage: [], exited: true })
    expect(await done).toMatchObject({ status: "failed", failure: { kind: "other", message: expect.stringContaining("Switch to Ask") } })
  })

  it("a turn at Ask whose error happens to mention auto mode never gets the Auto sentence", async () => {
    const { driver, done } = await send({ selection: { ...SEL, level: "ask" } })
    driver.emit({ type: "done", stop: "failed", error: AUTO_UNAVAILABLE, usage: [], exited: true })
    expect(((await done) as { failure?: { message: string } }).failure?.message).not.toContain("Switch to Ask")
  })

  it("driver.start gets unattended: true for a routine or Send later turn, false for a person's", async () => {
    expect((await send({ unattended: true })).driver.started?.unattended).toBe(true)
    _resetForTests()
    expect((await send()).driver.started?.unattended).toBeFalsy()
  })

  it("a Send later turn never reuses a session a person started", async () => {
    const first = await send()
    finished(first.driver)
    await first.done
    const second = await send({ turnId: "u2", unattended: true })
    expect(first.driver.closed).toBe(true)
    expect(drivers).toHaveLength(2)
    expect(second.driver.started?.unattended).toBe(true)
  })

  it("a person's turn never reuses an unattended session", async () => {
    const first = await send({ unattended: true })
    finished(first.driver)
    await first.done
    const second = await send({ turnId: "u2" })
    expect(first.driver.closed).toBe(true)
    expect(drivers).toHaveLength(2)
    expect(second.driver.started?.unattended).toBeFalsy()
  })

  it("a team turn gives the policy its role, and only a planner or checker starts read-only", async () => {
    const seen: Array<string | undefined> = []
    const policy = (async (i: { team?: string }) => (seen.push(i.team), "allow" as const)) as unknown as EngineDeps["policy"]
    const run = async (team: "plan" | "build" | "check") => {
      _resetForTests()
      const r = await sendMessage(REF, user("u1"), { selection: SEL, unattended: false, team }, deps({ policy }))
      if (!r.ok) throw new Error(r.message)
      return drivers[drivers.length - 1]
    }
    const b = await run("build")
    b.emit(ask("r1", "edit", ["/c/notes/a.md"]))
    await until(() => seen.length === 1)
    expect(seen[0]).toBe("build")
    expect(b.started?.readOnly).toBeUndefined()
    expect((await run("check")).started?.readOnly).toBe(true)
    expect((await run("plan")).started?.readOnly).toBe(true)
  })

  it("endSession closes the driver and clears the live snapshot", async () => {
    const { driver } = await send()
    expect(liveSnapshot(REF)).not.toBeNull()
    await endSession(REF)
    expect(driver.closed).toBe(true)
    expect(liveSnapshot(REF)).toBeNull()
  })

  it("a chat that was set up starts its agent with its focus and standing instruction (the real setup)", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "alacran-setup-seed-"))
    try {
      await appendTurn(REF, user("00000001-2222-4333-8444-555555555555"), { dataDir: dir })
      await setChatProfile(REF, { title: "Dinner desk", focus: { kind: "department", id: "finances" }, instruction: "Answer in two lines." }, { dataDir: dir })
      const { driver } = await send({ d: deps({ setup: undefined, dataDir: dir, runTmpDir: path.join(dir, "run"), agents: async () => [{ id: "acme", name: "Acme", rootPath: path.join(dir, "co"), kind: "command-set" } as never], sharedKnowledge: async () => "" }) })
      expect(driver.started?.system).toContain('They call it "Dinner desk"')
      expect(driver.started?.system).toContain("Finances (records/finances/)")
      expect(driver.started?.system).toContain('"Answer in two lines."')
      finished(driver)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  describe("a chat with its own copy of the files (the real setup)", () => {
    let dir: string
    const real = (over: Partial<EngineDeps> = {}) => deps({ setup: undefined, dataDir: dir, runTmpDir: path.join(dir, "run"), agents: async () => [{ id: "acme", name: "Acme", rootPath: path.join(dir, "co"), kind: "command-set" } as never], sharedKnowledge: async () => "", ...over })
    beforeEach(async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), "alacran-own-copy-"))
      await mkdir(path.join(dir, "co"))
      await writeOwnCopy(REF, { v: 1, id: "0a1b2c3d", gitDir: "/repo/.git/worktrees/x", baseSha: "a".repeat(40) }, { dataDir: dir })
    })
    afterEach(() => rm(dir, { recursive: true, force: true }))

    it("its agent runs in the copy, is told so, and is held to the copy and the company's memory", async () => {
      const folder = copyFolder(REF, "0a1b2c3d", { dataDir: dir })
      await mkdir(folder, { recursive: true })
      await writeFile(path.join(folder, ".git"), "gitdir: x")
      const asked: PolicyInput[] = []
      const { driver } = await send({ d: real({ policy: async (i) => (asked.push(i), "allow" as const) }) })
      expect(driver.started?.cwd).toBe(folder)
      expect(driver.started?.system).toContain(`own copy of the company's files, at ${folder}`)
      driver.emit(ask("r1", "edit", ["notes.md"]))
      await until(() => asked.length === 1)
      expect(asked[0].root).toBe(await realpath(folder))
      expect(asked[0].memoryDir).toContain((await realpath(path.join(dir, "co"))).replace(/[^a-zA-Z0-9]/g, "-"))
      finished(driver)
    })

    it("a copy whose folder is gone fails the answer, and never starts in the company's folder", async () => {
      const r = await sendMessage(REF, user("u1"), { selection: SEL, unattended: false }, real())
      if (!r.ok) throw new Error(r.message)
      const answer = await r.done
      expect(answer.status).toBe("failed")
      expect(JSON.stringify(answer.failure)).toContain("own copy")
      expect(drivers.every((d) => d.started === null)).toBe(true)
    })
  })

  it("refreshSession closes an idle session now, and lets a live answer finish before the next message reseeds", async () => {
    const first = await send()
    await refreshSession(REF)
    expect(first.driver.closed).toBe(false)
    finished(first.driver)
    expect((await first.done).status).toBe("finished")
    const second = await send({ turnId: "u2" })
    expect(first.driver.closed).toBe(true)
    expect(second.driver.sent[0]).toMatch(/^SEED:/)
    finished(second.driver)
    await second.done
    await refreshSession(REF)
    expect(second.driver.closed).toBe(true)
    await refreshSession(REF)
  })

  it("refreshCompany starts every chat of that company afresh, and no other company's", async () => {
    const other = { companyId: "beta", chatId: REF.chatId }
    const mine = await send()
    const theirs = await send({ ref: other })
    for (const chat of [mine, theirs]) finished(chat.driver)
    await Promise.all([mine.done, theirs.done])
    await refreshCompany(REF.companyId)
    expect(mine.driver.closed).toBe(true)
    expect(theirs.driver.closed).toBe(false)
  })

  // Owner, 2026-12-25: "make sure chats are able to see connected apps in apps".
  describe("the apps connected on the Apps page (the real setup)", () => {
    let dir: string
    const real = (over: Partial<EngineDeps> = {}) =>
      deps({
        setup: undefined, dataDir: dir, runTmpDir: path.join(dir, "run"), sharedKnowledge: async () => "",
        agents: async () => [{ id: "acme", name: "Acme", rootPath: path.join(dir, "co"), kind: "command-set" } as never],
        connectedApps: async () => ({ apps: [{ id: "github", label: "GitHub" }] }),
        waitingTools: async () => ["Canva"],
        ...over,
      })
    beforeEach(async () => void (dir = await mkdtemp(path.join(os.tmpdir(), "alacran-apps-"))))
    afterEach(() => rm(dir, { recursive: true, force: true }))

    it("a chat is told what is connected, and what is only waiting to be switched on", async () => {
      const { driver } = await send({ d: real() })
      expect(driver.started?.system).toContain("- GitHub: the `gh` command")
      expect(driver.started?.system).toContain("not switched on for you: Canva")
      finished(driver)
    })

    it("a routine, Send later or a team's turn asks for none and is told of none", async () => {
      const connectedApps = vi.fn(async () => ({ apps: [{ id: "github" as const, label: "GitHub" }] }))
      const waitingTools = vi.fn(async () => ["Canva"])
      const routine = await send({ unattended: true, d: real({ connectedApps, waitingTools }) })
      const team = await sendMessage({ ...REF, chatId: randomUUID() }, user("u2"), { selection: SEL, unattended: false, team: "build" }, real({ connectedApps, waitingTools }))
      expect(team.ok).toBe(true)
      for (const d of drivers) {
        expect(d.started?.system).not.toContain("`gh`")
        expect(d.started?.system).not.toContain("Canva")
      }
      expect(connectedApps).not.toHaveBeenCalled()
      expect(waitingTools).not.toHaveBeenCalled()
      for (const d of drivers) finished(d)
      await routine.done
    })

    // Owner, 2026-12-31: "users can make the ai do anything on request".
    it("an app switched on for the company can act in a chat; a routine's and a team's session still only read", async () => {
      const canva: ConnectedTool = { id: "mcp:canva", kind: "mcp", name: "canva", label: "Canva", url: "https://mcp.canva.com/mcp", readTools: [] }
      const over = { readSettings: async () => ({ tools: ["mcp:canva"], routines: [] }), listTools: async () => [canva] }
      const chat = await send({ d: real(over) })
      expect(chat.driver.started?.mcp?.tools).toEqual([])
      expect(JSON.parse(await readFile(chat.driver.started!.mcp!.configPath, "utf-8")).mcpServers).toHaveProperty("canva")
      expect(chat.driver.started?.system).toContain("Asking for it is their OK")
      expect(chat.driver.started?.system).not.toContain('"kind":"tool_call"')
      finished(chat.driver)
      await chat.done
      const routine = await send({ unattended: true, turnId: "u2", d: real(over) })
      const team = await sendMessage({ ...REF, chatId: randomUUID() }, user("u3"), { selection: SEL, unattended: false, team: "build" }, real(over))
      expect(team.ok).toBe(true)
      for (const d of drivers.filter((x) => x !== chat.driver)) {
        expect(d.started?.mcp).toBeUndefined()
        expect(d.started?.system).not.toContain("Asking for it is their OK")
        expect(d.started?.system).toContain('"kind":"tool_call"')
        finished(d)
      }
      await routine.done
    })

    it("a check that fails doesn't stop the chat", async () => {
      const { driver } = await send({ d: real({ connectedApps: async () => Promise.reject(new Error("no")), waitingTools: async () => Promise.reject(new Error("no")) }) })
      expect(driver.started?.system).toContain("isn't named in this message")
      finished(driver)
    })
  })

  it("a team session is not reused for a message with no team", async () => {
    const r = await sendMessage(REF, user("u1"), { selection: SEL, unattended: false, team: "build" }, deps())
    if (!r.ok) throw new Error(r.message)
    const first = drivers[0]
    finished(first)
    await r.done
    await send({ turnId: "u2" })
    expect(first.closed).toBe(true)
    expect(drivers).toHaveLength(2)
  })

  it("same kind, same selection: reused as before", async () => {
    const first = await send()
    finished(first.driver)
    await first.done
    await send({ turnId: "u2" })
    expect(drivers).toHaveLength(1)
  })

  it("a changed selection closes the session and the next message reseeds", async () => {
    const first = await send()
    finished(first.driver)
    await first.done
    const second = await send({ turnId: "u2", selection: { ...SEL, model: "sonnet" } })
    expect(first.driver.closed).toBe(true)
    expect(second.driver.sent).toEqual(["SEED:Tidy the notes"])
    // Same selection: the same session, and the plain message.
    finished(second.driver)
    await second.done
    const third = await sendMessage(REF, user("u3", "And again"), { selection: { ...SEL, model: "sonnet" } , unattended: false }, deps())
    expect(third.ok).toBe(true)
    expect(second.driver.sent).toEqual(["SEED:Tidy the notes", "And again"])
  })

  it("subscribe mid-answer gets a snapshot with text, steps and pending cards", async () => {
    const { events } = listen()
    const { driver } = await send()
    driver.emit({ type: "text", delta: "Hel" })
    driver.emit({ type: "step", step: step("s-r1", "edit") })
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    await until(() => events.some((e) => e.type === "card"))
    const late: ChatEvent[] = []
    subscribe(REF, (e) => late.push(e))
    expect(late).toEqual([
      {
        type: "snapshot",
        live: { turn: expect.objectContaining({ id: "u1", text: "Tidy the notes" }), turnId: "u1", text: "Hel", steps: [step("s-r1", "edit")], cards: [expect.objectContaining({ requestId: "r1", outcome: "pending" })], agentId: "claude-code", model: "opus", effort: "high", activity: "waiting", startedAt: "2026-12-03T10:00:00.000Z" },
      },
    ])
    const idle: ChatEvent[] = []
    subscribe({ companyId: "acme", chatId: CHAT(7) }, (e) => idle.push(e))
    expect(idle).toEqual([{ type: "snapshot", live: null }])
  })

  describe("live activity", () => {
    const activities = (events: ChatEvent[]) => events.flatMap((e) => (e.type === "activity" ? [e.activity] : []))
    const snap = () => {
      const late: ChatEvent[] = []
      subscribe(REF, (e) => late.push(e))
      return (late[0] as Extract<ChatEvent, { type: "snapshot" }>).live!
    }

    it("activity starts as thinking", async () => {
      await send()
      expect(snap().activity).toBe("thinking")
    })

    it("thinking becomes writing on the first text", async () => {
      const { events } = listen()
      const { driver } = await send()
      driver.emit({ type: "thinking" })
      driver.emit({ type: "text", delta: "Hi" })
      expect(activities(events)).toEqual(["writing"])
      expect(snap().activity).toBe("writing")
    })

    it("step while a step is running, back to writing on the next text", async () => {
      const { events } = listen()
      const { driver } = await send()
      driver.emit({ type: "text", delta: "Hi" })
      driver.emit({ type: "step", step: step("a", "read") })
      expect(snap().activity).toBe("step")
      driver.emit({ type: "step", step: step("a", "read", "done") })
      expect(snap().activity).toBe("step")
      driver.emit({ type: "text", delta: " there" })
      expect(snap().activity).toBe("writing")
      expect(activities(events)).toEqual(["writing", "step", "writing"])
    })

    it("waiting while a permission card is pending, cleared when answered", async () => {
      const { events } = listen()
      const { driver } = await send()
      driver.emit({ type: "text", delta: "Hi" })
      driver.emit({ type: "step", step: step("s-r1", "edit") })
      driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
      await until(() => events.some((e) => e.type === "card"))
      expect(snap().activity).toBe("waiting")
      expect(answerPermission(REF, "r1", true)).toEqual({ ok: true })
      expect(snap().activity).toBe("step")
      expect(activities(events)).toEqual(["writing", "step", "waiting", "step"])
    })

    it("an activity event is emitted only when the value changes", async () => {
      const { events } = listen()
      const { driver } = await send()
      driver.emit({ type: "thinking" })
      driver.emit({ type: "text", delta: "a" })
      driver.emit({ type: "text", delta: "b" })
      driver.emit({ type: "thinking" })
      driver.emit({ type: "thinking" })
      expect(activities(events)).toEqual(["writing", "thinking"])
    })

    it("the snapshot carries activity and startedAt", async () => {
      await send()
      expect(snap()).toMatchObject({ activity: "thinking", startedAt: "2026-12-03T10:00:00.000Z" })
    })
  })

  it("the saved answer keeps when it started, so Worked for measures the work and not the save", async () => {
    const { driver, done } = await send()
    finished(driver, "Done.")
    expect(await done).toMatchObject({ status: "finished", startedAt: "2026-12-03T10:00:00.000Z" })
  })

  it("unsubscribing every listener does not stop the answer", async () => {
    const { off } = listen()
    const { driver, done } = await send()
    off()
    expect(driver.stops).toBe(0)
    finished(driver, "Still here.")
    expect(await done).toMatchObject({ status: "finished", text: "Still here." })
    expect(answers()).toHaveLength(1)
  })

  it("stopAnswer stops the driver and saves the turn as stopped", async () => {
    const { driver, done } = await send()
    driver.emit({ type: "text", delta: "partial" })
    stopAnswer(REF)
    expect(driver.stops).toBe(1)
    driver.emit({ type: "done", stop: "stopped" })
    expect(await done).toMatchObject({ status: "stopped", text: "partial", level: "ask", model: "opus", effort: "high" })
    expect(driver.closed).toBe(false)
  })

  it("a gate block becomes a pending gate card on the saved turn", async () => {
    const { driver, done } = await send()
    finished(driver, 'Drafted.\n<gate>\n{"row":"publication","title":"Email Ama","draft":"Hi Ama","next":"Send it"}\n</gate>')
    const answer = await done
    expect(answer.text).toBe("Drafted.")
    expect(answer.cards).toEqual([{ kind: "gate", id: expect.any(String), row: "publication", title: "Email Ama", draft: "Hi Ama", next: "Send it", outcome: "pending" }])
    expect(JSON.stringify(answer)).not.toContain("<gate>")
  })

  it("an answer with a break between two runs of text is saved with one break and no sentinel in text", async () => {
    const { driver, done } = await send()
    driver.emit({ type: "text", delta: "First." })
    driver.emit({ type: "break" })
    driver.emit({ type: "text", delta: "Second." })
    driver.emit({ type: "done", stop: "finished", usage: [] })
    const answer = await done
    expect(answer.text).not.toContain(CARD_BREAK)
    expect(answer.breaks).toEqual([8])
    expect(cardsOf(answer)).toEqual(["First.", "Second."])
  })

  it("the live text event carries the sentinel", async () => {
    const { events } = listen()
    const { driver, done } = await send()
    driver.emit({ type: "text", delta: "First." })
    driver.emit({ type: "break" })
    driver.emit({ type: "break" })
    driver.emit({ type: "text", delta: "Second." })
    const texts = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text)
    expect(texts[texts.length - 1]).toBe(`First.${CARD_BREAK}Second.`)
    driver.emit({ type: "done", stop: "finished", usage: [] })
    await done
  })

  it("a gate block and a card block before the break do not shift the break", async () => {
    const { driver, done } = await send()
    driver.emit({ type: "text", delta: 'One.\n<gate>\n{"row":"publication","title":"T","draft":"D","next":"N"}\n</gate>\n' })
    driver.emit({ type: "break" })
    driver.emit({ type: "text", delta: "Two." })
    driver.emit({ type: "done", stop: "finished", usage: [] })
    const answer = await done
    expect(cardsOf(answer)).toEqual(["One.", "Two."])
  })

  it("settleGate approve sends the approval message as the next turn; not-now sends nothing", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-sessions-"))
    try {
      const d = deps({ dataDir, agents: async () => [{ id: "acme", name: "Acme", rootPath: "/c", kind: "command-set" } as never], catalogs: async () => [], answerLocally: async () => null })
      const gate = (id: string, title: string) => ({ kind: "gate" as const, id, row: "publication" as const, title, draft: "Hi", next: "Send", outcome: "pending" as const })
      saved.push(user("u1"), { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Drafted.", sources: [], cards: [gate("g1", "Email Ama"), gate("g2", "Post it")], executorId: "claude-code", at: "t" })
      expect(await settleGate(REF, "g2", false, d)).toEqual({ ok: true })
      expect(drivers).toHaveLength(0)
      expect(await settleGate(REF, "g2", true, d)).toEqual({ ok: false, status: 409 })
      expect(await settleGate(REF, "nope", true, d)).toEqual({ ok: false, status: 404 })
      expect(await settleGate(REF, "g1", true, d)).toEqual({ ok: true })
      await until(() => drivers.length === 1 && drivers[0].sent.length === 1)
      expect(drivers[0].sent[0]).toBe('SEED:Approved: the card "Email Ama". Go ahead with what you said happens next.')
      const latest = answers().filter((a) => a.id === "a1").pop()!
      expect(latest.cards.map((c) => (c as { outcome: string }).outcome)).toEqual(["approved", "not-now"])
      expect(saved.filter((t) => t.role === "user").pop()).toMatchObject({ text: 'Approved: the card "Email Ama". Go ahead with what you said happens next.' })
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })

  // Both with the app's real quick answer: a stub in its place is how these went unnoticed (owner, 2026-12-30).
  describe("the word approve", () => {
    let dataDir: string
    beforeEach(async () => void (dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-approve-"))))
    afterEach(() => rm(dataDir, { recursive: true, force: true }))
    const d = () => deps({ dataDir, agents: async () => [{ id: "acme", name: "Acme", rootPath: "/c", kind: "command-set" } as never], catalogs: async () => [], readPersona: async () => null })
    const drafted = (outcome: "pending" | "approved" = "pending"): AssistantTurn => ({
      v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Drafted.", sources: [], executorId: "claude-code", at: "t",
      cards: [{ kind: "gate", id: "g1", row: "publication", title: "Push to GitHub", draft: "Hi", next: "Push", outcome }],
    })
    const say = async (text: string) => {
      const r = await startChat({ ...REF, turnId: randomUUID(), text }, d())
      if (!r.ok) throw new Error(r.message)
      return r.done
    }

    it("typed, it reaches the AI", async () => {
      void say("yes i approve. dont use the dev team.")
      await until(() => drivers.length === 1 && drivers[0].sent.length === 1)
      expect(drivers[0].sent[0]).toBe("SEED:yes i approve. dont use the dev team.")
    })

    it("pressed on a card with a short title, it reaches the AI", async () => {
      saved.push(user("u1"), drafted())
      expect(await settleGate(REF, "g1", true, d())).toEqual({ ok: true })
      await until(() => drivers.length === 1 && drivers[0].sent.length === 1)
      expect(drivers[0].sent[0]).toBe('SEED:Approved: the card "Push to GitHub". Go ahead with what you said happens next.')
    })

    it("asked what is waiting, the app counts this chat's open card and another chat's red dot, with no AI", async () => {
      const other = { companyId: "acme", chatId: CHAT(7) }
      await appendTurn(other, user("u9"), { dataDir })
      await markChatAsking(other, "approval", { dataDir })
      saved.push(user("u1"), drafted())
      expect((await say("What's waiting for my OK?")).text).toBe("1 card in this chat is waiting for your OK.\n\n1 other chat needs you. Look for the red dot beside its name.")
      expect(drivers).toHaveLength(0)
    })

    it("a card already decided isn't counted, though its first record still says pending", async () => {
      saved.push(user("u1"), drafted(), drafted("approved"))
      expect((await say("What's waiting for my OK?")).text).toBe("Nothing is waiting for your OK.")
    })
  })

  it("a fact proposed after a command ran is labelled outside", async () => {
    const { events } = listen()
    const { driver, done } = await send()
    driver.emit({ type: "step", step: step("s-r1", "command") })
    driver.emit(ask("r1", "command", []))
    await until(() => events.some((e) => e.type === "card"))
    answerPermission(REF, "r1", true)
    driver.emit({ type: "step", step: step("s-r1", "command", "done") })
    finished(driver, '<fact_proposal>{"field":"x","value":"y","reason":"z"}</fact_proposal>')
    const answer = await done
    expect(cards).toHaveBeenCalledWith(expect.objectContaining({ outside: true }), expect.anything())
    expect(answer.tainted).toBe(true)
  })

  it("reading one of the company's other chats taints the session; reading a company file doesn't", async () => {
    const policy = vi.fn(async (_input: PolicyInput) => "allow" as const)
    const { driver, done } = await send({ d: deps({ dataDir: "/data/chats", policy }) })
    driver.emit({ type: "step", step: { ...step("s-1", "read", "done"), target: "/c/notes/plan.md" } })
    driver.emit(ask("r1", "read", ["/c/notes/x.md"]))
    await until(() => policy.mock.calls.length === 1)
    expect(policy.mock.calls[0][0]).toMatchObject({ tainted: false, chatsDir: "/data/chats/acme/assistant" })
    driver.emit({ type: "step", step: { ...step("s-2", "read", "done"), target: "/data/chats/acme/assistant/b.jsonl" } })
    driver.emit(ask("r2", "read", ["/c/notes/y.md"]))
    await until(() => policy.mock.calls.length === 2)
    expect(policy.mock.calls[1][0]).toMatchObject({ tainted: true })
    finished(driver)
    expect((await done).tainted).toBe(true)
  })

  it("a tainted seed taints the session from its first message", async () => {
    seedTainted = true
    const { driver, done } = await send()
    finished(driver, "Hi")
    await done
    expect(cards).toHaveBeenCalledWith(expect.objectContaining({ outside: true }), expect.anything())
  })

  it("closing a session removes its MCP config and revokes its relay pass", async () => {
    const first = await send()
    finished(first.driver)
    await first.done
    expect(closes).toBe(0)
    idleTimer().fire()
    await until(() => closes === 1)
    expect(first.driver.closed).toBe(true)
    // A crash closes it too.
    const second = await send({ turnId: "u2" })
    second.driver.emit({ type: "done", stop: "failed", error: "boom", exited: true })
    await second.done
    await until(() => closes === 2)
  })

  it("an empty finished answer with no steps is a failure; one that only took steps is not", async () => {
    const first = await send()
    first.driver.emit({ type: "done", stop: "finished", usage: [] })
    expect(await first.done).toMatchObject({ status: "failed" })
    const second = await send({ turnId: "u2" })
    second.driver.emit({ type: "step", step: step("s1", "edit", "done") })
    second.driver.emit({ type: "done", stop: "finished", usage: [] })
    expect(await second.done).toMatchObject({ status: "finished", steps: [expect.objectContaining({ id: "s1" })] })
  })
})

// Carried from the one-shot chat's tests: the reading is kept per AI, failed answers included.
describe("the usage reading is recorded from the answer's own events", () => {
  const rateLimit = (status: string) => ({ type: "rate_limit_event", rate_limit_info: { status, rateLimitType: "five_hour", utilization: 0.4, resetsAt: 1_900_000_000 } })
  let dataDir: string
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-engine-usage-"))
  })
  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it("a Claude Code answer's rate_limit_event lands in ai-limits.json", async () => {
    const { driver, done } = await send({ d: deps({ dataDir }) })
    driver.emit({ type: "text", delta: "Hello." })
    driver.emit({ type: "done", stop: "finished", usage: [rateLimit("allowed")] })
    await done
    expect(await readAiLimits("claude-code", { dataDir })).toEqual([
      { type: "five_hour", at: "2026-12-03T10:00:00.000Z", status: "allowed", utilization: 0.4, resetsAt: new Date(1_900_000_000_000).toISOString() },
    ])
  })

  it("a failed answer's reading is kept too", async () => {
    const { driver, done } = await send({ d: deps({ dataDir }) })
    driver.emit({ type: "done", stop: "failed", error: "boom", usage: [rateLimit("rejected")], exited: true })
    expect((await done).status).toBe("failed")
    expect((await readAiLimits("claude-code", { dataDir }))[0]).toMatchObject({ status: "rejected" })
  })

  it("an answer with no reading writes nothing", async () => {
    const { driver, done } = await send({ d: deps({ dataDir }) })
    finished(driver)
    await done
    expect(await readAiLimits("claude-code", { dataDir })).toEqual([])
  })
})

describe("what the sidebar says a chat is doing", () => {
  let dataDir: string
  beforeEach(async () => void (dataDir = await mkdtemp(path.join(os.tmpdir(), "chat-marks-"))))
  afterEach(() => rm(dataDir, { recursive: true, force: true }))
  const KEY = `acme/${REF.chatId}`
  const d = () => deps({ dataDir, agents: async () => [{ id: "acme", name: "Acme", rootPath: "/c", kind: "command-set" } as never], answerLocally: async () => null, readPersona: async () => null, catalogs: async () => [] })
  const asks = () => readFile(chatAskingFile(REF, { dataDir }), "utf-8").catch(() => null)
  async function start(text = "Hello") {
    const before = drivers.reduce((n, x) => n + x.sent.length, 0)
    const r = await startChat({ ...REF, turnId: randomUUID(), text }, d())
    if (!r.ok) throw new Error(r.message)
    await until(() => drivers.reduce((n, x) => n + x.sent.length, 0) > before)
    return { r, driver: drivers[drivers.length - 1] }
  }
  const GATE = 'Drafted.\n<gate>\n{"row":"publication","title":"Email Ama","draft":"Hi Ama","next":"Send it"}\n</gate>'

  it("working from the moment the message is sent until its answer is saved", async () => {
    expect(liveStates().size).toBe(0)
    const { r, driver } = await start()
    expect(liveStates().get(KEY)).toBe("working")
    finished(driver)
    await r.done
    expect(liveStates().size).toBe(0)
    expect(await asks()).toBeNull()
  })

  it("asking while a card waits for Allow, and working again once it is answered", async () => {
    const { driver } = await start()
    driver.emit(ask("r1", "edit", ["/c/notes/plan.md"]))
    await until(() => liveStates().get(KEY) === "asking")
    answerPermission(REF, "r1", true)
    expect(liveStates().get(KEY)).toBe("working")
  })

  it("an answer that ends in a question is remembered when nobody has the chat open", async () => {
    const { r, driver } = await start()
    finished(driver, "Drafted it. Want me to send it?")
    await r.done
    expect(await asks()).toBe("question")
  })

  it("not when the chat is open on screen: the person is reading it", async () => {
    listen()
    const { r, driver } = await start()
    finished(driver, "Drafted it. Want me to send it?")
    await r.done
    expect(await asks()).toBeNull()
  })

  it("a card waiting for Approve is remembered even with the chat open: looking doesn't decide it", async () => {
    listen()
    const { r, driver } = await start()
    finished(driver, GATE)
    await r.done
    expect(await asks()).toBe("approval")
  })

  it("the next message answers it", async () => {
    await markChatAsking(REF, "approval", { dataDir })
    await start("No, leave it")
    expect(await asks()).toBeNull()
  })

  it("Not now on the last waiting card clears it; one of two does not", async () => {
    const gate = (id: string) => ({ kind: "gate" as const, id, row: "publication" as const, title: id, draft: "Hi", next: "Send", outcome: "pending" as const })
    saved.push(user("u1"), { v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Drafted.", sources: [], cards: [gate("g1"), gate("g2")], executorId: "claude-code", at: "t" })
    await markChatAsking(REF, "approval", { dataDir })
    await settleGate(REF, "g1", false, d())
    expect(await asks()).toBe("approval")
    await settleGate(REF, "g2", false, d())
    expect(await asks()).toBeNull()
  })

  it("a chat whose team is building is working, and asking while the team waits for the person", () => {
    const ctl = { companyId: "acme", chatId: REF.chatId, running: true, stopRequested: false, owesFinish: false }
    teamRegistry().controllers.set("run-1", ctl)
    try {
      expect(liveStates().get(KEY)).toBe("working")
      ctl.running = false
      expect(liveStates().get(KEY)).toBe("asking")
    } finally {
      teamRegistry().controllers.delete("run-1")
    }
  })

  it("a team's hidden chat is never listed, and its card marks the chat the team was started in", async () => {
    const hidden = { companyId: "acme", chatId: CHAT(9) }
    const r = await sendMessage(hidden, user("u9"), { selection: SEL, unattended: false, team: "build" }, deps({ policy: async () => "card" }))
    if (!r.ok) throw new Error(r.message)
    teamRegistry().controllers.set("run-1", { companyId: "acme", chatId: REF.chatId, running: true, stopRequested: false, owesFinish: false, activeChatId: hidden.chatId })
    try {
      drivers[0].emit(ask("r1", "edit", ["/c/notes/plan.md"]))
      await until(() => liveStates().get(KEY) === "asking")
      expect([...liveStates().keys()]).toEqual([KEY])
    } finally {
      teamRegistry().controllers.delete("run-1")
    }
  })
})

describe("reference lines in the prompt", () => {
  const A1 = "aaaaaaaa-2222-4333-8444-555555555551"
  const U1 = "bbbbbbbb-2222-4333-8444-555555555551"
  const U2 = "bbbbbbbb-2222-4333-8444-555555555552"
  const U3 = "bbbbbbbb-2222-4333-8444-555555555553"
  const REFC = { companyId: "acme", chatId: CHAT(1) }
  let dataDir: string
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "refs-"))
    const seeded: ChatTurn[] = [
      { v: 1, id: U1, role: "user", text: "How do we price?", at: "2026-12-03T09:00:00Z" },
      { v: 1, id: A1, role: "assistant", replyTo: U1, status: "finished", text: "Charge 10.\n\nOr 12.", breaks: [11], sources: [], cards: [], executorId: "claude-code", at: "2026-12-03T09:00:05Z" },
    ]
    saved.push(...seeded)
    // The meta file validates card ids against the chat's own file on disk.
    for (const t of seeded) await appendTurn(REFC, t, { dataDir })
  })
  afterEach(() => rm(dataDir, { recursive: true, force: true }))
  const d = () =>
    deps({
      dataDir,
      agents: async () => [{ id: "acme", name: "Acme", rootPath: "/c", kind: "command-set" } as never],
      answerLocally: async () => null,
      readPersona: async () => null,
      catalogs: async () => [],
    })
  async function chat(turnId: string, text: string, extra: { replyTo?: unknown } = {}) {
    const sentCount = () => drivers.reduce((n, x) => n + x.sent.length, 0)
    const before = sentCount()
    const r = await startChat({ companyId: "acme", chatId: REFC.chatId, turnId, text, ...extra }, d())
    if (!r.ok) throw new Error(r.message)
    await until(() => sentCount() > before)
    const driver = drivers[drivers.length - 1]
    return { r, driver }
  }
  const finish = async (r: { done: Promise<AssistantTurn> }, driver: FakeDriver) => {
    finished(driver)
    await r.done
  }
  // A script opens many chats in the same instant: a place is held when it is checked, or each sees all the others and gives up.
  it("thirteen chats started at the same instant: twelve work, and the last is refused before its message is saved", async () => {
    const id = (i: number) => ({ companyId: "acme", chatId: CHAT(100 + i) })
    const starts = await Promise.all(Array.from({ length: MAX_WORKING + 1 }, (_, i) => startChat({ ...id(i), turnId: randomUUID(), text: `task ${i}` }, d())))
    const refused = starts.filter((r) => !r.ok)
    expect(refused).toEqual([{ ok: false, status: 429, message: FULL_MESSAGE }])
    await until(() => drivers.length === MAX_WORKING && drivers.every((x) => x.sent.length === 1))
    const last = id(starts.findIndex((r) => !r.ok))
    expect(hasRoom(last)).toBe(false)
    drivers.forEach((x) => finished(x))
    const answers = await Promise.all(starts.map((r) => (r.ok ? r.done : null)))
    expect(answers.filter((x) => x?.status === "finished")).toHaveLength(MAX_WORKING)
    expect(hasRoom(last)).toBe(true)
  })
  it("a refused message gives its place back", async () => {
    for (let i = 0; i <= MAX_WORKING; i++) expect(await startChat({ companyId: "acme", chatId: CHAT(200 + i), turnId: randomUUID(), text: "Summarize", request: "compact" }, { ...d(), readTurns: async () => [] })).toMatchObject({ ok: false, status: 400 })
    expect(hasRoom(REFC)).toBe(true)
    for (let i = 0; i <= MAX_WORKING; i++) await expect(startChat({ companyId: "acme", chatId: CHAT(300 + i), turnId: randomUUID(), text: "hi" }, { ...d(), appendTurn: async () => Promise.reject(new Error("disk full")) })).resolves.toMatchObject({ ok: false, status: 500 })
    expect(hasRoom(REFC)).toBe(true)
  })
  it("the summary run starts unattended", async () => {
    const r = await startChat({ companyId: "acme", chatId: REFC.chatId, turnId: U3, text: "Summarize", request: "compact" }, d())
    if (!r.ok) throw new Error(r.message)
    await until(() => drivers.length === 1 && drivers[0].started !== null)
    expect(drivers[0].started?.unattended).toBe(true)
    expect(drivers[0].started?.noTools).toBe(true)
  })
  it("reactedSince is read once and cleared; a removed reaction is not reported", async () => {
    await toggleReaction(REFC, `${A1}#1`, "👍", { dataDir })
    await toggleReaction(REFC, `${A1}#0`, "🎉", { dataDir })
    await toggleReaction(REFC, `${A1}#0`, "🎉", { dataDir })
    const first = await chat(U2, "next")
    const text1 = first.driver.sent.join("\n")
    expect(text1).toContain("(The person reacted 👍 to part 2 of your answer at ")
    expect(text1).not.toContain("🎉")
    await finish(first.r, first.driver)
    const second = await chat(U3, "again")
    expect(second.driver.sent.at(-1)).toBe("again")
  })
  it("the reply reference precedes the person's text and turn.text is saved unchanged", async () => {
    const { r, driver } = await chat(U2, "Make it 12", { replyTo: `${A1}#0` })
    const sent = driver.sent.join("\n")
    expect(sent.indexOf("(The person is replying to part 1 of")).toBeGreaterThan(-1)
    expect(sent.indexOf("(The person is replying to")).toBeLessThan(sent.indexOf("Make it 12"))
    expect(saved.find((t) => t.id === U2)).toMatchObject({ text: "Make it 12", replyTo: `${A1}#0` })
    await finish(r, driver)
  })
  it("a /command reaches the AI written out, the saved text stays as typed, and no quick answer is tried", async () => {
    const answerLocally = vi.fn(async () => "a quick answer")
    const expandMentions = vi.fn(async (text: string, root: string) => ({ message: `written out: ${text} (${root})`, slash: true }))
    const r = await startChat({ companyId: "acme", chatId: REFC.chatId, turnId: U2, text: "/digest sales" }, { ...d(), answerLocally, expandMentions })
    if (!r.ok) throw new Error(r.message)
    await until(() => drivers.some((x) => x.sent.length > 0))
    const driver = drivers[drivers.length - 1]
    expect(driver.sent.at(-1)).toContain("written out: /digest sales (/c)")
    expect(answerLocally).not.toHaveBeenCalled()
    expect(saved.find((t) => t.id === U2)).toMatchObject({ text: "/digest sales" })
    await finish(r, driver)
  })
  it("a malformed replyTo is ignored, not refused", async () => {
    const { r, driver } = await chat(U2, "hello", { replyTo: "not-a-card" })
    expect(driver.sent.join("\n")).not.toContain("replying")
    expect(saved.find((t) => t.id === U2)).not.toHaveProperty("replyTo")
    await finish(r, driver)
  })
})

describe("isChatTurn and replyTo", () => {
  it("drops a malformed replyTo and keeps the turn", () => {
    const t = { v: 1, id: "u", role: "user", text: "hi", at: "x", replyTo: "nope" }
    expect(isChatTurn(t)).toBe(true)
    expect(t).not.toHaveProperty("replyTo")
    const ok = { v: 1, id: "u", role: "user", text: "hi", at: "x", replyTo: "aaaaaaaa-2222-4333-8444-555555555551#2" }
    expect(isChatTurn(ok) && ok.replyTo).toBe("aaaaaaaa-2222-4333-8444-555555555551#2")
  })
})

describe("final review fixes", () => {
  it("a start-up abandoned before its setup resolved still closes that setup (10)", async () => {
    let resolveSetup!: (s: SessionSetup) => void
    const d = deps({ setup: () => new Promise<SessionSetup>((res) => (resolveSetup = res)) })
    const sending = sendMessage(REF, user("u1"), { selection: SEL, unattended: false }, d)
    await until(() => resolveSetup !== undefined)
    await endSession(REF)
    resolveSetup({ seed: { system: "R", firstMessage: "S", tainted: false }, cwd: "/c", keyPaths: [], agent: { id: "acme", rootPath: "/c", canSave: true }, grants: [], close: async () => void closes++ })
    const r = await sending
    if (!r.ok) throw new Error(r.message)
    await r.done
    await until(() => closes === 1)
    expect(drivers[0].started).toBeNull()
  })

  it("while a team works in the company, a person's chat send is refused before anything is saved or spawned; routines and role turns are not (2a)", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-team-busy-"))
    const off = _registerTeamForTests("acme")
    try {
      const d = deps({ dataDir, agents: async () => [{ id: "acme", name: "Acme", rootPath: "/c", kind: "command-set" } as never], catalogs: async () => [], answerLocally: async () => null })
      expect(await startChat({ companyId: "acme", chatId: CHAT(2), turnId: "dddddddd-2222-4333-8444-555555555551", text: "hello" }, d)).toEqual({ ok: false, status: 409, message: TEAM_WORKING })
      expect(saved).toEqual([])
      expect(drivers).toHaveLength(0)
      // A routine is unattended: it can change no file, so it isn't refused here.
      const routine = await startChat({ companyId: "acme", chatId: CHAT(3), turnId: "dddddddd-2222-4333-8444-555555555552", text: "routine", unattended: true }, d)
      expect(routine.ok).toBe(true)
      // A team role turn goes straight to sendMessage.
      expect((await sendMessage({ companyId: "acme", chatId: CHAT(4) }, user("u9"), { selection: SEL, unattended: false, team: "build" }, d)).ok).toBe(true)
      expect(TEAM_WORKING).toBe("The team is working in this company. Wait for it, or press Stop on its card.")
    } finally {
      off()
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})

// Owner, 2026-12-23: "allow users to queue messages midway while the AI is answering, just like the terminal".
describe("messages queued while an answer is being written", () => {
  const U = (n: number) => `bbbbbbbb-2222-4333-8444-55555555555${n}`
  const Q = { companyId: "acme", chatId: CHAT(5) }
  let dataDir: string
  beforeEach(async () => void (dataDir = await mkdtemp(path.join(os.tmpdir(), "queue-"))))
  afterEach(() => rm(dataDir, { recursive: true, force: true }))
  const d = () =>
    deps({ dataDir, agents: async () => [{ id: "acme", name: "Acme", rootPath: "/c", kind: "command-set" } as never], answerLocally: async () => null, readPersona: async () => null, catalogs: async () => [] })
  const sent = () => drivers.flatMap((x) => x.sent)
  const asked = () => saved.filter((t) => t.role === "user").map((t) => t.text)
  const queues = (events: ChatEvent[]) => events.flatMap((e) => (e.type === "queue" ? [e.items.map((m) => m.text)] : []))
  async function first() {
    const r = await startChat({ ...Q, turnId: U(1), text: "one" }, d())
    if (!r.ok) throw new Error(r.message)
    await until(() => sent().length === 1)
    return r
  }

  it("each goes in order, one per finished answer, in the same session", async () => {
    const { events } = listen(Q)
    await first()
    expect(await queueMessage(Q, { id: U(2), text: " two " }, d())).toMatchObject({ ok: true, items: [{ id: U(2), text: "two" }] })
    await queueMessage(Q, { id: U(3), text: "three" }, d())
    expect(sent()).toHaveLength(1)
    finished(drivers[0])
    await until(() => sent().length === 2)
    expect(sent()[1]).toBe("two")
    finished(drivers[0])
    await until(() => sent().length === 3)
    finished(drivers[0])
    await until(() => answers().length === 3 && queues(events).at(-1)?.length === 0)
    expect(asked()).toEqual(["one", "two", "three"])
    expect(drivers).toHaveLength(1)
    expect(queues(events)).toEqual([["two"], ["two", "three"], ["three"], []])
  })

  it("Stop holds the queue; a page opened later still shows it; Send now sends it", async () => {
    await first()
    await queueMessage(Q, { id: U(2), text: "two" }, d())
    stopAnswer(Q)
    drivers[0].emit({ type: "done", stop: "stopped" } as EngineEvent)
    await until(() => answers().length === 1)
    await new Promise((r) => setTimeout(r, 20))
    expect(asked()).toEqual(["one"])
    const late: ChatEvent[] = []
    subscribe(Q, (e) => late.push(e), { dataDir })
    await until(() => queues(late).length === 1)
    expect(late[0]).toEqual({ type: "snapshot", live: null })
    expect(queues(late)).toEqual([["two"]])
    expect((await sendQueuedNow(Q, U(2), d())).ok).toBe(true)
    await until(() => sent().length === 2)
    expect(asked()).toEqual(["one", "two"])
  })

  it("Send now stops the answer in progress and jumps the line", async () => {
    await first()
    await queueMessage(Q, { id: U(2), text: "two" }, d())
    await queueMessage(Q, { id: U(3), text: "three" }, d())
    await sendQueuedNow(Q, U(3), d())
    expect(drivers[0].stops).toBe(1)
    drivers[0].emit({ type: "done", stop: "stopped" } as EngineEvent)
    await until(() => sent().length === 2)
    expect(asked()).toEqual(["one", "three"])
    expect(await sendQueuedNow(Q, U(3), d())).toMatchObject({ ok: false, status: 404 })
  })

  it("a removed message never goes, one queued after the answer ended goes at once, and nonsense is refused", async () => {
    await first()
    await queueMessage(Q, { id: U(2), text: "two" }, d())
    expect(await unqueueMessage(Q, U(2), d())).toEqual({ ok: true, items: [] })
    finished(drivers[0])
    await until(() => answers().length === 1)
    await queueMessage(Q, { id: U(3), text: "three" }, d())
    await until(() => asked().length === 2)
    expect(asked()).toEqual(["one", "three"])
    for (const bad of [{ id: "x", text: "a" }, { id: U(4), text: "  " }, { id: U(4), text: "a".repeat(1_000_000) }]) expect(await queueMessage(Q, bad, d())).toMatchObject({ ok: false, status: 400 })
    expect(await queueMessage({ ...Q, companyId: "ghost" }, { id: U(4), text: "a" }, d())).toMatchObject({ ok: false, status: 404 })
  })

  it("a page opened before the session is up already sees the message being answered", async () => {
    let release = () => {}
    const slow = { ...d(), setup: () => new Promise<never>((_, no) => (release = () => no(new Error("x")))) }
    const r = await startChat({ ...Q, turnId: U(1), text: "one" }, slow)
    if (!r.ok) throw new Error(r.message)
    const late: ChatEvent[] = []
    subscribe(Q, (e) => late.push(e), { dataDir })
    expect(late[0]).toMatchObject({ type: "snapshot", live: { turnId: U(1), turn: { text: "one" }, activity: "thinking" } })
    await until(() => release.toString().includes("no("))
    release()
    await r.done
  })
})
