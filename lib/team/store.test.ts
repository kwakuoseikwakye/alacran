import { mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { appendRoleTurn, isTerminal, loadRun, releaseCompanyLock, runDir, takeCompanyLock, writeRun } from "./store"
import type { TeamRun } from "./types"

const RUN = "11111111-1111-4111-8111-111111111111"
const CHAT = "22222222-2222-4222-8222-222222222222"
let dataDir: string
beforeEach(async () => { dataDir = await mkdtemp(path.join(os.tmpdir(), "team-store-")) })
afterEach(async () => { await rm(dataDir, { recursive: true, force: true }) })

const run = (status: TeamRun["status"] = "planning"): TeamRun => ({
  v: 1, id: RUN, companyId: "acme", chatId: CHAT, turnId: CHAT, request: "x",
  selection: {} as TeamRun["selection"], status, checklist: [], verdicts: [], round: 1, maxRounds: 3,
  turns: [], touched: {}, ranCommand: false, outsideText: false, dirtyAtStart: [],
  createdAt: "t", updatedAt: "t",
})

describe("team store", () => {
  it("round-trips a run", async () => {
    await writeRun(run(), { dataDir })
    expect(await loadRun("acme", RUN, { dataDir })).toEqual(run())
  })
  it("returns null for a missing run and for a bad id", async () => {
    expect(await loadRun("acme", RUN, { dataDir })).toBeNull()
    expect(await loadRun("acme", "../x", { dataDir })).toBeNull()
    expect(await loadRun("../acme", RUN, { dataDir })).toBeNull()
  })
  it("refuses to write for a bad id", async () => {
    await expect(writeRun({ ...run(), companyId: "../x" }, { dataDir })).rejects.toThrow()
    expect(() => runDir("acme", "nope", { dataDir })).toThrow()
  })
  it("locks once per company until released", async () => {
    expect(await takeCompanyLock("acme", { dataDir })).toBe(true)
    expect(await takeCompanyLock("acme", { dataDir })).toBe(false)
    await releaseCompanyLock("acme", { dataDir })
    expect(await takeCompanyLock("acme", { dataDir })).toBe(true)
  })
  it("appends one JSON line per turn", async () => {
    const t = { role: "user", text: "a" } as never
    await appendRoleTurn("acme", RUN, CHAT, t, { dataDir })
    await appendRoleTurn("acme", RUN, CHAT, t, { dataDir })
    const lines = (await readFile(path.join(runDir("acme", RUN, { dataDir }), "turns", `${CHAT}.jsonl`), "utf-8")).trim().split("\n")
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[0])).toEqual(t)
  })
  it("survives many writers of one run at once (unique temp names)", async () => {
    const all = (["planning", "building", "checking", "waiting", "done"] as const).map((s) => writeRun(run(s), { dataDir }))
    await expect(Promise.all(all)).resolves.toBeDefined()
    expect((await loadRun("acme", RUN, { dataDir }))?.status).toMatch(/planning|building|checking|waiting|done/)
  })
  it("returns a building run as building (recovery is not the store's job)", async () => {
    await writeRun(run("building"), { dataDir })
    expect((await loadRun("acme", RUN, { dataDir }))?.status).toBe("building")
    expect(isTerminal("building")).toBe(false)
    expect(isTerminal("done")).toBe(true)
  })
})
