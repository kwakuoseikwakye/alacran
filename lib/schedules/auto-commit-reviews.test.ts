import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { Agent } from "../adapters/types"
import type { Level } from "../chat-engine/types"
import type { PendingReview } from "../company-commands/pending-reviews"
import { afterAutoCommit } from "../os/preferences/outcome-hooks"
import { _resetAutoCommitForTests, autoCommitReviews, markReviewWaiting, TRANSIENT_TICKS, type AutoCommitDeps } from "./auto-commit-reviews"
import type { CommitFinishedRunOptions } from "./schedules-impl"

// Owner, 2026-12-12: "the divs are the git changes" should save themselves at Auto. Every seam is injected: nothing
// here reads the real app data, commits in a real repo or writes outside a temp folder.
const acme = { id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" } as unknown as Agent
const plain = { id: "plain", name: "Plain", rootPath: "/companies/plain", kind: "report-log" } as unknown as Agent
const changed = (newText = "a note") => ({ changed: true as const, outputPath: "notes/company/sessions/n.md", oldText: "", newText, extraFiles: [], strays: [] })

type Commit = NonNullable<AutoCommitDeps["commit"]>
function deps(over: { level?: Level; reviews?: PendingReview[]; commit?: Commit; agents?: Agent[] } = {}) {
  const commits: { agentId: string; commandId: string; opts: CommitFinishedRunOptions }[] = []
  const waiting: [string, string, string][] = []
  const listed: Agent[][] = []
  const d: AutoCommitDeps = {
    agents: async () => over.agents ?? [acme, plain],
    levelOf: async () => over.level ?? "auto-edits",
    listReviews: async (agents) => (listed.push(agents), over.reviews ?? []),
    commit: async (agentId, commandId, opts) => (commits.push({ agentId, commandId, opts }), over.commit ? over.commit(agentId, commandId, opts) : { committed: true, message: "Committed" }),
    markWaiting: async (a, c, s) => void waiting.push([a, c, s]),
  }
  return { d, commits, waiting, listed }
}

beforeEach(() => _resetAutoCommitForTests())

describe("autoCommitReviews", () => {
  it("AC9: at Auto a finished run-locked review is committed once, through afterAutoCommit", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "decision" }] })
    expect(await autoCommitReviews(t.d)).toBe(1)
    expect(t.commits).toHaveLength(1)
    expect(t.commits[0]).toMatchObject({ agentId: "acme", commandId: "decision" })
    expect(t.commits[0].opts.afterCommit).toBe(afterAutoCommit)
    expect(t.commits[0].opts.ready!(changed())).toBe(true)
    expect(t.waiting).toEqual([])
  })

  it("AC9: a run still going (null) writes nothing and is tried again next tick", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "digest" }], commit: async () => null })
    expect(await autoCommitReviews(t.d)).toBe(0)
    expect(t.waiting).toEqual([])
    await autoCommitReviews(t.d)
    expect(t.commits).toHaveLength(2)
  })

  it("AC9: a session note or delegated task commits on the tick after it stopped changing, and waits while it changes", async () => {
    for (const commandId of ["session-note", "delegate-task"]) {
      _resetAutoCommitForTests()
      let text = "first draft"
      // A stand-in for commitFinishedRun: asks `ready`, and commits only when it says yes.
      const commit: Commit = async (_a, _c, opts) => (opts.ready!(changed(text)) ? { committed: true, message: "Committed" } : null)
      const t = deps({ reviews: [{ agentId: "acme", commandId }], commit })
      expect(await autoCommitReviews(t.d), `${commandId} tick 1`).toBe(0)
      text = "first draft, longer"
      expect(await autoCommitReviews(t.d), `${commandId} tick 2: changed`).toBe(0)
      expect(await autoCommitReviews(t.d), `${commandId} tick 3: unchanged`).toBe(1)
    }
  })

  it("AC9: only command-set companies at Auto are swept", async () => {
    const t = deps({ agents: [acme, plain] })
    await autoCommitReviews(t.d)
    expect(t.listed).toEqual([[acme]])
  })

  it("AC11: at Ask nothing is committed and the reviews are not even listed", async () => {
    const t = deps({ level: "ask", reviews: [{ agentId: "acme", commandId: "digest" }] })
    expect(await autoCommitReviews(t.d)).toBe(0)
    expect(t.commits).toEqual([])
    expect(t.listed).toEqual([])
  })

  it("AC10: a refusal writes its sentence onto the review, and the same refusal again writes nothing", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "check-messages" }], commit: async () => ({ committed: false, message: "Waiting for you — outside text." }) })
    await autoCommitReviews(t.d)
    // Design r0: the tray already says "Waited for you", so the stored sentence drops the prefix.
    expect(t.waiting).toEqual([["acme", "check-messages", "Outside text."]])
    const again = deps({ reviews: [{ agentId: "acme", commandId: "check-messages", waiting: "Outside text." }], commit: async () => ({ committed: false, message: "Waiting for you — outside text." }) })
    await autoCommitReviews(again.d)
    expect(again.waiting).toEqual([])
  })

  // Owner, 2026-12-14: a review that waited sat in the tray for good, because the sweep never looked at it again.
  it("a review that waited is tried again, and saves once its reason has gone", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "session-note", waiting: "This run also changed 97 file(s) outside its own folder" }] })
    expect(await autoCommitReviews(t.d)).toBe(1)
    expect(t.commits).toHaveLength(1)
  })

  // Code review r0: a lock someone else holds, or git's index.lock, is "not now", not a reason to wait for a person.
  it("a transient 'not now' or a throw is retried next tick, and written only once it has lasted", async () => {
    for (const commit of [
      async () => ({ committed: false, message: "Changes are still being prepared. Review again when the work finishes.", transient: true as const }),
      async () => { throw new Error("fatal: Unable to create '.git/index.lock': File exists.") },
    ] as Commit[]) {
      _resetAutoCommitForTests()
      const t = deps({ reviews: [{ agentId: "acme", commandId: "decision" }], commit })
      for (let i = 1; i < TRANSIENT_TICKS; i++) await autoCommitReviews(t.d)
      expect(t.waiting).toEqual([])
      expect(t.commits).toHaveLength(TRANSIENT_TICKS - 1)
      await autoCommitReviews(t.d)
      expect(t.waiting).toHaveLength(1)
    }
  })

  it("a transient failure that then commits leaves nothing behind", async () => {
    let n = 0
    const t = deps({ reviews: [{ agentId: "acme", commandId: "decision" }], commit: async () => (++n === 1 ? { committed: false, message: "busy", transient: true } : { committed: true, message: "Committed" }) })
    expect(await autoCommitReviews(t.d)).toBe(0)
    expect(await autoCommitReviews(t.d)).toBe(1)
    expect(t.waiting).toEqual([])
  })

  it("AC10: a sweep that keeps throwing leaves a sentence instead of hiding the review", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "digest" }], commit: async () => { throw new Error("git broke") } })
    for (let i = 0; i < TRANSIENT_TICKS; i++) await autoCommitReviews(t.d)
    expect(t.waiting).toEqual([["acme", "digest", "Couldn't save this on its own: git broke"]])
  })

  // Security r0: the unattended commit runs with the repo's hooks and fsmonitor off, and says it is the Auto sweep.
  it("commits with hooks and fsmonitor off, as the Auto sweep", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "decision" }] })
    await autoCommitReviews(t.d)
    expect(t.commits[0].opts.atAuto).toBe(true)
    const calls: string[][] = []
    const hardened = deps({ reviews: [{ agentId: "acme", commandId: "decision" }] })
    hardened.d.gitExec = async (_c, args) => (calls.push(args), { stdout: "", stderr: "" })
    await autoCommitReviews(hardened.d)
    await hardened.commits[0].opts.execFn!("git", ["-C", "/r", "commit", "-m", "x"])
    expect(calls).toEqual([["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-C", "/r", "commit", "-m", "x"]])
  })
})

