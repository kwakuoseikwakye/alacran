import { describe, it, expect, afterEach } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { readRoutineState, routineKey, setRoutineOnImpl, isRoutineOn } from "./routines"
import { parseRoutines, MAX_ROUTINES } from "./routine-def"
import { readAssistantSettings } from "./settings"

const dirs: string[] = []
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d }
afterEach(() => { while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true }) })

const good = (over: Record<string, unknown> = {}) => ({ id: "morning", name: "Morning brief", prompt: "What changed?", time: "07:00", days: [1, 2, 3], ...over })

describe("parseRoutines", () => {
  it("keeps valid entries, normalises days, defaults days to every day", () => {
    const { routines, skipped } = parseRoutines([good({ days: [3, 1, 1] }), { id: "eve", name: "Evening", prompt: "Wrap up", time: "18:30" }])
    expect(skipped).toBe(0)
    expect(routines).toEqual([
      { id: "morning", name: "Morning brief", prompt: "What changed?", time: "07:00", days: [1, 3] },
      { id: "eve", name: "Evening", prompt: "Wrap up", time: "18:30", days: [0, 1, 2, 3, 4, 5, 6] },
    ])
  })
  it("skips malformed entries with a count and keeps the rest", () => {
    const { routines, skipped } = parseRoutines([
      good(),
      good({ id: "late", time: "24:00" }),
      good({ id: "huge", prompt: "x".repeat(10_000) }),
      good({ name: "Duplicate id" }),
      good({ id: "nodays", days: [] }),
      good({ id: "badday", days: [7] }),
      good({ id: "twolines", name: "two\nlines" }),
      good({ id: "nul", prompt: "a\u0000b" }),
      good({ id: "Bad Id" }),
      good({ id: "long", name: "n".repeat(61) }),
      "a string",
      null,
      good({ id: "fine" }),
    ])
    expect(routines.map((r) => r.id)).toEqual(["morning", "fine"])
    expect(skipped).toBe(11)
  })
  it("never throws on anything that isn't a list", () => {
    for (const raw of [undefined, null, "x", 3, { a: 1 }]) expect(parseRoutines(raw)).toEqual({ routines: [], skipped: 0 })
  })
  it(`reads at most ${MAX_ROUTINES}; extras are counted as skipped`, () => {
    const { routines, skipped } = parseRoutines(Array.from({ length: 7 }, (_, i) => good({ id: `r${i}` })))
    expect(routines).toHaveLength(MAX_ROUTINES)
    expect(skipped).toBe(2)
  })
})

function makeCompany(kind = "command-set") {
  const dir = tmp("routine-co-")
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" })
  git("init", "-q"); git("config", "user.email", "t@t"); git("config", "user.name", "t")
  fs.mkdirSync(path.join(dir, "definitions", "integrations"), { recursive: true })
  // As if restored from GitHub: routines arrive inside the company.
  fs.writeFileSync(path.join(dir, "definitions", "integrations", "assistant.yaml"), "routines:\n  - id: morning\n    name: Morning\n    prompt: Hi\n    time: \"07:00\"\n    days: [1]\n  - id: broken\n    time: nope\n")
  git("add", "."); git("commit", "-qm", "init")
  const dataDir = tmp("routine-data-")
  return { dir, git, deps: { dataDir, agents: async () => [{ id: "acme", rootPath: dir, kind }], now: () => new Date(2026, 10, 9, 6, 0) }, dataDir }
}

describe("readAssistantSettings exposes parsed routines", () => {
  it("lists the valid ones and counts the rest", async () => {
    const c = makeCompany()
    const settings = await readAssistantSettings(c.dir)
    expect(settings.routines.map((r) => r.id)).toEqual(["morning"])
    expect(settings.routinesSkipped).toBe(1)
  })
})

