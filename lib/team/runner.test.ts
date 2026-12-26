import { execFileSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/chat-engine/sessions", async (orig) => {
  const real = await orig<typeof import("@/lib/chat-engine/sessions")>()
  return { ...real, stopAnswer: vi.fn(), liveSnapshot: vi.fn(() => null) }
})
import { stopAnswer } from "@/lib/chat-engine/sessions"
import type { Agent } from "@/lib/adapters/types"
import { appendTurn, chatLockFile, MAX_MESSAGE_LENGTH, readRecentTurns, READ_ALL } from "@/lib/chat/conversation"
import type { AnswerStatus, AssistantTurn, ChatCard, ChatTurn, UserTurn } from "@/lib/chat/thread"
import { gateApprovalMessage } from "@/lib/chat-engine/gate"
import { FENCE_CLOSE_PREFIX, FENCE_OPEN_PREFIX } from "@/lib/company-commands/prefetch/untrusted-fence"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { removeCopy, writeOwnCopy } from "@/lib/chat/own-copy"
import { CLAUDE_CHOICE } from "@/lib/chat/test-chat-harness"
import type { RoleTurnInput, RoleTurnResult } from "./role-turn"
import {
  _drainForTests, _resetForTests, addRounds, HEARTBEAT_MS, approveRun, cancelRun, createRun, readRun, runDiff, settleRunGate, startRun, stopRun, undoRun, type RunnerDeps,
} from "./runner"
import { loadRun, releaseCompanyLock, runDir, takeCompanyLock, touchTurnBefore, writeRun, writeTurnBefore } from "./store"
import { changedBetween, hashOf, saveBaseline, treeState } from "./tree-state"
import { CHECKLIST_ITEM_MAX_CHARS, CHECKLIST_MAX_ITEMS, type TeamRole, type TeamRun } from "./types"

/** `edited`: the paths the role's own file tools changed. Absent: every path the handler changed (as the edit tool would). */
type Reply = { text?: string; status?: AnswerStatus; outside?: boolean; ranCommand?: boolean; timedOut?: boolean; cards?: ChatCard[]; failure?: string; edited?: string[] }
type Handler = (i: RoleTurnInput) => Reply | void | Promise<Reply | void>

let base: string
let repo: string
let agents: Agent[]
let levels: Array<"ask" | "auto-edits">
let script: Record<TeamRole, Handler[]>
let calls: RoleTurnInput[]
const store = () => ({ dataDir: path.join(base, "team") })
const chats = () => ({ dataDir: path.join(base, "chats") })
const CHAT = "22222222-2222-4222-8222-222222222222"
const ref = { companyId: "acme", chatId: CHAT }

const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a]).toString()
const w = (rel: string, s: string) => {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true })
  writeFileSync(path.join(repo, rel), s)
}
const r = (rel: string) => readFileSync(path.join(repo, rel), "utf8")
const has = (rel: string) => existsSync(path.join(repo, rel))

const CHECKLIST = (...items: string[]) => `Plan.\n<checklist>${JSON.stringify({ items })}</checklist>`
const VERDICT = (...met: boolean[]) => `Checked.\n<verdict>${JSON.stringify({ lines: met.map((m, i) => ({ id: i + 1, met: m, evidence: m ? `ok ${i + 1}` : `missing ${i + 1}` })) })}</verdict>`
const plan = (...items: string[]): Handler => () => ({ text: CHECKLIST(...(items.length ? items : ["one", "two"])) })
const check = (...met: boolean[]): Handler => () => ({ text: VERDICT(...(met.length ? met : [true, true])) })
const build = (fn: () => void = () => w("a.md", `a-${randomUUID()}`)): Handler => () => (fn(), { text: "Built." })
const gate = (title: string): Extract<ChatCard, { kind: "gate" }> => ({ kind: "gate", id: randomUUID(), row: "money", title, draft: "the draft", next: "pay it", outcome: "pending" })

async function fakeRoleTurn(i: RoleTurnInput): Promise<RoleTurnResult> {
  calls.push(i)
  const chatId = randomUUID()
  const before = await treeState(repo)
  i.onChat?.(chatId)
  const h = script[i.role].shift()
  if (!h) throw new Error(`unscripted ${i.role}`)
  const reply = (await h(i)) ?? {}
  const edited = reply.edited ?? changedBetween(before, await treeState(repo))
  const answer: AssistantTurn = {
    v: 1, id: randomUUID(), role: "assistant", replyTo: "x", status: reply.status ?? (reply.failure ? "failed" : "finished"), text: reply.text ?? "",
    sources: [], cards: reply.cards ?? [], executorId: "claude-code", at: "t",
    ...(reply.failure ? { failure: { kind: "other" as const, message: reply.failure } } : {}),
  }
  return { chatId, answer, outside: !!reply.outside, ranCommand: !!reply.ranCommand, timedOut: !!reply.timedOut, changedPaths: edited }
}

const deps = (over: RunnerDeps = {}): RunnerDeps => ({
  roleTurn: fakeRoleTurn as RunnerDeps["roleTurn"],
  store: store(),
  chats: chats(),
  agents: async () => agents,
  engine: { catalogs: async () => [{ ...CLAUDE_CHOICE, levels }], readClaudeDefaultLevel: async () => null },
  ...over,
})
const insideFence = (m: string) => m.slice(m.lastIndexOf(FENCE_OPEN_PREFIX), m.lastIndexOf(FENCE_CLOSE_PREFIX))
const outsideFence = (m: string) => m.slice(0, m.lastIndexOf(FENCE_OPEN_PREFIX)) + m.slice(m.lastIndexOf(FENCE_CLOSE_PREFIX))
const roleCalls = (role: TeamRole) => calls.filter((c) => c.role === role)
const load = async (runId: string) => (await loadRun("acme", runId, store()))!
const chatTurns = () => readRecentTurns(ref, READ_ALL, chats())

/** Create, plan, start with the given items; the loop then runs whatever is scripted. */
async function started(items: string[] = ["one", "two"], d = deps()) {
  const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Build the pricing page" }, d)
  if (!made.ok) throw new Error(made.message)
  await _drainForTests()
  expect((await load(made.run.id)).status).toBe("awaiting-start")
  const s = await startRun("acme", made.run.id, items, d)
  if (!s.ok) throw new Error(s.message)
  await _drainForTests()
  return { runId: made.run.id, turn: made.turn }
}