describe("markReviewWaiting", () => {
  let dataRoot: string
  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(os.tmpdir(), "auto-commit-"))
    await mkdir(path.join(dataRoot, "acme"), { recursive: true })
  })
  afterEach(async () => rm(dataRoot, { recursive: true, force: true }))

  it("writes the sentence onto the run record, keeping every other field, and leaves no lock behind", async () => {
    const file = path.join(dataRoot, "acme", "refresh.run.json")
    await writeFile(file, JSON.stringify({ commandId: "refresh", before: "x" }))
    await markReviewWaiting("acme", "refresh", "Waiting for you.", dataRoot)
    expect(JSON.parse(await readFile(file, "utf-8"))).toEqual({ commandId: "refresh", before: "x", autoCommitWaiting: "Waiting for you." })
    expect((await readdir(path.join(dataRoot, "acme"))).sort()).toEqual(["refresh.run.json"])
  })

  it("a record that is gone (approved or discarded meanwhile) stays gone", async () => {
    await markReviewWaiting("acme", "refresh", "Waiting for you.", dataRoot)
    expect(await readdir(path.join(dataRoot, "acme"))).toEqual([])
  })
})

describe("afterAutoCommit (AC12)", () => {
  it("marks the first save, and records no approval for preference learning", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "auto-commit-hook-"))
    try {
      vi.useFakeTimers({ toFake: ["Date"] })
      await afterAutoCommit(dir)
      expect(await readdir(dir)).toEqual(["first-run.json"])
      expect(JSON.parse(await readFile(path.join(dir, "first-run.json"), "utf-8")).firstSavedAt).toEqual(expect.any(String))
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
