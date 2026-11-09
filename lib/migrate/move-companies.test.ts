import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, rename as fsRename, stat as fsStat, access } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { planCompanyMoves, applyCompanyMoves, runCompanyMoveOnce, runGuideStripOnce, lockHeldIn, type MoveDeps } from "./move-companies"
import { renameTrustedDir } from "../trust-company-dir"
import type { RegisteredCompany } from "../companies-registry"

let home: string
let dataDir: string
let registryPath: string
let claudeConfigPath: string

const ONE_WORKTREE = (root: string) => `worktree ${root}\nHEAD abc\nbranch refs/heads/main\n\n`

async function makeCompany(name: string, parent = path.join(home, "Alacran")): Promise<string> {
  const root = path.join(parent, name)
  await mkdir(path.join(root, ".git"), { recursive: true })
  await writeFile(path.join(root, "AGENTS.md"), `# ${name}\n`)
  return root
}

async function writeRegistry(companies: RegisteredCompany[]) {
  await writeFile(registryPath, JSON.stringify(companies, null, 2))
}

async function readRegistry(): Promise<RegisteredCompany[]> {
  return JSON.parse(await readFile(registryPath, "utf-8"))
}

const exists = (p: string) => access(p).then(() => true, () => false)

function deps(over: Partial<MoveDeps> = {}): MoveDeps {
  return {
    home,
    registryPath,
    claudeConfigPath,
    exec: async (_cmd, args) => ({ stdout: ONE_WORKTREE(args[1]), stderr: "" }),
    lockHeld: async () => false,
    now: () => new Date("2026-11-08T09:00:00Z"),
    ...over,
  }
}

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "move-companies-home-"))
  dataDir = path.join(home, ".alacran")
  await mkdir(dataDir, { recursive: true })
  registryPath = path.join(dataDir, "companies.json")
  claudeConfigPath = path.join(home, ".claude.json")
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