/** A run written straight to disk, as if Alacrán had quit while the builder had changed `a.md`. */
async function crashedRun(status: TeamRun["status"]) {
  const id = randomUUID()
  const dir = runDir("acme", id, store())
  await saveBaseline(repo, path.join(dir, "baseline"), await treeState(repo))
  w("a.md", "changed by the builder")
  const run: TeamRun = {
    v: 1, id, companyId: "acme", chatId: CHAT, turnId: randomUUID(), request: "Fix it", selection: { agentId: "claude-code", model: "", level: "auto-edits" },
    status, checklist: [{ id: 1, text: "one" }], verdicts: [], round: 1, maxRounds: 3, turns: [], touched: { "a.md": await hashOf(repo, "a.md") },
    ranCommand: false, outsideText: false, dirtyAtStart: [], createdAt: "t", updatedAt: "t",
  }
  await writeRun(run, store())
  return id
}

beforeEach(() => {
  _resetForTests()
  vi.mocked(stopAnswer).mockReset()
  base = mkdtempSync(path.join(os.tmpdir(), "team-runner-"))
  repo = path.join(base, "repo")
  mkdirSync(repo)
  git("init", "-q")
  git("config", "user.name", "Test")
  git("config", "user.email", "test@example.com")
  w(".gitignore", "cache/\n")
  w("a.md", "a0")
  w("b.md", "b0")
  w("c.md", "c0")
  git("add", "-A")
  git("commit", "-q", "-m", "init")
  agents = [{ id: "acme", name: "Acme", rootPath: repo, kind: "command-set" }]
  levels = ["ask", "auto-edits"]
  calls = []
  script = { plan: [plan()], build: [], check: [] }
})
afterEach(async () => {
  await _drainForTests()
  rmSync(base, { recursive: true, force: true })
})