describe("per-computer routine state", () => {
  it("a restored company's routines are all paused on this computer", async () => {
    const c = makeCompany()
    const state = await readRoutineState({ dataDir: c.dataDir })
    expect(state).toEqual({ on: {}, lastRun: {} })
    expect(isRoutineOn(state, "acme", "morning")).toBe(false)
  })
  it("switching on writes only app data, owner-only; the repo stays clean", async () => {
    const c = makeCompany()
    expect(await setRoutineOnImpl("acme", "morning", true, c.deps)).toEqual({ ok: true })
    expect(c.git("status", "--porcelain")).toBe("")
    const file = path.join(c.dataDir, "routines-on.json")
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning": true })
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(fs.readdirSync(c.dataDir)).toEqual(["routines-on.json"])
    expect(isRoutineOn(await readRoutineState({ dataDir: c.dataDir }), "acme", "morning")).toBe(true)
    expect(await setRoutineOnImpl("acme", "morning", false, c.deps)).toEqual({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({})
    expect(c.git("status", "--porcelain")).toBe("")
  })
  it("fix 1: switched on after today's time it waits for tomorrow; before it, plain on", async () => {
    const c = makeCompany()
    const file = path.join(c.dataDir, "routines-on.json")
    expect(await setRoutineOnImpl("acme", "morning", true, { ...c.deps, now: () => new Date(2026, 10, 9, 8, 30) })).toEqual({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning": { skipDate: "2026-11-09" } })
    expect(isRoutineOn(await readRoutineState({ dataDir: c.dataDir }), "acme", "morning")).toBe(true)
    // Exactly at its time counts as passed, as the registry scheduler's v84 rule does.
    await setRoutineOnImpl("acme", "morning", true, { ...c.deps, now: () => new Date(2026, 10, 9, 7, 0) })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning": { skipDate: "2026-11-09" } })
    await setRoutineOnImpl("acme", "morning", true, { ...c.deps, now: () => new Date(2026, 10, 9, 6, 59) })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:morning": true })
  })
  it.each([
    ["unknown company", "other", "morning"],
    ["unknown routine", "acme", "nope"],
    ["unreadable routine", "acme", "broken"],
    ["bad company id", "../x", "morning"],
    ["bad routine id", "acme", "../x"],
  ])("refuses an %s and writes nothing", async (_l, co, id) => {
    const c = makeCompany()
    expect(await setRoutineOnImpl(co, id, true, c.deps)).toMatchObject({ ok: false })
    expect(fs.readdirSync(c.dataDir)).toEqual([])
  })
  it("refuses an external company", async () => {
    const c = makeCompany("external")
    expect(await setRoutineOnImpl("acme", "morning", true, c.deps)).toMatchObject({ ok: false })
    expect(fs.readdirSync(c.dataDir)).toEqual([])
  })
  it("refuses a non-boolean on", async () => {
    const c = makeCompany()
    expect(await setRoutineOnImpl("acme", "morning", "yes" as never, c.deps)).toMatchObject({ ok: false })
  })
  it("reads last-run records and ignores junk in either file", async () => {
    const c = makeCompany()
    fs.writeFileSync(path.join(c.dataDir, "routines-on.json"), JSON.stringify({ "acme:morning": true, "bad key": true, "acme:eve": "yes" }))
    fs.writeFileSync(path.join(c.dataDir, "routines-last-run.json"), JSON.stringify({ "acme:morning": { date: "2026-11-09", outcome: "done", chatId: "c1" }, "acme:eve": { date: 3 } }))
    expect(await readRoutineState({ dataDir: c.dataDir })).toEqual({
      on: { "acme:morning": true },
      lastRun: { "acme:morning": { date: "2026-11-09", outcome: "done", chatId: "c1" } },
    })
    fs.writeFileSync(path.join(c.dataDir, "routines-on.json"), JSON.stringify({ "acme:morning": { skipDate: "2026-11-09" }, "acme:eve": { skipDate: "soon" }, "acme:x": {} }))
    expect((await readRoutineState({ dataDir: c.dataDir })).on).toEqual({ "acme:morning": { skipDate: "2026-11-09" } })
    fs.writeFileSync(path.join(c.dataDir, "routines-on.json"), "{not json")
    expect((await readRoutineState({ dataDir: c.dataDir })).on).toEqual({})
  })
  it("routineKey refuses shapes that aren't ours", () => {
    expect(routineKey("acme", "morning")).toBe("acme:morning")
    expect(routineKey("acme", "a:b")).toBeNull()
    expect(routineKey("a:b", "x")).toBeNull()
  })
  // AC10: a routine that was on when routines belonged to a bot comes back paused, and its old switch is left alone.
  it("an old per-bot switch reads as paused and survives a later toggle byte-for-byte", async () => {
    const c = makeCompany()
    const file = path.join(c.dataDir, "routines-on.json")
    fs.writeFileSync(file, JSON.stringify({ "acme:sales:morning": true }))
    const state = await readRoutineState({ dataDir: c.dataDir })
    expect(state.on).toEqual({})
    expect(isRoutineOn(state, "acme", "morning")).toBe(false)
    expect(await setRoutineOnImpl("acme", "morning", true, c.deps)).toEqual({ ok: true })
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "acme:sales:morning": true, "acme:morning": true })
    expect(await setRoutineOnImpl("acme", "morning", false, c.deps)).toEqual({ ok: true })
    expect(fs.readFileSync(file, "utf8")).toBe(JSON.stringify({ "acme:sales:morning": true }))
  })
})