describe("planCompanyMoves + applyCompanyMoves", () => {
  it("moves a registered child of ~/Alacran to ~/.alacran/companies/<same name> and updates the registry", async () => {
    const root = await makeCompany("acme")
    const other: RegisteredCompany = { id: "o", name: "Other", rootPath: "/somewhere/else" }
    await writeRegistry([other, { id: "a", name: "Acme", rootPath: root, createdByApp: true }])
    await writeFile(claudeConfigPath, JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true } } }))

    const companies = await readRegistry()
    const plan = await planCompanyMoves(companies, deps())
    const outcomes = await applyCompanyMoves(plan, deps())

    const target = path.join(home, ".alacran", "companies", "acme")
    expect(outcomes.find((o) => o.id === "a")).toEqual({ id: "a", from: root, to: target })
    expect(await exists(root)).toBe(false)
    expect(await readFile(path.join(target, "AGENTS.md"), "utf-8")).toBe("# acme\n")
    const reg = await readRegistry()
    expect(reg).toEqual([other, { id: "a", name: "Acme", rootPath: target, createdByApp: true }])
    const config = JSON.parse(await readFile(claudeConfigPath, "utf-8"))
    expect(config.projects[target]).toEqual({ hasTrustDialogAccepted: true })
    expect(config.projects[root]).toBeUndefined()
  })

  it("leaves an external company and a company outside ~/Alacran untouched (not-under-old-folder)", async () => {
    const ext = await makeCompany("ext")
    const outside = await makeCompany("outside", path.join(home, "Projects"))
    const companies: RegisteredCompany[] = [
      { id: "e", name: "Ext", rootPath: ext, kind: "external" },
      { id: "x", name: "Outside", rootPath: outside },
    ]
    await writeRegistry(companies)
    const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, deps()), deps())
    expect(outcomes).toEqual([
      { id: "e", from: ext, skipped: "not-under-old-folder" },
      { id: "x", from: outside, skipped: "not-under-old-folder" },
    ])
    expect(await exists(ext)).toBe(true)
    expect(await exists(outside)).toBe(true)
    expect(await readRegistry()).toEqual(companies)
  })

  it("skips everything when ~/Alacran/.git exists (old-folder-is-a-repo)", async () => {
    const root = await makeCompany("acme")
    await mkdir(path.join(home, "Alacran", ".git"))
    const companies: RegisteredCompany[] = [{ id: "a", name: "Acme", rootPath: root }]
    await writeRegistry(companies)
    const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, deps()), deps())
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "old-folder-is-a-repo" }])
    expect(await exists(root)).toBe(true)
    expect(await readRegistry()).toEqual(companies)
  })

  it("skips a repo whose worktree list has 2 entries (has-worktrees)", async () => {
    const root = await makeCompany("acme")
    const companies: RegisteredCompany[] = [{ id: "a", name: "Acme", rootPath: root }]
    const exec: MoveDeps["exec"] = async () => ({
      stdout: `${ONE_WORKTREE(root)}worktree /elsewhere/wt\nHEAD def\nbranch refs/heads/x\n\n`,
      stderr: "",
    })
    const plan = await planCompanyMoves(companies, deps({ exec }))
    expect(plan).toEqual([{ id: "a", from: root, skipped: "has-worktrees" }])
    await applyCompanyMoves(plan, deps({ exec }))
    expect(await exists(root)).toBe(true)
  })

  it("skips a company whose .git is a file (it is itself a worktree)", async () => {
    const root = path.join(home, "Alacran", "wt")
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, ".git"), "gitdir: /elsewhere/.git/worktrees/wt\n")
    const plan = await planCompanyMoves([{ id: "w", name: "Wt", rootPath: root }], deps())
    expect(plan).toEqual([{ id: "w", from: root, skipped: "has-worktrees" }])
  })

  it("skips when git cannot answer but .git/worktrees exists (fails closed)", async () => {
    const root = await makeCompany("acme")
    await mkdir(path.join(root, ".git", "worktrees", "x"), { recursive: true })
    const exec: MoveDeps["exec"] = async () => {
      throw new Error("git: command not found")
    }
    const plan = await planCompanyMoves([{ id: "a", name: "Acme", rootPath: root }], deps({ exec }))
    expect(plan).toEqual([{ id: "a", from: root, skipped: "has-worktrees" }])
  })

  it("skips when lockHeld returns true (run-in-progress)", async () => {
    const root = await makeCompany("acme")
    const seen: string[] = []
    const lockHeld = async (id: string) => {
      seen.push(id)
      return true
    }
    const plan = await planCompanyMoves([{ id: "a", name: "Acme", rootPath: root }], deps({ lockHeld }))
    expect(plan).toEqual([{ id: "a", from: root, skipped: "run-in-progress" }])
    expect(seen).toEqual(["a"])
  })

  it("target exists → target-exists, both folders unchanged (Review Focus 2)", async () => {
    const root = await makeCompany("acme")
    const target = path.join(home, ".alacran", "companies", "acme")
    await mkdir(target, { recursive: true })
    await writeFile(path.join(target, "theirs.txt"), "keep me")
    const companies: RegisteredCompany[] = [{ id: "a", name: "Acme", rootPath: root }]
    await writeRegistry(companies)
    const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, deps()), deps())
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "target-exists" }])
    expect(await readdir(root)).toEqual([".git", "AGENTS.md"])
    expect(await readdir(target)).toEqual(["theirs.txt"])
    expect(await readRegistry()).toEqual(companies)
  })

  it("target appearing between plan and apply is still never overwritten", async () => {
    const root = await makeCompany("acme")
    const companies: RegisteredCompany[] = [{ id: "a", name: "Acme", rootPath: root }]
    await writeRegistry(companies)
    const plan = await planCompanyMoves(companies, deps())
    // An EMPTY directory: rename(2) would silently replace it on Linux.
    await mkdir(path.join(home, ".alacran", "companies", "acme"), { recursive: true })
    const outcomes = await applyCompanyMoves(plan, deps())
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "target-exists" }])
    expect(await exists(path.join(root, "AGENTS.md"))).toBe(true)
    expect(await readRegistry()).toEqual(companies)
  })

  it("rename throws EXDEV → different-disk, folder and registry unchanged (Review Focus 1)", async () => {
    const root = await makeCompany("acme")
    const companies: RegisteredCompany[] = [{ id: "a", name: "Acme", rootPath: root }]
    await writeRegistry(companies)
    const before = await readFile(registryPath, "utf-8")
    const rename = async () => {
      throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" })
    }
    const d = deps({ fs: { rename, exists, stat: fsStat } })
    const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, d), d)
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "different-disk" }])
    expect(await exists(path.join(root, "AGENTS.md"))).toBe(true)
    expect(await readFile(registryPath, "utf-8")).toBe(before)
  })

  it("any other rename error → rename-failed", async () => {
    const root = await makeCompany("acme")
    const rename = async () => {
      throw Object.assign(new Error("permission denied"), { code: "EACCES" })
    }
    const d = deps({ fs: { rename, exists, stat: fsStat } })
    const outcomes = await applyCompanyMoves(await planCompanyMoves([{ id: "a", name: "Acme", rootPath: root }], d), d)
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "rename-failed" }])
  })

  it("puts the folder back when the registry write fails after the move", async () => {
    const root = await makeCompany("acme")
    const companies: RegisteredCompany[] = [{ id: "a", name: "Acme", rootPath: root }]
    await writeRegistry(companies)
    const before = await readFile(registryPath, "utf-8")
    // Moves folders for real but refuses the registry's temp-file swap.
    const rename = async (from: string, to: string) => {
      if (to === registryPath) throw Object.assign(new Error("disk full"), { code: "ENOSPC" })
      await fsRename(from, to)
    }
    const d = deps({ fs: { rename, exists, stat: fsStat } })
    const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, d), d)
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "rename-failed" }])
    expect(await exists(path.join(root, "AGENTS.md"))).toBe(true)
    expect(await exists(path.join(home, ".alacran", "companies", "acme"))).toBe(false)
    expect(await readFile(registryPath, "utf-8")).toBe(before)
  })

  it("unparseable claudeConfigPath → company still moved, config byte-identical (Review Focus 5)", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const garbage = `{"projects": {"${root}": {"hasTrustDialogAccepted": true}}, oops`
    await writeFile(claudeConfigPath, garbage)
    const companies = await readRegistry()
    const outcomes = await applyCompanyMoves(await planCompanyMoves(companies, deps()), deps())
    const target = path.join(home, ".alacran", "companies", "acme")
    expect(outcomes).toEqual([{ id: "a", from: root, to: target }])
    expect((await readRegistry())[0].rootPath).toBe(target)
    expect(await readFile(claudeConfigPath, "utf-8")).toBe(garbage)
  })

  it("missing claudeConfigPath → company still moved, no config created", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const outcomes = await applyCompanyMoves(await planCompanyMoves(await readRegistry(), deps()), deps())
    expect(outcomes[0].to).toBe(path.join(home, ".alacran", "companies", "acme"))
    expect(await exists(claudeConfigPath)).toBe(false)
  })

  it("compares real paths, so a symlinked home still finds its companies", async () => {
    const realHome = home
    const linkParent = await mkdtemp(path.join(tmpdir(), "move-companies-link-"))
    const linkedHome = path.join(linkParent, "home")
    const { symlink } = await import("node:fs/promises")
    await symlink(realHome, linkedHome)
    try {
      await makeCompany("acme")
      const viaLink = path.join(linkedHome, "Alacran", "acme")
      await writeRegistry([{ id: "a", name: "Acme", rootPath: viaLink }])
      const d = deps({ home: linkedHome })
      const outcomes = await applyCompanyMoves(await planCompanyMoves(await readRegistry(), d), d)
      expect(outcomes).toEqual([{ id: "a", from: viaLink, to: path.join(linkedHome, ".alacran", "companies", "acme") }])
      expect(await exists(path.join(realHome, ".alacran", "companies", "acme", "AGENTS.md"))).toBe(true)
    } finally {
      await rm(linkParent, { recursive: true, force: true })
    }
  })

  it("a symlink in ~/Alacran pointing elsewhere is not a candidate", async () => {
    const real = await makeCompany("real", path.join(home, "Projects"))
    const { symlink } = await import("node:fs/promises")
    await mkdir(path.join(home, "Alacran"), { recursive: true })
    const link = path.join(home, "Alacran", "acme")
    await symlink(real, link)
    const plan = await planCompanyMoves([{ id: "a", name: "Acme", rootPath: link }], deps())
    expect(plan).toEqual([{ id: "a", from: link, skipped: "not-under-old-folder" }])
  })
})