describe("team run controller (spec §4.2–§4.8), one test per row", () => {
  it("createRun refuses a non-command-set company, a folder that isn't its own git work tree, an empty or too-long request, and a held company lock, saving nothing", async () => {
    const ask = (request = "Do it", companyId = "acme") => createRun({ companyId, chatId: CHAT, request }, deps())
    const nothingSaved = () => {
      expect(existsSync(path.join(base, "chats", "acme", "assistant", `${CHAT}.jsonl`))).toBe(false)
      expect(calls).toHaveLength(0)
    }
    agents = [{ id: "acme", name: "Acme", rootPath: repo, kind: "external" }]
    expect(await ask()).toMatchObject({ ok: false, status: 400 })
    const plain = path.join(base, "plain")
    mkdirSync(plain)
    agents = [{ id: "acme", name: "Acme", rootPath: plain, kind: "command-set" }]
    expect(await ask()).toMatchObject({ ok: false, status: 400 })
    // A folder inside another company's repository: git's paths would be the outer repo's, not this folder's.
    w("sub/x.md", "x")
    agents = [{ id: "acme", name: "Acme", rootPath: path.join(repo, "sub"), kind: "command-set" }]
    expect(await ask()).toMatchObject({ ok: false, status: 400 })
    agents = [{ id: "acme", name: "Acme", rootPath: repo, kind: "command-set" }]
    expect(await ask("   ")).toMatchObject({ ok: false, status: 400 })
    expect(await ask("x".repeat(MAX_MESSAGE_LENGTH + 1))).toMatchObject({ ok: false, status: 400 })
    expect(await ask("Do it", "nobody")).toMatchObject({ ok: false, status: 404 })
    const ref = { companyId: "acme", chatId: CHAT }
    await writeOwnCopy(ref, { v: 1, id: "0a1b2c3d", gitDir: "/x", baseSha: "a".repeat(40) }, { dataDir: path.join(base, "chats") })
    expect(await ask()).toMatchObject({ ok: false, status: 400, message: expect.stringContaining("own copy") })
    await removeCopy(ref, null, repo, async () => ({ stdout: "", stderr: "" }), { dataDir: path.join(base, "chats") })
    expect(await takeCompanyLock("acme", store())).toBe(true)
    expect(await ask()).toMatchObject({ ok: false, status: 409 })
    await releaseCompanyLock("acme", store())
    nothingSaved()
    expect(existsSync(path.join(base, "team", "acme"))).toBe(true) // the lock's folder only
    const { readdirSync } = await import("node:fs")
    expect(readdirSync(path.join(base, "team", "acme"))).toEqual([])
  })

  it("createRun saves the team turn in the parent chat under its lock, starts planning with the chat's history, and reaches awaiting-start", async () => {
    const earlier: UserTurn = { v: 1, id: randomUUID(), role: "user", text: "We talked about pricing", at: "t" }
    await appendTurn(ref, earlier, chats())
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "  Build the pricing page  " }, deps())
    if (!made.ok) throw new Error(made.message)
    expect(made.turn).toMatchObject({ role: "user", text: "Build the pricing page", team: made.run.id })
    expect(made.run.status).toBe("planning")
    expect(made.run.turnId).toBe(made.turn.id)
    expect((await chatTurns()).map((t) => t.id)).toEqual([earlier.id, made.turn.id])
    expect(existsSync(chatLockFile(ref, chats()))).toBe(false)
    await _drainForTests()
    const run = await load(made.run.id)
    expect(run.status).toBe("awaiting-start")
    expect(run.checklist).toEqual([{ id: 1, text: "one" }, { id: 2, text: "two" }])
    expect(roleCalls("plan")).toHaveLength(1)
    expect(roleCalls("plan")[0].parentTurns?.map((t) => t.id)).toEqual([earlier.id])
    expect(roleCalls("plan")[0].message).toContain("Build the pricing page")
    expect(run.turns).toMatchObject([{ role: "plan", round: 0, outcome: "finished" }])
    // The company stays the team's while the person reads the checklist.
    expect(await takeCompanyLock("acme", store())).toBe(false)
  })

  it("a /command and @ files reach the planner written out, as in an ordinary chat, and the run keeps the request as typed", async () => {
    w(".claude/commands/pricing.md", "---\ndescription: Price it\n---\nWrite three tiers for $ARGUMENTS.\n")
    w("notes/plan.md", "x")
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "/pricing the pro plan, see @notes/plan.md" }, deps())
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    const sent = roleCalls("plan")[0].message
    expect(sent).toContain("The person ran the /pricing command (.claude/commands/pricing.md)")
    expect(sent).toContain("Write three tiers for the pro plan, see @notes/plan.md.")
    expect(sent).toContain("Read them before you answer:\n- notes/plan.md")
    expect((await load(made.run.id)).request).toBe("/pricing the pro plan, see @notes/plan.md")
  })

  it("an unparseable planner block fails the run", async () => {
    script.plan = [() => ({ text: "Here is my plan: do things." })]
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    expect(await load(made.run.id)).toMatchObject({ status: "failed", reason: "The planner didn't write a checklist I could read." })
  })

  it("startRun is refused unless awaiting-start, checks the lines, saves the baseline and dirtyAtStart, and begins the loop", async () => {
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())
    if (!made.ok) throw new Error(made.message)
    expect(await startRun("acme", made.run.id, ["x"], deps())).toMatchObject({ ok: false, status: 409 }) // still planning
    await _drainForTests()
    const id = made.run.id
    expect(await startRun("acme", id, [], deps())).toMatchObject({ ok: false, status: 400 })
    expect(await startRun("acme", id, ["  ", ""], deps())).toMatchObject({ ok: false, status: 400 })
    expect(await startRun("acme", id, Array.from({ length: CHECKLIST_MAX_ITEMS + 1 }, (_, i) => `l${i}`), deps())).toMatchObject({ ok: false, status: 400 })
    expect(await startRun("acme", id, ["x".repeat(CHECKLIST_ITEM_MAX_CHARS + 1)], deps())).toMatchObject({ ok: false, status: 400 })
    expect(await startRun("acme", id, "nope" as unknown as string[], deps())).toMatchObject({ ok: false, status: 400 })
    expect(await startRun("acme", randomUUID(), ["x"], deps())).toMatchObject({ ok: false, status: 404 })
    w("c.md", "the person's unsaved work")
    script.build = [build()]
    script.check = [check(true, true)]
    expect(await startRun("acme", id, ["  first line  ", "", "second"], deps())).toEqual({ ok: true })
    await _drainForTests()
    const run = await load(id)
    expect(run.checklist).toEqual([{ id: 1, text: "first line" }, { id: 2, text: "second" }])
    expect(run.dirtyAtStart).toEqual(["c.md"])
    expect(run.round).toBe(1)
    expect(existsSync(path.join(runDir("acme", id, store()), "baseline", "state.json"))).toBe(true)
    expect(readFileSync(path.join(runDir("acme", id, store()), "baseline", "files", "c.md"), "utf8")).toBe("the person's unsaved work")
    expect(roleCalls("build")).toHaveLength(1)
    expect(await startRun("acme", id, ["x"], deps())).toMatchObject({ ok: false, status: 409 })
  })

  it("each builder turn adds what changed between its before and after state to touched, a file a command wrote included (Review Focus 1)", async () => {
    script.build = [() => {
      w("a.md", "edited by the edit tool")
      w("gen/out.txt", "written by a generator script") // as `sed -i` or a formatter would: no edit step at all
      w("cache/junk", "ignored")
      return { text: "Built.", ranCommand: true }
    }]
    script.check = [check(true, true)]
    const { runId } = await started()
    const run = await load(runId)
    expect(run.touched).toEqual({ "a.md": await hashOf(repo, "a.md"), "gen/out.txt": await hashOf(repo, "gen/out.txt") })
    expect(roleCalls("check")[0].message).toContain("gen/out.txt")
  })

  it("each checker turn: a change it makes is put back and voids the check, which runs once more; a second void fails; gitignored writes never void; it is given the changed paths and their diff (Review Focus 5)", async () => {
    script.build = [build(() => w("a.md", "the builder's line"))]
    script.check = [
      (i) => {
        expect(i.message).toContain("a.md")
        expect(i.message).toContain("+the builder's line")
        w("cache/coverage.json", "{}") // a test runner's output: never a void
        w("a.md", "the checker cheated")
        return { text: VERDICT(true, true) }
      },
      check(true, true),
    ]
    const { runId } = await started()
    let run = await load(runId)
    expect(run.status).toBe("done")
    expect(r("a.md")).toBe("the builder's line")
    expect(run.turns.filter((t) => t.role === "check").map((t) => t.outcome)).toEqual(["voided", "finished"])
    expect(existsSync(path.join(runDir("acme", runId, store()), "check-1", "state.json"))).toBe(true)
    expect(run.touched).not.toHaveProperty("b.md")
    expect(run.touched).not.toHaveProperty("cache/coverage.json")

    script = { plan: [plan()], build: [build(() => w("a.md", "round one"))], check: [() => (w("a.md", "x1"), { text: VERDICT(true, true) }), () => (w("a.md", "x2"), { text: VERDICT(true, true) })] }
    expect(git("status", "--porcelain")).toBe("") // the first run saved itself (Auto)
    const second = await started()
    run = await load(second.runId)
    expect(run.status).toBe("failed")
    expect(r("a.md")).toBe("round one")
    expect(run.turns.filter((t) => t.role === "check").map((t) => t.outcome)).toEqual(["voided", "voided"])
  })

  it("a voided check puts back only the run's own files: another writer's change during the check is kept and named", async () => {
    script.build = [build(() => w("a.md", "the builder's line"))]
    script.check = [
      () => {
        w("a.md", "the checker cheated")
        w("c.md", "the person, in another chat") // not the run's file
        return { text: VERDICT(true, true) }
      },
      check(true, true),
    ]
    levels = ["ask"]
    const { runId } = await started()
    const run = await load(runId)
    expect(run.status).toBe("done")
    expect(r("a.md")).toBe("the builder's line")
    expect(r("c.md")).toBe("the person, in another chat")
    expect(run.turns.filter((t) => t.role === "check").map((t) => [t.outcome, t.keptChanges])).toEqual([["voided", ["c.md"]], ["finished", undefined]])
    expect(run.touched).not.toHaveProperty("c.md")
  })

  it("an unparseable verdict fails the run", async () => {
    script.build = [build()]
    script.check = [() => ({ text: "Looks good to me." })]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "failed", reason: "The checker didn't give a verdict I could read." })
  })

  it("every line met: done", async () => {
    script.build = [build()]
    script.check = [check(true, true)]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "done", round: 1, verdicts: [{ id: 1, met: true }, { id: 2, met: true }] })
  })

  it("not met below the cap: the next round, the builder given the unmet lines", async () => {
    script.build = [build(), build()]
    script.check = [check(true, false), check(true, true)]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "done", round: 2 })
    expect(roleCalls("build")[0].message).not.toContain("missing 2")
    expect(roleCalls("build")[1].message).toContain("missing 2")
    expect(roleCalls("build")[1].message).not.toContain("ok 1")
  })

  it("not met at the cap: out-of-rounds", async () => {
    script.build = [build(), build(), build()]
    script.check = [check(false, false), check(true, false), check(true, false)]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "out-of-rounds", round: 3, maxRounds: 3 })
    expect(roleCalls("build")).toHaveLength(3)
  })

  it("addRounds only from out-of-rounds: two more rounds, resuming with the next builder turn", async () => {
    script.build = [build(), build(), build()]
    script.check = [check(false, false), check(false, false), check(false, false)]
    const { runId } = await started()
    expect((await load(runId)).status).toBe("out-of-rounds")
    script.build = [build()]
    script.check = [check(true, true)]
    expect(await addRounds("acme", runId, deps())).toEqual({ ok: true })
    await _drainForTests()
    expect(await load(runId)).toMatchObject({ status: "done", round: 4, maxRounds: 5 })
    expect(roleCalls("build")).toHaveLength(4)
    expect(await addRounds("acme", runId, deps())).toMatchObject({ ok: false, status: 409 })
  })

  it("outside text from any role stops the run after that turn, naming the role; no later role starts", async () => {
    script.build = [() => (w("a.md", "half done"), { text: "Read a page.", outside: true })]
    const { runId } = await started()
    const run = await load(runId)
    expect(run).toMatchObject({ status: "outside-text", outsideText: true, reason: "The builder brought in text from outside the company, so the team stopped." })
    expect(run.touched).toHaveProperty("a.md")
    expect(roleCalls("check")).toHaveLength(0)
    expect(run.turns.at(-1)?.outcome).toBe("outside")
  })

  it("a role that ran a command marks the run ranCommand", async () => {
    script.build = [() => (w("a.md", "x"), { text: "Ran the formatter.", ranCommand: true })]
    script.check = [check(true, true)]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "done", ranCommand: true })
  })

  it("a timed-out or failed answer fails the run with the reason", async () => {
    script.build = [() => ({ status: "stopped", timedOut: true })]
    const one = await started()
    expect(await load(one.runId)).toMatchObject({ status: "failed", reason: "This step ran out of time." })
    expect((await load(one.runId)).turns.at(-1)?.outcome).toBe("timeout")
    script = { plan: [plan()], build: [() => ({ failure: "Claude Code isn't signed in on this computer any more." })], check: [] }
    const two = await started()
    expect(await load(two.runId)).toMatchObject({ status: "failed", reason: "Claude Code isn't signed in on this computer any more." })
  })

  it("a pending gate card puts the run in waiting; Approve re-runs that role with the approval, Not now re-runs it with the refusal", async () => {
    const card = gate("Pay the designer")
    script.build = [() => ({ text: "Stopped at the gate.", cards: [card] })]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "waiting", pendingGate: { role: "build", card } })
    script.build = [build()]
    script.check = [check(true, true)]
    expect(await settleRunGate("acme", runId, true, deps())).toMatchObject({ ok: true })
    await _drainForTests()
    // The resumed builder is a new session that never saw the draft: the approved card comes with it, fenced as data.
    const resumed = roleCalls("build")[1].message
    expect(resumed).not.toContain(gateApprovalMessage(card))
    for (const s of ["Pay the designer", "the draft", "pay it"]) {
      expect(insideFence(resumed)).toContain(s)
      expect(outsideFence(resumed)).not.toContain(s)
    }
    expect(outsideFence(resumed)).toContain("will take that step themselves")
    expect(outsideFence(resumed)).toContain("Do not take it")
    expect(outsideFence(resumed)).toContain("Carry on with the rest of the checklist")
    expect(await load(runId)).toMatchObject({ status: "done" })
    expect((await load(runId)).pendingGate).toBeUndefined()
    expect(await settleRunGate("acme", runId, true, deps())).toMatchObject({ ok: false, status: 409 })

    const card2 = gate("Email the customer")
    script = { plan: [plan()], build: [() => ({ text: "Gate.", cards: [card2] }), build()], check: [check(true, true)] }
    calls = []
    const second = await started()
    expect(await settleRunGate("acme", second.runId, false, deps())).toMatchObject({ ok: true })
    await _drainForTests()
    expect(roleCalls("build")[1].message).toContain("The person said no to: Email the customer. Don't try another way.")
  })

  it("stopRun stops the live role and the run is stopped", async () => {
    let release!: () => void
    script.build = [() => new Promise<Reply>((res) => (release = () => res({ status: "stopped", text: "" }))).then((x) => (w("a.md", "partial"), x))]
    vi.mocked(stopAnswer).mockImplementation(() => release())
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    expect((await startRun("acme", made.run.id, ["one"], deps())).ok).toBe(true)
    const end = Date.now() + 2000
    while (!(await load(made.run.id)).activeChatId && Date.now() < end) await new Promise((res) => setTimeout(res, 2))
    const active = (await load(made.run.id)).activeChatId!
    expect(await stopRun("acme", made.run.id, deps())).toEqual({ ok: true })
    expect(stopAnswer).toHaveBeenCalledWith({ companyId: "acme", chatId: active })
    await _drainForTests()
    const run = await load(made.run.id)
    expect(run).toMatchObject({ status: "stopped", reason: "You pressed Stop." })
    expect(run.touched).toHaveProperty("a.md") // what the builder did before Stop is still the run's
    expect(roleCalls("check")).toHaveLength(0)
    expect(await stopRun("acme", made.run.id, deps())).toMatchObject({ ok: false, status: 409 })
  })

  it("a role answer that ends stopped without stopRun (the idle limit closed it while a card waited) stops the run", async () => {
    script.build = [() => ({ status: "stopped" })]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "stopped", reason: "The team waited too long for an answer on a card." })
  })

  it("reaching a terminal status releases the company lock and adds one local outcome line to the parent chat, replying to the run's turn", async () => {
    levels = ["ask"]
    script.build = [build(() => w("a.md", "x")), build(() => w("new.md", "y"))]
    script.check = [check(true, false), check(true, true)]
    const { runId, turn } = await started()
    expect(await takeCompanyLock("acme", store())).toBe(true)
    await releaseCompanyLock("acme", store())
    const outcome = (await chatTurns()).filter((t): t is AssistantTurn => t.role === "assistant")
    expect(outcome).toHaveLength(1)
    expect(outcome[0]).toMatchObject({ replyTo: turn.id, local: true, status: "finished", text: "The team finished in 2 rounds: 2 files changed." })
    expect((await load(runId)).resolution).toBeUndefined()

    script = { plan: [plan()], build: [() => ({ status: "stopped" })], check: [] }
    const second = await started()
    const lines = (await chatTurns()).filter((t): t is AssistantTurn => t.role === "assistant" && t.replyTo === second.turn.id)
    expect(lines.map((t) => t.text)).toEqual(["The team stopped: The team waited too long for an answer on a card."])
    expect(await takeCompanyLock("acme", store())).toBe(true)
    await releaseCompanyLock("acme", store())
  })

  it("auto-commit only at done, at Auto, with no command, no outside text and nothing under definitions/ or records/", async () => {
    script.build = [build(() => w("a.md", "auto"))]
    script.check = [check(true, true)]
    const one = await started()
    expect(await load(one.runId)).toMatchObject({ status: "done", resolution: "auto-approved" })
    expect(git("log", "-1", "--format=%s")).toBe("Team: Build the pricing page\n")
    expect(git("status", "--porcelain")).toBe("")

    const refusedBecause = async (b: Handler, why: string) => {
      script = { plan: [plan()], build: [b], check: [check(true, true)] }
      const run = await load((await started()).runId)
      expect(run.status, why).toBe("done")
      expect(run.resolution, why).toBeUndefined()
      git("checkout", "-q", "--", ".")
      git("clean", "-qfd")
    }
    await refusedBecause(() => (w("definitions/ontology/company.yaml", "x"), { text: "ok" }), "definitions/")
    await refusedBecause(() => (w("records/funnel/leads.yaml", "x"), { text: "ok" }), "records/")
    await refusedBecause(() => (w("a.md", "cmd"), { text: "ok", ranCommand: true }), "a command ran")
    levels = ["ask"]
    await refusedBecause(() => (w("a.md", "ask"), { text: "ok" }), "Ask level")
  })

  it("approveRun only for a terminal, unresolved run; commits the touched paths, skipping one created and deleted inside the run (Review Focus 3)", async () => {
    levels = ["ask"]
    script.build = [
      build(() => { w("a.md", "approved"); w("tmp.md", "scratch"); rmSync(path.join(repo, "b.md")) }),
      build(() => rmSync(path.join(repo, "tmp.md"))),
    ]
    script.check = [check(true, false), check(true, true)]
    const { runId } = await started()
    const run = await load(runId)
    expect(Object.keys(run.touched).sort()).toEqual(["a.md", "b.md", "tmp.md"])
    expect(await approveRun("acme", runId, deps())).toEqual({ ok: true })
    expect(git("log", "-1", "--format=%s", "--name-status")).toBe("Team: Build the pricing page\n\nM\ta.md\nD\tb.md\n")
    expect(git("status", "--porcelain")).toBe("")
    expect((await load(runId)).resolution).toBe("approved")
    expect(await approveRun("acme", runId, deps())).toMatchObject({ ok: false, status: 409 })
    expect(await undoRun("acme", runId, deps())).toMatchObject({ ok: false, status: 409 })

    script = { plan: [plan()], build: [], check: [] }
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Later" }, deps())
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    expect(await approveRun("acme", made.run.id, deps())).toMatchObject({ ok: false, status: 409 }) // awaiting-start
    expect(await approveRun("acme", randomUUID(), deps())).toMatchObject({ ok: false, status: 404 })
    expect(await cancelRun("acme", made.run.id, deps())).toEqual({ ok: true })
  })

  it("undoRun only for a terminal, unresolved run; restores each touched path the run last left, and leaves alone and names one the person changed since (Review Focus 2)", async () => {
    levels = ["ask"]
    script.build = [build(() => { w("a.md", "builder a"); w("new.md", "builder new"); w("c.md", "builder c"); rmSync(path.join(repo, "b.md")) })]
    script.check = [check(true, true)]
    const { runId } = await started()
    w("c.md", "the person typed this in the terminal")
    const result = await undoRun("acme", runId, deps())
    expect(result).toEqual({ ok: true, leftAlone: ["c.md"] })
    expect(r("a.md")).toBe("a0")
    expect(r("b.md")).toBe("b0")
    expect(has("new.md")).toBe(false)
    expect(r("c.md")).toBe("the person typed this in the terminal")
    expect(await load(runId)).toMatchObject({ resolution: "undone", leftAlone: ["c.md"] })
    expect(await undoRun("acme", runId, deps())).toMatchObject({ ok: false, status: 409 })

    // A saved copy that can't be read: a refusal with its sentence, and nothing changes.
    script = { plan: [plan()], build: [build(() => w("a.md", "again"))], check: [check(true, true)] }
    const second = await started()
    writeFileSync(path.join(runDir("acme", second.runId, store()), "baseline", "state.json"), "{not json")
    expect(await undoRun("acme", second.runId, deps())).toEqual({ ok: false, status: 409, message: "The saved copy of the folder before the run can't be read." })
    expect(r("a.md")).toBe("again")
    expect((await load(second.runId)).resolution).toBeUndefined()
  })

  it("readRun of a non-terminal run with no live controller (Alacrán quit mid-run) saves it stopped and frees the company; Approve and Undo then work from what was saved (Review Focus 4)", async () => {
    const undoId = await crashedRun("building")
    const read = await readRun("acme", undoId, deps())
    expect(read).toMatchObject({ status: "stopped", reason: "Alacrán was closed while the team was working.", live: null })
    expect(await load(undoId)).toMatchObject({ status: "stopped" })
    expect(await runDiff("acme", undoId, deps())).toEqual([{ path: "a.md", before: "a0", after: "changed by the builder" }])
    expect(await undoRun("acme", undoId, deps())).toEqual({ ok: true, leftAlone: [] })
    expect(r("a.md")).toBe("a0")

    const approveId = await crashedRun("checking")
    expect((await readRun("acme", approveId, deps()))?.status).toBe("stopped")
    expect(await approveRun("acme", approveId, deps())).toEqual({ ok: true })
    expect(git("log", "-1", "--format=%s")).toBe("Team: Fix it\n")
    expect(await readRun("acme", randomUUID(), deps())).toBeNull()
  })
})

