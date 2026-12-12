import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { Agent } from "../adapters/types"
import type { Level } from "../chat-engine/types"
import type { PendingReview } from "../company-commands/pending-reviews"
import { afterAutoCommit } from "../os/preferences/outcome-hooks"
import { _resetAutoCommitForTests, autoCommitReviews, markReviewWaiting, type AutoCommitDeps } from "./auto-commit-reviews"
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
    const t = deps({ reviews: [{ agentId: "acme", commandId: "digest" }] })
    expect(await autoCommitReviews(t.d)).toBe(1)
    expect(t.commits).toHaveLength(1)
    expect(t.commits[0]).toMatchObject({ agentId: "acme", commandId: "digest" })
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

  it("AC10: a refusal writes its sentence onto the review, and a review that already waited is not retried", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "check-messages" }], commit: async () => ({ committed: false, message: "Waiting for you — outside text." }) })
    await autoCommitReviews(t.d)
    expect(t.waiting).toEqual([["acme", "check-messages", "Waiting for you — outside text."]])
    const again = deps({ reviews: [{ agentId: "acme", commandId: "check-messages", waiting: "Waiting for you — outside text." }] })
    await autoCommitReviews(again.d)
    expect(again.commits).toEqual([])
  })

  it("AC10: a sweep that throws leaves a sentence instead of hiding the review", async () => {
    const t = deps({ reviews: [{ agentId: "acme", commandId: "digest" }], commit: async () => { throw new Error("git broke") } })
    await autoCommitReviews(t.d)
    expect(t.waiting).toEqual([["acme", "digest", "Couldn't save this on its own: git broke"]])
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