describe("runCompanyMoveOnce", () => {
  it("moves once, returns null the second time, and a re-plan sees the moved company as not-under-old-folder (Review Focus 3)", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const marker = path.join(dataDir, "migration-1.0.json")
    const target = path.join(home, ".alacran", "companies", "acme")

    const first = await runCompanyMoveOnce(deps(), marker)
    expect(first).toEqual([{ id: "a", from: root, to: target }])
    expect(JSON.parse(await readFile(marker, "utf-8"))).toEqual({
      ranAt: "2026-11-08T09:00:00.000Z",
      outcomes: [{ id: "a", from: root, to: target }],
    })

    const markerBefore = await readFile(marker, "utf-8")
    expect(await runCompanyMoveOnce(deps(), marker)).toBeNull()
    expect(await readFile(marker, "utf-8")).toBe(markerBefore)

    const replan = await planCompanyMoves(await readRegistry(), deps())
    expect(replan).toEqual([{ id: "a", from: target, skipped: "not-under-old-folder" }])
    expect(await exists(path.join(target, "AGENTS.md"))).toBe(true)
  })

  it("runGuideStripOnce strips at the company's NEW path, skips external folders, records guide results", async () => {
    const root = await makeCompany("acme")
    const block = "<!-- alacran:operating-guide:start v1 -->\nx\n<!-- alacran:operating-guide:end -->\n"
    await writeFile(path.join(root, "AGENTS.md"), `# acme\n${block}`)
    const ext = path.join(home, "elsewhere")
    await mkdir(ext, { recursive: true })
    await writeFile(path.join(ext, "AGENTS.md"), `# ext\n${block}`)
    await writeRegistry([
      { id: "a", name: "Acme", rootPath: root },
      { id: "e", name: "Ext", rootPath: ext, kind: "external" },
    ])
    const target = path.join(home, ".alacran", "companies", "acme")
    const calls: string[][] = []
    const exec: MoveDeps["exec"] = async (_c, args) => {
      calls.push(args)
      return { stdout: args.includes("worktree") ? ONE_WORKTREE(args[1]) : "", stderr: "" }
    }
    const marker = path.join(dataDir, "migration-1.0.json")
    await runCompanyMoveOnce(deps({ exec }), marker)
    // The strip no longer runs inside the awaited move (I2).
    expect(JSON.parse(await readFile(marker, "utf-8")).guide).toBeUndefined()
    expect(await readFile(path.join(target, "AGENTS.md"), "utf-8")).toContain("operating-guide")
    expect(await runGuideStripOnce(deps({ exec }), marker)).toEqual({ a: "stripped" })
    expect(JSON.parse(await readFile(marker, "utf-8")).guide).toEqual({ a: "stripped" })
    expect(await readFile(path.join(target, "AGENTS.md"), "utf-8")).toBe("# acme\n")
    expect(await readFile(path.join(ext, "AGENTS.md"), "utf-8")).toContain("operating-guide")
    expect(calls.some((a) => a[1] === target && a.includes("commit"))).toBe(true)
  })

  it("writes the marker even when there is nothing to move", async () => {
    const marker = path.join(dataDir, "migration-1.0.json")
    expect(await runCompanyMoveOnce(deps(), marker)).toEqual([])
    expect(await exists(marker)).toBe(true)
  })
})