describe("the parent chat's lock", () => {
  it("createRun refuses while the chat is answering, saving nothing", async () => {
    const lock = chatLockFile(ref, chats())
    mkdirSync(path.dirname(lock), { recursive: true })
    expect(await acquireLock(lock)).toBe(true)
    expect(await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())).toMatchObject({ ok: false, status: 409 })
    await releaseLock(lock)
    expect(await chatTurns()).toEqual([] as ChatTurn[])
    expect(await takeCompanyLock("acme", store())).toBe(true)
  })
})

describe("one change to a run at a time", () => {
  it("Approve and Undo pressed together settle the run once", async () => {
    levels = ["ask"]
    script.build = [build(() => w("a.md", "both"))]
    script.check = [check(true, true)]
    const { runId } = await started()
    const results = await Promise.all([approveRun("acme", runId, deps()), undoRun("acme", runId, deps())])
    expect(results.filter((x) => x.ok)).toHaveLength(1)
    expect(results.find((x) => !x.ok)).toMatchObject({ status: 409, message: "That's already been settled." })
  })
})

describe("review fixes", () => {
  it("recovering a run cut short by a quit never frees the lock another live run holds", async () => {
    const live = await createRun({ companyId: "acme", chatId: CHAT, request: "The live one" }, deps())
    if (!live.ok) throw new Error(live.message)
    await _drainForTests()
    const stale = await crashedRun("building")
    expect((await readRun("acme", stale, deps()))?.status).toBe("stopped")
    expect((await load(live.run.id)).status).toBe("awaiting-start")
    expect(await createRun({ companyId: "acme", chatId: CHAT, request: "A third" }, deps())).toMatchObject({ ok: false, status: 409 })
    expect(await cancelRun("acme", live.run.id, deps())).toEqual({ ok: true })
    expect(await takeCompanyLock("acme", store())).toBe(true)
  })

  it("a run being created is live: a readRun while it is saved never takes it for a quit", async () => {
    let seen: string[] = []
    let creating = true
    const watch = (async () => {
      const dir = path.join(base, "team", "acme")
      while (creating) {
        const { readdirSync } = await import("node:fs")
        for (const id of existsSync(dir) ? readdirSync(dir).filter((n) => n.length === 36) : []) {
          const got = await readRun("acme", id, deps())
          if (got) seen.push(got.status)
        }
        await new Promise((res) => setImmediate(res))
      }
    })()
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())
    creating = false
    await watch
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    expect(seen).not.toContain("stopped")
    expect((await load(made.run.id)).status).toBe("awaiting-start")
    seen = []
  })

  it("a role turn that throws still leaves what the builder wrote in touched", async () => {
    script.build = [() => {
      w("a.md", "written before the crash")
      throw new Error("the session died")
    }]
    const { runId } = await started()
    const run = await load(runId)
    expect(run.status).toBe("failed")
    expect(run.touched).toEqual({ "a.md": await hashOf(repo, "a.md") })
    expect(await undoRun("acme", runId, deps())).toEqual({ ok: true, leftAlone: [] })
    expect(r("a.md")).toBe("a0")
  })

  it("Stop pressed between turns starts nothing more", async () => {
    let stopNext = false
    let runId = ""
    const d = deps({
      agents: async () => {
        if (stopNext) {
          stopNext = false
          expect(await stopRun("acme", runId, d)).toEqual({ ok: true })
        }
        return agents
      },
    })
    script.build = [build(() => { stopNext = true })]
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, d)
    if (!made.ok) throw new Error(made.message)
    runId = made.run.id
    await _drainForTests()
    expect((await startRun("acme", runId, ["one"], d)).ok).toBe(true)
    await _drainForTests()
    expect(roleCalls("check")).toHaveLength(0)
    expect(await load(runId)).toMatchObject({ status: "stopped", reason: "You pressed Stop." })
    expect(await takeCompanyLock("acme", store())).toBe(true)
  })

  it("runDiff is null, not a throw, when the saved copy can't be read", async () => {
    levels = ["ask"]
    script.build = [build()]
    script.check = [check(true, true)]
    const { runId } = await started()
    writeFileSync(path.join(runDir("acme", runId, store()), "baseline", "state.json"), "{not json")
    expect(await runDiff("acme", runId, deps())).toBeNull()
  })

  it("a finished run at Auto that can't save itself says why", async () => {
    script.build = [() => (w("a.md", "cmd"), { text: "ok", ranCommand: true })]
    script.check = [check(true, true)]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "done", heldBecause: "A command ran during the run, so it waits for your OK." })
    expect((await load(runId)).resolution).toBeUndefined()
  })
})

