import { afterEach, describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Agent } from "@/lib/adapters/types"
import { FULL_MESSAGE, type ChatStart, type startChat } from "@/lib/chat-engine/sessions"
import { listChats, readRecentTurns } from "@/lib/chat/conversation"
import type { AssistantTurn, UserTurn } from "@/lib/chat/thread"
import { ROUTINES_LAST_RUN_FILE, ROUTINES_ON_FILE, setRoutineOnImpl } from "@/lib/assistant/routines"
import { _resetRoutinesForTests, MAX_ROUTINES_AT_ONCE, runDueRoutines, runRoutineNow, type RoutineRunDeps } from "./run"
import { claudeLines, makeHarness, until } from "@/lib/chat/test-chat-harness"
import { DENY_MESSAGE } from "@/lib/chat-engine/policy"

const dirs: string[] = []
const tmp = (p: string) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), p))
  dirs.push(d)
  return d
}
afterEach(() => {
  _resetRoutinesForTests()
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true })
})

// Waits on a deadline, not a count of event-loop turns (a turn count passed
// locally and ran out on a loaded CI runner). The caller's expect still decides.
async function settle(done: () => boolean, ms = 4_000) {
  const end = Date.now() + ms
  while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 2))
}

// Monday 9 Nov 2026, local time. Never the real clock.
const at = (h: number, m: number, day = 9) => new Date(2026, 10, day, h, m)
const MONDAY = at(7, 0).getDay()

type RoutineYaml = { id: string; time?: string; days?: number[]; name?: string }
function setup(routines: RoutineYaml[] = [{ id: "morning" }], opts: { kind?: string; on?: string[] } = {}) {
  const root = tmp("routine-run-co-")
  const dataDir = tmp("routine-run-data-")
  fs.mkdirSync(path.join(root, "definitions", "integrations"), { recursive: true })
  const yaml = routines
    .map((r) => `  - id: ${r.id}\n    name: ${r.name ?? r.id}\n    prompt: Check the ${r.id} numbers\n    time: "${r.time ?? "07:00"}"\n${r.days ? `    days: [${r.days.join(", ")}]\n` : ""}`)
    .join("")
  fs.writeFileSync(path.join(root, "definitions", "integrations", "assistant.yaml"), `routines:\n${yaml}`)
  const on = opts.on ?? routines.map((r) => `acme:${r.id}`)
  fs.writeFileSync(path.join(dataDir, ROUTINES_ON_FILE), JSON.stringify(Object.fromEntries(on.map((k) => [k, true]))))
  const agents = async () => [{ id: "acme", name: "Acme", rootPath: root, kind: opts.kind ?? "command-set" } as Agent]
  return { root, dataDir, agents }
}

const lastRun = (dataDir: string) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, ROUTINES_LAST_RUN_FILE), "utf8"))
  } catch {
    return {}
  }
}

/** A fake answer engine: records each call, what last-run said at that moment, and lets the test end the answer. */
function fakeStart(dataDir: string, result: "finished" | "failed" | "refuse" = "finished") {
  const calls: Array<{ input: Parameters<typeof startChat>[0]; lastRunAtStart: Record<string, unknown>; end: () => void }> = []
  const start = (async (input) => {
    let end = () => {}
    const done = new Promise<AssistantTurn>((r) => {
      end = () => r({ v: 1, id: "a", role: "assistant", replyTo: String(input.turnId), status: result === "failed" ? "failed" : "finished", text: "ok", sources: [], cards: [], executorId: "fake", at: "x" })
    })
    calls.push({ input, lastRunAtStart: lastRun(dataDir), end })
    if (result === "refuse") return { ok: false, status: 409, message: "Busy." } satisfies ChatStart
    return { ok: true, turn: {} as UserTurn, done }
  }) as typeof startChat
  return { start, calls }
}