describe("fix round 1: half-done moves and the registry", () => {
  const marker = () => path.join(dataDir, "migration-1.0.json")
  const target = () => path.join(home, ".alacran", "companies", "acme")

  it("Window A: a kill after the folder rename is finished on the next launch, not orphaned", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    await writeFile(claudeConfigPath, JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true } } }))
    // The state a hard kill leaves: journal written, folder renamed, registry and config not yet.
    await writeFile(path.join(dataDir, "migration-1.0-journal.json"), JSON.stringify([{ id: "a", from: root, to: target() }]))
    await mkdir(path.dirname(target()), { recursive: true })
    await fsRename(root, target())

    const outcomes = await runCompanyMoveOnce(deps(), marker())
    expect(outcomes).toEqual([{ id: "a", from: root, to: target() }])
    expect((await readRegistry())[0].rootPath).toBe(target())
    expect(JSON.parse(await readFile(claudeConfigPath, "utf-8")).projects).toEqual({
      [target()]: { hasTrustDialogAccepted: true },
    })
    expect(await exists(marker())).toBe(true)
  })

  it("Window A: never adopts a same-named folder the journal doesn't say we moved (trust key stays)", async () => {
    // The old folder is gone and an UNRELATED ~/.alacran/companies/acme exists.
    const root = path.join(home, "Alacran", "acme")
    await mkdir(path.join(home, "Alacran"), { recursive: true })
    await mkdir(target(), { recursive: true })
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const config = JSON.stringify({ projects: { [root]: { hasTrustDialogAccepted: true } } })
    await writeFile(claudeConfigPath, config)

    const outcomes = await runCompanyMoveOnce(deps(), marker())
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "not-under-old-folder" }])
    expect((await readRegistry())[0].rootPath).toBe(root)
    expect(await readFile(claudeConfigPath, "utf-8")).toBe(config)
  })

  it("Window A: does not claim a target that another registered company already owns", async () => {
    const root = path.join(home, "Alacran", "acme")
    await mkdir(path.join(home, "Alacran"), { recursive: true })
    await mkdir(target(), { recursive: true })
    const companies: RegisteredCompany[] = [
      { id: "a", name: "Acme", rootPath: root },
      { id: "b", name: "Acme 2", rootPath: target() },
    ]
    const plan = await planCompanyMoves(companies, deps())
    expect(plan[0]).toEqual({ id: "a", from: root, skipped: "not-under-old-folder" })
  })

  it("Window B: registry write AND rollback fail → moved-registry-pending with `to`, no marker, next launch finishes", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const rename = async (from: string, to: string) => {
      if (to === registryPath) throw Object.assign(new Error("disk full"), { code: "ENOSPC" })
      if (from === target()) throw Object.assign(new Error("busy"), { code: "EBUSY" })
      await fsRename(from, to)
    }
    const broken = deps({ fs: { rename, exists, stat: fsStat } })
    const first = await runCompanyMoveOnce(broken, marker())
    expect(first).toEqual([{ id: "a", from: root, to: target(), skipped: "moved-registry-pending" }])
    expect(await exists(path.join(target(), "AGENTS.md"))).toBe(true)
    expect(await exists(marker())).toBe(false)

    const second = await runCompanyMoveOnce(deps(), marker())
    expect(second).toEqual([{ id: "a", from: root, to: target() }])
    expect((await readRegistry())[0].rootPath).toBe(target())
    expect(await exists(marker())).toBe(true)
  })

  it("never writes [] over the registry when the re-read comes back empty; the folder goes back", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const garbage = "{ half-written"
    // The folder rename succeeds, then the registry turns unreadable before the re-read.
    const rename = async (from: string, to: string) => {
      await fsRename(from, to)
      if (to === target()) await writeFile(registryPath, garbage)
    }
    const d = deps({ fs: { rename, exists, stat: fsStat } })
    const outcomes = await applyCompanyMoves(await planCompanyMoves(await readRegistry(), d), d)
    expect(outcomes).toEqual([{ id: "a", from: root, skipped: "rename-failed" }])
    expect(await readFile(registryPath, "utf-8")).toBe(garbage)
    expect(await exists(path.join(root, "AGENTS.md"))).toBe(true)
  })

  it("lockHeldIn treats ANY lock file as held, even one whose writer is dead", async () => {
    const runs = path.join(dataDir, "company-runs")
    const held = lockHeldIn(runs)
    expect(await held("a")).toBe(false)
    await mkdir(path.join(runs, "a"), { recursive: true })
    // A pid that cannot exist: the server is gone, but a detached agent may not be.
    await writeFile(path.join(runs, "a", "company-command.lock"), "999999999")
    expect(await held("a")).toBe(true)
  })
})

