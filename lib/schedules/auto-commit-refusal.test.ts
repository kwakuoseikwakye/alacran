import { describe, it, expect, vi, afterEach } from "vitest"

/**
 * Auto-commit is the one path where nobody reads the diff, so it is the one
 * path that must refuse anything it cannot fully account for.
 *
 * These pin the two refusals. They are separated from schedules-impl.test.ts
 * because each needs its own module mocks for the result reader, and the
 * existing suite's tests deliberately inject a fake sweepFn instead.
 */
afterEach(() => {
  vi.resetModules()
  vi.restoreAllMocks()
})

async function loadWith(result: unknown, commitSpy = vi.fn()) {
  vi.doMock("../get-effective-agents", () => ({
    getEffectiveAgents: async () => [{ id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" }],
  }))
  vi.doMock("../company-commands/run-lock", () => ({
    checkRunLockStatus: async () => ({ running: false }),
  }))
  vi.doMock("../company-commands/company-command-result-impl", () => ({
    getCompanyCommandResultImpl: async () => result,
  }))
  vi.doMock("../company-commands/commit-company-command-result-impl", () => ({
    commitCompanyCommandResultImpl: commitSpy.mockResolvedValue({ committed: true, message: "Committed" }),
  }))
  const mod = await import("./schedules-impl")
  return { commitFinishedRun: mod.commitFinishedRun, commitSpy }
}

describe("commitFinishedRun", () => {
  it("commits when the run stayed inside its own folder", async () => {
    const { commitFinishedRun, commitSpy } = await loadWith({
      changed: true,
      outputPath: "notes/company/digests/d.md",
      oldText: "",
      newText: "x",
      extraFiles: [],
      strays: [],
    })
    const outcome = await commitFinishedRun("acme", "digest")
    expect(outcome?.committed).toBe(true)
    expect(commitSpy).toHaveBeenCalledOnce()
  })

  it("refuses, and does not commit, when the run touched files outside its folder", async () => {
    const { commitFinishedRun, commitSpy } = await loadWith({
      changed: true,
      outputPath: "notes/company/digests/d.md",
      oldText: "",
      newText: "x",
      extraFiles: [],
      strays: ["HACKED.md", "src/index.ts"],
    })
    const outcome = await commitFinishedRun("acme", "digest")
    expect(outcome?.committed).toBe(false)
    expect(outcome?.message).toMatch(/waiting for you/i)
    expect(outcome?.message).toContain("HACKED.md")
    expect(commitSpy).not.toHaveBeenCalled()
  })

  /** "Couldn't tell" is not "nothing strayed". Unattended commit is exactly
   *  where treating unknown as clean would cost the most. */
  it("refuses when it could not determine what else changed", async () => {
    const { commitFinishedRun, commitSpy } = await loadWith({
      changed: true,
      outputPath: "notes/company/digests/d.md",
      oldText: "",
      newText: "x",
      extraFiles: [],
      strays: null,
    })
    const outcome = await commitFinishedRun("acme", "digest")
    expect(outcome?.committed).toBe(false)
    expect(outcome?.message).toMatch(/couldn't verify/i)
    expect(commitSpy).not.toHaveBeenCalled()
  })

  /** v240: a person's field is never overwritten with nobody looking. */
  it("refuses when the run changed a field people own in a records file", async () => {
    const before = "schema_version: 1\nhuman_fields: [notes]\nrecords:\n  - { id: l1, name: A, notes: call Tuesday }\n"
    const after = "schema_version: 1\nhuman_fields: [notes]\nrecords:\n  - { id: l1, name: A, notes: '' }\n"
    const { commitFinishedRun, commitSpy } = await loadWith({
      changed: true,
      outputPath: "records/leads.yaml",
      oldText: before,
      newText: after,
      extraFiles: [],
      strays: [],
    })
    const outcome = await commitFinishedRun("acme", "sync-funnel")
    expect(outcome?.committed).toBe(false)
    expect(outcome?.message).toContain("changed notes on l1")
    expect(commitSpy).not.toHaveBeenCalled()
  })
})

// Owner, 2026-12-12: at Auto a finished run's diff saves itself through this same path, so its refusals are the
// whole safety story for reviews nobody reads.
describe("commitFinishedRun: the Auto sweep's options and refusals", () => {
  const clean = { changed: true, outputPath: "notes/company/sessions/n.md", oldText: "", newText: "a note", extraFiles: [], strays: [] }

  it("refuses an untrustedInput command without calling commit", async () => {
    for (const id of ["check-messages", "check-inbox", "refresh", "learn-preferences"]) {
      const { commitFinishedRun, commitSpy } = await loadWith({ ...clean, outputPath: "notes/company/messages/m.md" })
      const outcome = await commitFinishedRun("acme", id)
      expect(outcome?.committed, id).toBe(false)
      expect(outcome?.message).toMatch(/outside this company/)
      expect(commitSpy).not.toHaveBeenCalled()
      vi.resetModules()
    }
  })

  it("refuses a run that also changed company facts, with a sentence that says so", async () => {
    const { commitFinishedRun, commitSpy } = await loadWith({ ...clean, ownedFiles: [{ path: "definitions/ontology/company.yaml", oldText: "a", newText: "b", isNew: false }] })
    const outcome = await commitFinishedRun("acme", "session-note")
    expect(outcome).toEqual({ committed: false, message: expect.stringContaining("definitions/ontology/company.yaml") })
    expect(commitSpy).not.toHaveBeenCalled()
  })

  it("refuses a session note that proposes fact changes", async () => {
    const note = "# Session\n\n## Proposed fact changes\n- fact | price | 40 | was: 30 | \"forty now\"\n"
    const { commitFinishedRun, commitSpy } = await loadWith({ ...clean, newText: note })
    const outcome = await commitFinishedRun("acme", "session-note")
    expect(outcome?.committed).toBe(false)
    expect(outcome?.message).toMatch(/proposes changes to your company facts/)
    expect(commitSpy).not.toHaveBeenCalled()
  })

  it("with `ready`: unchanged is 'not yet' (null), never a refusal; a false answer is null too", async () => {
    let mod = await loadWith({ changed: false, message: "No changes produced.", strays: [] })
    expect(await mod.commitFinishedRun("acme", "session-note", { ready: () => true })).toBeNull()
    expect(await mod.commitFinishedRun("acme", "session-note")).toEqual({ committed: false, message: "No changes produced." })
    vi.resetModules()
    mod = await loadWith(clean)
    expect(await mod.commitFinishedRun("acme", "session-note", { ready: () => false })).toBeNull()
    expect(mod.commitSpy).not.toHaveBeenCalled()
  })

  // Security r0: digest reads notes/company/** including the outside-text folders, so at Auto it waits. Schedules
  // (no atAuto) are unchanged.
  it("at Auto refuses digest, which reads the notes holding outside text; a schedule's call still commits it", async () => {
    let mod = await loadWith({ ...clean, outputPath: "notes/company/digests/d.md" })
    const outcome = await mod.commitFinishedRun("acme", "digest", { atAuto: true })
    expect(outcome?.committed).toBe(false)
    expect(outcome?.message).toMatch(/messages and emails people outside this company wrote/)
    expect(mod.commitSpy).not.toHaveBeenCalled()
    vi.resetModules()
    mod = await loadWith({ ...clean, outputPath: "docs/decisions/x.md" })
    expect((await mod.commitFinishedRun("acme", "decision", { atAuto: true }))?.committed).toBe(true)
    vi.resetModules()
    mod = await loadWith({ ...clean, outputPath: "notes/company/digests/d.md" })
    expect((await mod.commitFinishedRun("acme", "digest"))?.committed).toBe(true)
  })

  // The screens that start these two say nothing is saved until you approve it.
  it.each([
    ["define-company", "definitions/ontology/company.yaml"],
    ["orientation", "notes/company/orientation/o.md"],
  ])("at Auto refuses %s, whose screen promises you read it first; a schedule's call still commits it", async (id, outputPath) => {
    let mod = await loadWith({ ...clean, outputPath })
    const outcome = await mod.commitFinishedRun("acme", id, { atAuto: true })
    expect(outcome).toEqual({ committed: false, message: expect.stringMatching(/^Waiting for you — /) })
    expect(mod.commitSpy).not.toHaveBeenCalled()
    vi.resetModules()
    mod = await loadWith({ ...clean, outputPath })
    expect((await mod.commitFinishedRun("acme", id))?.committed).toBe(true)
  })

  it.each(["sync-funnel", "sync-finances", "sync-content"])("at Auto refuses %s, which scans the notes holding outside text", async (id) => {
    const { commitFinishedRun, commitSpy } = await loadWith({ ...clean, outputPath: "records/x.yaml" })
    const outcome = await commitFinishedRun("acme", id, { atAuto: true })
    expect(outcome?.committed).toBe(false)
    expect(outcome?.message).toMatch(/messages and emails people outside this company wrote/)
    expect(commitSpy).not.toHaveBeenCalled()
  })

  it("waitsAtAuto, which the daily-run panel words itself by, agrees with what really happens to every job", async () => {
    const { COMPANY_COMMANDS, waitsAtAuto } = await import("../company-commands/registry")
    const { DEPARTMENT_COMMANDS } = await import("../os/departments/commands")
    const { commitFinishedRun } = await loadWith(clean)
    for (const c of [...COMPANY_COMMANDS, ...DEPARTMENT_COMMANDS]) {
      expect((await commitFinishedRun("acme", c.id, { atAuto: true }))?.committed, c.id).toBe(!waitsAtAuto(c))
    }
  })

  it("passes the commit's exec through, so the Auto sweep's commit runs with hooks off", async () => {
    const execFn = vi.fn()
    const mod = await loadWith(clean)
    await mod.commitFinishedRun("acme", "session-note", { ready: () => true, execFn })
    expect(mod.commitSpy.mock.calls[0][3]).toBe(execFn)
  })

  it("passes afterCommit through; with no options the commit is called with today's three arguments", async () => {
    const afterCommit = vi.fn(async () => {})
    let mod = await loadWith(clean)
    expect(await mod.commitFinishedRun("acme", "session-note", { ready: () => true, afterCommit })).toEqual({ committed: true, message: "Committed" })
    expect(mod.commitSpy.mock.calls[0][0]).toBe("session-note")
    expect(mod.commitSpy.mock.calls[0][6]).toBe(afterCommit)
    vi.resetModules()
    mod = await loadWith({ ...clean, outputPath: "notes/company/digests/d.md" })
    await mod.commitFinishedRun("acme", "digest")
    expect(mod.commitSpy).toHaveBeenCalledWith("digest", "notes/company/digests/d.md", "acme")
  })

  // Owner, 2026-12-14: at Auto the chat and the Terminal work the same way. The commit is pathspec-scoped to the run's
  // own documents, so other changed files (usually the person's own work) never ride along and never stop the save.
  it("at Auto, commits despite other changed files or not being able to tell", async () => {
    const strays = await loadWith({ changed: true, outputPath: "notes/company/sessions/n.md", oldText: "", newText: "a note", extraFiles: [], strays: ["src/app.ts"] })
    expect((await strays.commitFinishedRun("acme", "session-note", { atAuto: true }))?.committed).toBe(true)
    expect(strays.commitSpy).toHaveBeenCalledOnce()
    vi.resetModules()
    const unknown = await loadWith({ changed: true, outputPath: "notes/company/sessions/n.md", oldText: "", newText: "a note", extraFiles: [], strays: null })
    expect((await unknown.commitFinishedRun("acme", "session-note", { atAuto: true }))?.committed).toBe(true)
  })
})