let n = 0
const ids = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`

function deps(s: ReturnType<typeof setup>, now: Date, start: typeof startChat): RoutineRunDeps {
  return { now: () => now, dataDir: s.dataDir, start, chat: { agents: s.agents }, newId: ids }
}

/** Ends each answer as soon as it starts. */
function autoEnd(f: ReturnType<typeof fakeStart>) {
  const start = (async (...a: Parameters<typeof startChat>) => {
    const r = await f.start(...a)
    f.calls[f.calls.length - 1].end()
    return r
  }) as typeof startChat
  return start
}

describe("runDueRoutines", () => {
  it("runs a due routine once as a new, unread chat, claiming before it starts", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(7, 5), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
    const { input, lastRunAtStart } = f.calls[0]
    // Review Focus 3: the claim is on disk before the answer starts.
    expect(lastRunAtStart["acme:morning"]).toMatchObject({ date: "2026-11-09", outcome: "claimed", chatId: input.chatId })
    // Nobody is there to approve, so the session refuses anything that would ask.
    expect(input).toMatchObject({ companyId: "acme", text: "Check the morning numbers", unattended: true })
    expect(input).not.toHaveProperty("botSlug")
    expect(lastRun(s.dataDir)["acme:morning"]).toEqual({ date: "2026-11-09", chatId: input.chatId, outcome: "done" })
    const chatDeps = { dataDir: path.join(s.dataDir, "chats") }
    const [turn] = await readRecentTurns({ companyId: "acme", chatId: String(input.chatId) }, {}, chatDeps)
    expect(turn).toMatchObject({ role: "user", id: input.turnId, text: "Check the morning numbers", routine: { id: "morning", name: "morning" } })
    expect(await listChats("acme", chatDeps)).toEqual([{ chatId: input.chatId, title: "morning", updatedAt: expect.any(String), unread: true }])
    expect(fs.existsSync(path.join(chatDeps.dataDir, "acme", "assistant", `${input.chatId}.jsonl`))).toBe(true)
    // Already ran today.
    await runDueRoutines(deps(s, at(7, 6), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
  })

  it("an overlapping tick while one is running (a slow answer) runs nothing", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir)
    const first = runDueRoutines(deps(s, at(7, 1), f.start))
    await settle(() => f.calls.length > 0)
    expect(f.calls).toHaveLength(1)
    await runDueRoutines(deps(s, at(7, 2), f.start))
    expect(f.calls).toHaveLength(1)
    expect((await runRoutineNow("acme", "morning", deps(s, at(7, 2), f.start))).ok).toBe(false)
    f.calls[0].end()
    await first
    // Lock released, and today's stamp still stops a second run.
    await runDueRoutines(deps(s, at(7, 3), f.start))
    expect(f.calls).toHaveLength(1)
  })

  it("Review Focus 2: closed at 07:00 and opened at 07:05 runs it; opened at 13:00 marks it missed", async () => {
    const late = setup()
    const f = fakeStart(late.dataDir)
    await runDueRoutines(deps(late, at(13, 0), autoEnd(f)))
    expect(f.calls).toHaveLength(0)
    expect(lastRun(late.dataDir)["acme:morning"]).toEqual({ date: "2026-11-09", outcome: "missed" })
    await runDueRoutines(deps(late, at(13, 1), autoEnd(f)))
    expect(f.calls).toHaveLength(0)
    const edge = setup()
    const g = fakeStart(edge.dataDir)
    await runDueRoutines(deps(edge, at(10, 0), autoEnd(g)))
    expect(g.calls).toHaveLength(1)
  })

  it("does nothing before its time, on another day, or while paused", async () => {
    const s = setup([{ id: "morning" }, { id: "weekend", days: [(MONDAY + 1) % 7] }, { id: "off" }], { on: ["acme:morning", "acme:weekend"] })
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(6, 59), autoEnd(f)))
    expect(f.calls).toHaveLength(0)
    await runDueRoutines(deps(s, at(7, 0), autoEnd(f)))
    expect(f.calls.map((c) => c.input.text)).toEqual(["Check the morning numbers"])
    expect(lastRun(s.dataDir)).not.toHaveProperty("acme:weekend")
    expect(lastRun(s.dataDir)).not.toHaveProperty("acme:off")
  })

  it("a deleted routine, or an external folder, is stamped skipped and never started", async () => {
    const s = setup([{ id: "morning" }], { on: ["acme:morning", "acme:gone"] })
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(7, 0), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
    expect(lastRun(s.dataDir)["acme:gone"]).toEqual({ date: "2026-11-09", outcome: "skipped" })

    const ext = setup([{ id: "morning" }], { kind: "external" })
    const g = fakeStart(ext.dataDir)
    await runDueRoutines(deps(ext, at(7, 0), autoEnd(g)))
    expect(g.calls).toHaveLength(0)
    expect(lastRun(ext.dataDir)["acme:morning"]).toEqual({ date: "2026-11-09", outcome: "skipped" })
  })

  it("a refused start is stamped failed, leaves an unread chat saying so, and is not retried", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir, "refuse")
    await runDueRoutines(deps(s, at(7, 0), f.start))
    const chatId = String(f.calls[0].input.chatId)
    expect(lastRun(s.dataDir)["acme:morning"]).toEqual({ date: "2026-11-09", chatId, outcome: "failed" })
    const chatDeps = { dataDir: path.join(s.dataDir, "chats") }
    const turns = await readRecentTurns({ companyId: "acme", chatId }, {}, chatDeps)
    expect(turns.map((t) => t.role)).toEqual(["user", "assistant"])
    expect((turns[1] as AssistantTurn).failure?.message).toContain("Busy.")
    expect((await listChats("acme", chatDeps))[0].unread).toBe(true)
    await runDueRoutines(deps(s, at(7, 30), f.start))
    expect(f.calls).toHaveLength(1)
  })

  it("an answer that fails is stamped failed and not retried", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir, "failed")
    await runDueRoutines(deps(s, at(7, 0), autoEnd(f)))
    expect(lastRun(s.dataDir)["acme:morning"].outcome).toBe("failed")
    await runDueRoutines(deps(s, at(7, 1), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
  })

  // Owner, 2026-12-25: "routines should be unlimited".
  it(`starts ${MAX_ROUTINES_AT_ONCE} at once and the rest as those finish, until every one has run`, async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `r${i}`)
    const s = setup(ids.map((id) => ({ id })))
    const f = fakeStart(s.dataDir)
    const first = runDueRoutines(deps(s, at(7, 0), f.start))
    // The runner lock goes once this tick has looked at every routine, while those answers are still being written.
    await settle(() => f.calls.length === MAX_ROUTINES_AT_ONCE && !fs.existsSync(path.join(s.dataDir, "routines.lock")))
    // A tick while they are all still going adds none.
    await runDueRoutines(deps(s, at(7, 1), f.start))
    expect(f.calls).toHaveLength(MAX_ROUTINES_AT_ONCE)
    f.calls.forEach((c) => c.end())
    await first
    for (let m = 2; m < 12; m++) await runDueRoutines(deps(s, at(7, m), autoEnd(f)))
    expect(f.calls.map((c) => c.input.text).sort()).toEqual(ids.map((id) => `Check the ${id} numbers`).sort())
  })

  it("waits for a free chat instead of failing for the day", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir)
    let room = false
    const d = (h: number, m: number) => ({ ...deps(s, at(h, m), autoEnd(f)), hasRoom: () => room })
    await runDueRoutines(d(7, 0))
    expect(f.calls).toHaveLength(0)
    expect(lastRun(s.dataDir)).toEqual({})
    // Past the "missed" limit, but the app was open and it was waiting its turn.
    await runDueRoutines(d(11, 0))
    expect(lastRun(s.dataDir)).toEqual({})
    room = true
    await runDueRoutines(d(11, 1))
    expect(f.calls).toHaveLength(1)
    expect(lastRun(s.dataDir)["acme:morning"].outcome).toBe("done")
  })
})

// AC10: a routine that was on under an old per-bot key comes back paused, never silently on.
describe("old per-bot switches", () => {
  it("never run, and are neither stamped nor removed", async () => {
    const s = setup([{ id: "morning" }], { on: ["acme:sales:morning"] })
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(7, 0), autoEnd(f)))
    expect(f.calls).toHaveLength(0)
    expect(lastRun(s.dataDir)).toEqual({})
    expect(JSON.parse(fs.readFileSync(path.join(s.dataDir, ROUTINES_ON_FILE), "utf8"))).toEqual({ "acme:sales:morning": true })
  })
})

describe("switched on after its time (fix 1, the v84 skipDate rule)", () => {
  const switchOn = (s: ReturnType<typeof setup>, now: Date) => setRoutineOnImpl("acme", "morning", true, { dataDir: s.dataDir, agents: s.agents, now: () => now })

  it("switched on at 08:30 for 07:00: no run that day and nothing stamped; runs the next day at 07:00", async () => {
    const s = setup([{ id: "morning" }], { on: [] })
    expect(await switchOn(s, at(8, 30))).toEqual({ ok: true })
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(8, 31), autoEnd(f)))
    await runDueRoutines(deps(s, at(23, 59), autoEnd(f)))
    expect(f.calls).toHaveLength(0)
    expect(lastRun(s.dataDir)).toEqual({})
    await runDueRoutines(deps(s, at(7, 0, 10), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
  })

  it("switched on at 06:00 for 07:00: runs at 07:00", async () => {
    const s = setup([{ id: "morning" }], { on: [] })
    await switchOn(s, at(6, 0))
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(7, 0), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
  })

  it("a skipDate from another day doesn't hold it back, and Run now ignores today's", async () => {
    const s = setup([{ id: "morning" }], { on: [] })
    fs.writeFileSync(path.join(s.dataDir, ROUTINES_ON_FILE), JSON.stringify({ "acme:morning": { skipDate: "2026-11-08" } }))
    const f = fakeStart(s.dataDir)
    await runDueRoutines(deps(s, at(7, 0), autoEnd(f)))
    expect(f.calls).toHaveLength(1)
    const t = setup([{ id: "morning" }], { on: [] })
    await switchOn(t, at(8, 30))
    const g = fakeStart(t.dataDir)
    expect((await runRoutineNow("acme", "morning", deps(t, at(8, 31), autoEnd(g)))).ok).toBe(true)
    expect(g.calls).toHaveLength(1)
  })
})

describe("runRoutineNow", () => {
  it("runs a paused routine at any time, claim first, and counts as today's run", async () => {
    const s = setup([{ id: "morning", time: "18:00" }], { on: [] })
    const f = fakeStart(s.dataDir)
    const r = await runRoutineNow("acme", "morning", deps(s, at(9, 0), f.start))
    expect(r).toEqual({ ok: true, chatId: f.calls[0].input.chatId })
    expect(f.calls[0].lastRunAtStart["acme:morning"]).toMatchObject({ outcome: "claimed" })
    f.calls[0].end()
    await settle(() => lastRun(s.dataDir)["acme:morning"].outcome === "done")
    expect(lastRun(s.dataDir)["acme:morning"].outcome).toBe("done")
    // Switched on later the same day: the 18:00 run doesn't also fire.
    fs.writeFileSync(path.join(s.dataDir, ROUTINES_ON_FILE), JSON.stringify({ "acme:morning": true }))
    await runDueRoutines(deps(s, at(18, 0), f.start))
    expect(f.calls).toHaveLength(1)
  })

  it("a lock that can't be taken for an IO reason is not reported as 'a routine is running'", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir)
    const blocker = path.join(s.dataDir, "file")
    fs.writeFileSync(blocker, "x")
    const r = await runRoutineNow("acme", "morning", deps({ ...s, dataDir: path.join(blocker, "sub") }, at(9, 0), f.start))
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("Couldn't start the routine") })
    expect((r as { message: string }).message).not.toContain("is running right now")
    expect((r as { message: string }).message).not.toContain(s.dataDir)
  })

  it("a refused start after the chat was saved returns that chat's id", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir, "refuse")
    const r = await runRoutineNow("acme", "morning", deps(s, at(9, 0), f.start))
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("couldn't run"), chatId: f.calls[0].input.chatId })
  })

  it("with no free chat it says so, and today's scheduled run still happens", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir)
    const r = await runRoutineNow("acme", "morning", { ...deps(s, at(6, 0), f.start), hasRoom: () => false })
    expect(r).toEqual({ ok: false, message: FULL_MESSAGE })
    expect(f.calls).toHaveLength(0)
    expect(lastRun(s.dataDir)).toEqual({})
  })

  it("runs beside another routine, but never beside itself", async () => {
    const s = setup([{ id: "morning", time: "18:00" }, { id: "evening", time: "18:00" }])
    const f = fakeStart(s.dataDir)
    expect((await runRoutineNow("acme", "morning", deps(s, at(9, 0), f.start))).ok).toBe(true)
    expect((await runRoutineNow("acme", "evening", deps(s, at(9, 0), f.start))).ok).toBe(true)
    expect(await runRoutineNow("acme", "morning", deps(s, at(9, 1), f.start))).toMatchObject({ ok: false, message: expect.stringContaining("running right now") })
    expect(f.calls).toHaveLength(2)
  })

  it("refuses a routine that isn't there, or a bad key, without stamping", async () => {
    const s = setup()
    const f = fakeStart(s.dataDir)
    expect((await runRoutineNow("acme", "nope", deps(s, at(9, 0), f.start))).ok).toBe(false)
    expect((await runRoutineNow("../x", "morning", deps(s, at(9, 0), f.start))).ok).toBe(false)
    expect(f.calls).toHaveLength(0)
    expect(lastRun(s.dataDir)).toEqual({})
  })
})

// Through the real session and Claude driver (a FakeChild, never a real agent): nobody is there to answer a card.
describe("a routine turn runs unattended", () => {
  it("a permission request is denied and no card is stored", async () => {
    const h = await makeHarness()
    dirs.push(h.base)
    const dataDir = path.join(h.base, "data")
    fs.mkdirSync(path.join(h.root, "definitions", "integrations"), { recursive: true })
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(path.join(h.root, "definitions", "integrations", "assistant.yaml"), `routines:\n  - id: morning\n    name: morning\n    prompt: Tidy the notes\n    time: "07:00"\n`)
    fs.writeFileSync(path.join(dataDir, ROUTINES_ON_FILE), JSON.stringify({ "acme:morning": true }))
    const r = await runRoutineNow("acme", "morning", { now: () => at(9, 0), dataDir, chat: h.deps(), newId: ids })
    expect(r.ok).toBe(true)
    await until(() => h.spawns.length === 1 && h.spawns[0].child.written.length === 1)
    const { child } = h.spawns[0]
    child.out(JSON.stringify({ type: "control_request", request_id: "r1", request: { subtype: "can_use_tool", tool_name: "Edit", tool_use_id: "t1", input: { file_path: path.join(h.root, "notes/plan.md"), old_string: "a", new_string: "b" } } }) + "\n")
    await until(() => child.written.length === 2)
    expect(JSON.parse(child.written[1])).toMatchObject({ type: "control_response", response: { request_id: "r1", response: { behavior: "deny", message: DENY_MESSAGE.unattended } } })
    for (const line of claudeLines("Nothing changed.")) child.out(line)
    await until(() => lastRun(dataDir)["acme:morning"]?.outcome === "done")
    const chatId = String((r as { chatId: string }).chatId)
    const turns = await readRecentTurns({ companyId: "acme", chatId }, {}, { dataDir: h.chatDir })
    const answer = turns.find((t): t is AssistantTurn => t.role === "assistant")
    expect(answer).toMatchObject({ status: "finished", unattended: true, cards: [] })
  })
})