describe("final review: startup never hangs on a user repo (I2), and only a readable registry is marked (fold-in)", () => {
  const marker = () => path.join(dataDir, "migration-1.0.json")
  const never: MoveDeps["exec"] = () => new Promise(() => {})

  it("a git call that never returns skips that company with git-timeout, folder and registry untouched", async () => {
    const root = await makeCompany("acme")
    await writeRegistry([{ id: "a", name: "Acme", rootPath: root }])
    const out = await runCompanyMoveOnce(deps({ exec: never, limits: { gitCallMs: 20, moveStepMs: 5_000 } }), marker())
    expect(out).toEqual([{ id: "a", from: root, skipped: "git-timeout" }])
    expect(await exists(root)).toBe(true)
    expect(await readRegistry()).toEqual([{ id: "a", name: "Acme", rootPath: root }])
  })

  it("stops the whole move at its cap: the rest are skipped this launch and no marker is written", async () => {
    const a = await makeCompany("acme")
    const b = await makeCompany("beta")
    await writeRegistry([
      { id: "a", name: "Acme", rootPath: a },
      { id: "b", name: "Beta", rootPath: b },
    ])
    const started = Date.now()
    const out = await runCompanyMoveOnce(deps({ exec: never, limits: { gitCallMs: 10_000, moveStepMs: 50 } }), marker())
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(out?.map((o) => o.skipped)).toEqual(["git-timeout", "out-of-time"])
    expect(await exists(marker())).toBe(false)
    expect(await exists(a)).toBe(true)
    expect(await exists(b)).toBe(true)
  })

  it("an unreadable registry writes no marker, so the move is retried next launch", async () => {
    const root = await makeCompany("acme")
    await writeFile(registryPath, "{ not json")
    expect(await runCompanyMoveOnce(deps(), marker())).toEqual([])
    expect(await exists(marker())).toBe(false)
    expect(await exists(root)).toBe(true)
    expect(await readFile(registryPath, "utf-8")).toBe("{ not json")
  })

  it("a missing registry is a fresh install: nothing to move, marker written", async () => {
    expect(await runCompanyMoveOnce(deps(), marker())).toEqual([])
    expect(await exists(marker())).toBe(true)
  })

  it("the strip's outer limit outlasts a git call that takes longer than gitCallMs (no race with a dying git)", async () => {
    const block = "<!-- alacran:operating-guide:start v1 -->\nx\n<!-- alacran:operating-guide:end -->\n"
    const a = await makeCompany("a", path.join(home, "Projects"))
    await writeFile(path.join(a, "AGENTS.md"), `# a\n${block}`)
    await writeRegistry([{ id: "a", name: "A", rootPath: a }])
    await runCompanyMoveOnce(deps(), marker())
    const slow: MoveDeps["exec"] = (_c, _args) => new Promise((r) => setTimeout(() => r({ stdout: "", stderr: "" }), 100))
    expect(await runGuideStripOnce(deps({ exec: slow, limits: { gitCallMs: 20 } }), marker())).toEqual({ a: "stripped" })
  })

  it("the strip waits for the move marker, maps a hung git to busy, and retries only busy/commit-failed", async () => {
    const block = "<!-- alacran:operating-guide:start v1 -->\nx\n<!-- alacran:operating-guide:end -->\n"
    const out = path.join(home, "Projects")
    const a = await makeCompany("a", out)
    const b = await makeCompany("b", out)
    await writeFile(path.join(a, "AGENTS.md"), `# a\n${block}`)
    await writeRegistry([
      { id: "a", name: "A", rootPath: a },
      { id: "b", name: "B", rootPath: b },
    ])
    const fast = { gitCallMs: 20, moveStepMs: 5_000 }
    expect(await runGuideStripOnce(deps({ exec: never, limits: fast }), marker())).toBeNull()

    await runCompanyMoveOnce(deps(), marker())
    expect(await runGuideStripOnce(deps({ exec: never, limits: fast }), marker())).toEqual({ a: "busy", b: "absent" })
    expect(await readFile(path.join(a, "AGENTS.md"), "utf-8")).toBe(`# a\n${block}`)

    // Next launch: only the busy one is tried again.
    const seen: string[] = []
    const ok: MoveDeps["exec"] = async (_c, args) => (seen.push(args[1]), { stdout: "", stderr: "" })
    expect(await runGuideStripOnce(deps({ exec: ok }), marker())).toEqual({ a: "stripped", b: "absent" })
    expect(new Set(seen)).toEqual(new Set([a]))
    expect(JSON.parse(await readFile(marker(), "utf-8")).guide).toEqual({ a: "stripped", b: "absent" })

    // Everything final: nothing runs at all.
    expect(await runGuideStripOnce(deps({ exec: never }), marker())).toBeNull()
  })
})