describe("final review fixes", () => {
  it("at Auto, a file the builder's own tools didn't change holds the self-save (2b)", async () => {
    script.build = [() => (w("a.md", "changed, but by no edit step of the builder's"), { text: "ok", edited: [] })]
    script.check = [check(true, true)]
    const { runId } = await started()
    expect(await load(runId)).toMatchObject({ status: "done", heldBecause: "Some files changed that the team's builder didn't change itself, so it waits for your OK." })
    expect((await load(runId)).resolution).toBeUndefined()
    expect(git("status", "--porcelain")).toBe(" M a.md\n")
  })

  it("Approve refuses, changing nothing, when a file changed after the team finished; at Auto the self-save holds instead (3)", async () => {
    levels = ["ask"]
    script.build = [build(() => w("a.md", "the team's"))]
    script.check = [check(true, true)]
    const { runId } = await started()
    w("a.md", "the person's, after the team finished")
    const head = git("rev-parse", "HEAD")
    expect(await approveRun("acme", runId, deps())).toEqual({ ok: false, status: 409, message: "A file changed after the team finished. Look at the changes again." })
    expect(git("rev-parse", "HEAD")).toBe(head)
    expect((await load(runId)).resolution).toBeUndefined()

    levels = ["ask", "auto-edits"]
    let changeNext = false
    script = { plan: [plan()], build: [build(() => w("b.md", "the team's b"))], check: [() => ((changeNext = true), { text: VERDICT(true, true) })] }
    git("checkout", "-q", "--", ".")
    const d = deps({
      agents: async () => {
        if (changeNext) {
          changeNext = false
          w("b.md", "someone else's, before the self-save")
        }
        return agents
      },
    })
    const second = await started(["one", "two"], d)
    expect(await load(second.runId)).toMatchObject({ status: "done", heldBecause: "A file changed after the team finished, so it waits for your OK." })
    expect((await load(second.runId)).resolution).toBeUndefined()
    expect(git("rev-parse", "HEAD")).toBe(head)
  })

  it("after a refused Approve, the next Approve saves the files as the card re-read them; Undo still leaves the person's edit alone (1.6.0 bug 1)", async () => {
    levels = ["ask"]
    script.build = [build(() => { w("a.md", "the team's a"); w("b.md", "the team's b") })]
    script.check = [check(true, true)]
    const { runId } = await started()
    w("a.md", "the person's, after the team finished")
    expect(await approveRun("acme", runId, deps())).toMatchObject({ ok: false, status: 409 })
    // Undo after the refusal still never overwrites what the person wrote.
    expect(await runDiff("acme", runId, deps())).toContainEqual({ path: "a.md", before: "a0", after: "the person's, after the team finished" })
    expect(await approveRun("acme", runId, deps())).toEqual({ ok: true })
    expect(git("show", "HEAD:a.md")).toBe("the person's, after the team finished")
    expect(git("show", "HEAD:b.md")).toBe("the team's b")
    expect(git("status", "--porcelain")).toBe("")

    // Changed again after the refusal: refused again, then accepted at the newest version.
    script = { plan: [plan()], build: [build(() => w("c.md", "the team's c"))], check: [check(true, true)] }
    const second = await started()
    w("c.md", "edit 1")
    expect(await approveRun("acme", second.runId, deps())).toMatchObject({ ok: false, status: 409 })
    w("c.md", "edit 2")
    expect(await approveRun("acme", second.runId, deps())).toMatchObject({ ok: false, status: 409 })
    expect(await approveRun("acme", second.runId, deps())).toEqual({ ok: true })
    expect(git("show", "HEAD:c.md")).toBe("edit 2")

    // Undo after a refusal restores only what the run left as it was.
    script = { plan: [plan()], build: [build(() => { w("a.md", "team again"); w("b.md", "team b again") })], check: [check(true, true)] }
    const third = await started()
    w("a.md", "mine")
    expect(await approveRun("acme", third.runId, deps())).toMatchObject({ ok: false, status: 409 })
    expect(await undoRun("acme", third.runId, deps())).toEqual({ ok: true, leftAlone: ["a.md"] })
    expect(r("a.md")).toBe("mine")
    expect(r("b.md")).toBe("the team's b")
  })

  it("a run held at Auto because a file changed after it finished saves on the person's first Approve (1.6.0 bug 1)", async () => {
    let changeNext = false
    script = { plan: [plan()], build: [build(() => w("b.md", "the team's b"))], check: [() => ((changeNext = true), { text: VERDICT(true, true) })] }
    const d = deps({
      agents: async () => {
        if (changeNext) {
          changeNext = false
          w("b.md", "someone else's, before the self-save")
        }
        return agents
      },
    })
    const { runId } = await started(["one", "two"], d)
    expect(await load(runId)).toMatchObject({ status: "done", heldBecause: "A file changed after the team finished, so it waits for your OK." })
    expect(await approveRun("acme", runId, deps())).toEqual({ ok: true })
    expect(git("show", "HEAD:b.md")).toBe("someone else's, before the self-save")
  })

  /** The app's last sign of life, between what was written before this call and what is written after it. */
  const lastBeat = async (dir: string) => {
    await new Promise((res) => setTimeout(res, 20))
    await touchTurnBefore("acme", path.basename(dir), new Date(), store())
    await new Promise((res) => setTimeout(res, 20))
  }

  it("quit recovery never claims a file written after the app's last sign of life, so Undo leaves it alone (1.6.0 bug 2)", async () => {
    const id = randomUUID()
    const dir = runDir("acme", id, store())
    const state = await treeState(repo)
    await saveBaseline(repo, path.join(dir, "baseline"), state)
    await writeTurnBefore("acme", id, state, store())
    w("a.md", "half-written by the builder")
    await lastBeat(dir)
    w("b.md", "the person's, a moment after the quit")
    w("new.md", "the person's new file, after the quit")
    // Copied in with Finder or cp -p: it keeps the time it was last edited, long before the quit.
    w("copied.md", "the person's older file")
    utimesSync(path.join(repo, "copied.md"), new Date("2026-01-01"), new Date("2026-01-01"))
    rmSync(path.join(repo, "c.md")) // a deletion can't be dated: claimed, and Undo putting it back destroys nothing
    const run: TeamRun = {
      v: 1, id, companyId: "acme", chatId: CHAT, turnId: randomUUID(), request: "Fix it", selection: { agentId: "claude-code", model: "", level: "ask" },
      status: "building", checklist: [{ id: 1, text: "one" }], verdicts: [], round: 1, maxRounds: 3, turns: [], touched: {},
      ranCommand: false, outsideText: false, dirtyAtStart: [], createdAt: "t", updatedAt: "t",
    }
    await writeRun(run, store())
    const read = await readRun("acme", id, deps())
    expect(Object.keys(read!.touched).sort()).toEqual(["a.md", "c.md"])
    expect(read!.reason).toBe("Alacrán was closed while the team was working. These changed around or after that, so they were left as they are: b.md, copied.md, new.md")
    expect(await undoRun("acme", id, deps())).toEqual({ ok: true, leftAlone: [] })
    expect(r("a.md")).toBe("a0")
    expect(r("c.md")).toBe("c0")
    expect(r("b.md")).toBe("the person's, a moment after the quit")
    expect(r("copied.md")).toBe("the person's older file")
    expect(r("new.md")).toBe("the person's new file, after the quit")
  })

  it("quit recovery never claims a folder moved in after the quit, whose files keep their old times, so Undo can't delete it (1.6.0 bug 2)", async () => {
    w("notes/kept.md", "kept0")
    git("add", "-A")
    git("commit", "-qm", "notes")
    const id = randomUUID()
    const dir = runDir("acme", id, store())
    const state = await treeState(repo)
    await saveBaseline(repo, path.join(dir, "baseline"), state)
    await writeTurnBefore("acme", id, state, store())
    const elsewhere = path.join(dir, "elsewhere")
    mkdirSync(elsewhere)
    writeFileSync(path.join(elsewhere, "plan.md"), "the person's, written long ago")
    w("notes/kept.md", "the builder's")
    w("made/new.md", "the builder's new file")
    await lastBeat(dir)
    renameSync(elsewhere, path.join(repo, "notes", "moved-in"))
    await writeRun({
      v: 1, id, companyId: "acme", chatId: CHAT, turnId: randomUUID(), request: "Fix it", selection: { agentId: "claude-code", model: "", level: "ask" },
      status: "building", checklist: [{ id: 1, text: "one" }], verdicts: [], round: 1, maxRounds: 3, turns: [], touched: {},
      ranCommand: false, outsideText: false, dirtyAtStart: [], createdAt: "t", updatedAt: "t",
    }, store())
    // A file the repo already had is still the builder's, though the folder around it changed later.
    expect(Object.keys((await readRun("acme", id, deps()))!.touched).sort()).toEqual(["made/new.md", "notes/kept.md"])
    expect(await undoRun("acme", id, deps())).toEqual({ ok: true, leftAlone: [] })
    expect(r("notes/moved-in/plan.md")).toBe("the person's, written long ago")
    expect(r("notes/kept.md")).toBe("kept0")
    expect(has("made/new.md")).toBe(false)
  })

  it("a builder turn touches its before-state every few seconds while it runs, and stops when it ends (1.6.0 bug 2)", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
    try {
      const now = new Date("2026-12-14T10:00:00Z")
      let mtime: number | null = null
      let id = ""
      script.build = [async (i) => {
        id = i.runId
        w("a.md", "x")
        vi.advanceTimersByTime(HEARTBEAT_MS)
        await new Promise((res) => setTimeout(res, 50))
        mtime = statSync(path.join(runDir("acme", i.runId, store()), "turn-before.json")).mtimeMs
        return { text: "Built." }
      }]
      script.check = [check(true, true)]
      await started(["one", "two"], deps({ now: () => now }))
      expect(mtime).toBe(now.getTime())
      expect(vi.getTimerCount()).toBe(0)
      expect(id).not.toBe("")
    } finally {
      vi.useRealTimers()
    }
  })

  it("a builder turn's before-state is kept on disk during the turn and cleared after it (4)", async () => {
    let seen = false
    script.build = [(i) => {
      seen = existsSync(path.join(runDir("acme", i.runId, store()), "turn-before.json"))
      w("a.md", "x")
      return { text: "Built." }
    }]
    script.check = [check(true, true)]
    const { runId } = await started()
    expect(seen).toBe(true)
    expect(existsSync(path.join(runDir("acme", runId, store()), "turn-before.json"))).toBe(false)
  })

  it("a quit mid builder turn, before touched recorded anything: recovery lists what the turn changed, and Undo restores it (4)", async () => {
    const id = randomUUID()
    const dir = runDir("acme", id, store())
    const state = await treeState(repo)
    await saveBaseline(repo, path.join(dir, "baseline"), state)
    await writeTurnBefore("acme", id, state, store())
    w("a.md", "half-written by the builder")
    w("new.md", "made by the builder")
    await lastBeat(dir)
    const run: TeamRun = {
      v: 1, id, companyId: "acme", chatId: CHAT, turnId: randomUUID(), request: "Fix it", selection: { agentId: "claude-code", model: "", level: "ask" },
      status: "building", checklist: [{ id: 1, text: "one" }], verdicts: [], round: 1, maxRounds: 3, turns: [], touched: {},
      ranCommand: false, outsideText: false, dirtyAtStart: [], createdAt: "t", updatedAt: "t",
    }
    await writeRun(run, store())
    const read = await readRun("acme", id, deps())
    expect(read).toMatchObject({ status: "stopped", touched: { "a.md": await hashOf(repo, "a.md"), "new.md": await hashOf(repo, "new.md") } })
    expect(existsSync(path.join(dir, "turn-before.json"))).toBe(false)
    expect(await undoRun("acme", id, deps())).toEqual({ ok: true, leftAlone: [] })
    expect(r("a.md")).toBe("a0")
    expect(has("new.md")).toBe(false)
  })

  it("a planner that changes files fails the run, naming them, and nothing is put back (5)", async () => {
    script.plan = [() => (w("notes/plan.md", "the planner wrote this"), { text: CHECKLIST("one") })]
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    expect(await load(made.run.id)).toMatchObject({ status: "failed", reason: "The planner changed files, so the team stopped: notes/plan.md", touched: {} })
    expect(r("notes/plan.md")).toBe("the planner wrote this")
  })

  it("key files (secrets/ and .env) are never in touched, the baseline copy or the checker's diff (7)", async () => {
    w(".env", "TOKEN=at-start")
    w("secrets/key.txt", "k-at-start")
    script.build = [build(() => {
      w(".env", "TOKEN=changed")
      w("secrets/key.txt", "k-changed")
      w("a.md", "visible")
    })]
    script.check = [check(true, true)]
    levels = ["ask"]
    const { runId } = await started()
    const run = await load(runId)
    expect(Object.keys(run.touched)).toEqual(["a.md"])
    expect(run.dirtyAtStart).toEqual([])
    const files = path.join(runDir("acme", runId, store()), "baseline", "files")
    expect(existsSync(path.join(files, ".env"))).toBe(false)
    expect(existsSync(path.join(files, "secrets"))).toBe(false)
    const msg = roleCalls("check")[0].message
    for (const s of ["TOKEN", ".env", "secrets/", "k-changed"]) expect(msg).not.toContain(s)
  })

  it("createRun refuses, saving nothing, when the chat's agent can't answer in chat (8)", async () => {
    const d = deps({ engine: { catalogs: async () => [{ ...CLAUDE_CHOICE, agentId: "kiro", label: "Kiro", levels }], readClaudeDefaultLevel: async () => null } })
    expect(await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, d)).toEqual({ ok: false, status: 400, message: "Kiro can't answer in the chat yet. Your message is still here." })
    expect(calls).toHaveLength(0)
    expect(await chatTurns()).toEqual([] as ChatTurn[])
    expect(await takeCompanyLock("acme", store())).toBe(true)
  })

  it("the held-lock refusal suits a run waiting for Start too (9)", async () => {
    const first = await createRun({ companyId: "acme", chatId: CHAT, request: "One" }, deps())
    if (!first.ok) throw new Error(first.message)
    await _drainForTests()
    expect(await createRun({ companyId: "acme", chatId: CHAT, request: "Two" }, deps())).toEqual({ ok: false, status: 409, message: "A team is already working on something in this company. Find its card to Stop or Cancel it." })
    expect(await cancelRun("acme", first.run.id, deps())).toEqual({ ok: true })
  })

  it("Undo leaves alone, and names, a touched path that is a folder now (11)", async () => {
    levels = ["ask"]
    script.build = [build(() => { rmSync(path.join(repo, "b.md")); w("a.md", "team") })]
    script.check = [check(true, true)]
    const { runId } = await started()
    w("b.md/inside.md", "someone made a folder here")
    expect(await undoRun("acme", runId, deps())).toEqual({ ok: true, leftAlone: ["b.md"] })
    expect(r("a.md")).toBe("a0")
    expect(r("b.md/inside.md")).toBe("someone made a folder here")
  })

  it("dirtyAtStart is taken when the plan is ready, and taken again at Start (13)", async () => {
    w("c.md", "unsaved before the plan")
    const made = await createRun({ companyId: "acme", chatId: CHAT, request: "Do it" }, deps())
    if (!made.ok) throw new Error(made.message)
    await _drainForTests()
    expect(await load(made.run.id)).toMatchObject({ status: "awaiting-start", dirtyAtStart: ["c.md"] })
    w("b.md", "unsaved while reading the plan")
    script.build = [build()]
    script.check = [check(true, true)]
    expect(await startRun("acme", made.run.id, ["one"], deps())).toEqual({ ok: true })
    await _drainForTests()
    expect((await load(made.run.id)).dirtyAtStart).toEqual(["b.md", "c.md"])
  })
})