describe("renameTrustedDir", () => {
  it("moves the projects key and keeps every other key", async () => {
    const from = path.join(home, "Alacran", "acme")
    const to = path.join(home, ".alacran", "companies", "acme")
    await writeFile(
      claudeConfigPath,
      JSON.stringify({
        numStartups: 42,
        projects: {
          "/a/other": { hasTrustDialogAccepted: false, allowedTools: ["x"] },
          [from]: { hasTrustDialogAccepted: true, mcpServers: { m: {} } },
        },
      })
    )
    expect(await renameTrustedDir(from, to, claudeConfigPath)).toBe(true)
    expect(JSON.parse(await readFile(claudeConfigPath, "utf-8"))).toEqual({
      numStartups: 42,
      projects: {
        "/a/other": { hasTrustDialogAccepted: false, allowedTools: ["x"] },
        [to]: { hasTrustDialogAccepted: true, mcpServers: { m: {} } },
      },
    })
  })

  it("returns false and leaves the file alone when there is no entry, it is unparseable, or missing", async () => {
    const original = JSON.stringify({ projects: { "/x": {} } })
    await writeFile(claudeConfigPath, original)
    expect(await renameTrustedDir("/nope", "/to", claudeConfigPath)).toBe(false)
    expect(await readFile(claudeConfigPath, "utf-8")).toBe(original)

    await writeFile(claudeConfigPath, "{ not json")
    expect(await renameTrustedDir("/x", "/to", claudeConfigPath)).toBe(false)
    expect(await readFile(claudeConfigPath, "utf-8")).toBe("{ not json")

    await rm(claudeConfigPath)
    expect(await renameTrustedDir("/x", "/to", claudeConfigPath)).toBe(false)
    expect(await exists(claudeConfigPath)).toBe(false)
  })

  it("never overwrites an existing entry for the destination", async () => {
    const original = JSON.stringify({ projects: { "/from": { a: 1 }, "/to": { b: 2 } } })
    await writeFile(claudeConfigPath, original)
    expect(await renameTrustedDir("/from", "/to", claudeConfigPath)).toBe(false)
    expect(await readFile(claudeConfigPath, "utf-8")).toBe(original)
  })
})
