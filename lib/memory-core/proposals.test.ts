import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { COMPANY_FILE, OTHER_FACTS_KEY, readFacts } from "./company-file"
import { isUnfilled } from "./unfilled"
import { TURN_ID } from "@/lib/chat/thread"
import {
  CHAT_ID,
  countPendingProposals,
  discardProposal,
  keepProposal,
  listProposals,
  proposeFactChange,
  readMemory,
  type MemoryCoreDeps,
} from "./proposals"

const STARTER_PATH = path.join(process.cwd(), "templates/company-starter/docs/templates/ontology-starter.yaml")
const PROFILE = `version: 1
status: draft
company_summary:
  name: Acme Bakes
  domain: We cater events in Accra. # the old line
  primary_bottleneck: <<TODO>>
customer:
  segments:
    - id: brides
      job_to_be_done: <<TODO>>
`

let base: string
let root: string
let other: string
let storeDir: string
let runDataRoot: string
let git: string[][]
let ids: number

const agents = () => [
  { id: "acme", name: "Acme Bakes", rootPath: root, kind: "command-set" as const },
  { id: "side", name: "Side project", rootPath: other, kind: "external" as const },
]

function deps(over: Partial<MemoryCoreDeps> = {}): MemoryCoreDeps {
  return {
    agents: async () => agents(),
    storeDir,
    runDataRoot,
    execFile: async (_cmd, args) => {
      git.push(args)
      return { stdout: "", stderr: "" }
    },
    now: () => new Date("2026-11-05T10:00:00.000Z"),
    newId: () => `id-${++ids}`,
    sleep: () => new Promise((r) => setImmediate(r)),
    starterPath: STARTER_PATH,
    ...over,
  }
}

const profilePath = () => path.join(root, COMPANY_FILE)
const storePath = () => path.join(storeDir, "acme", "proposals.json")
const exists = (p: string) => stat(p).then(() => true, () => false)

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const p = path.join(entry.parentPath, entry.name)
    out[path.relative(dir, p)] = await readFile(p, "utf-8")
  }
  return out
}

async function propose(value: string, field = "company_summary.domain", extra: Record<string, unknown> = {}, d = deps()) {
  const r = await proposeFactChange("acme", { changes: [{ field, value }], reason: "you said so", origin: "chat", ...extra }, d)
  if (!r.ok) throw new Error(r.message)
  return r.proposal
}

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "alacran-core-"))
  root = path.join(base, "acme")
  other = path.join(base, "side")
  storeDir = path.join(base, "data", "memory-proposals")
  runDataRoot = path.join(base, "data", "company-runs")
  await mkdir(path.dirname(path.join(root, COMPANY_FILE)), { recursive: true })
  await mkdir(other, { recursive: true })
  await writeFile(profilePath(), PROFILE)
  git = []
  ids = 0
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe("AC1: the core needs only a company id, the change and seams", () => {
  it("reads, proposes, lists, keeps with an edit, and discards", async () => {
    const memory = await readMemory("acme", deps())
    expect(memory.facts.find((f) => f.field === "company_summary.domain")?.value).toBe("We cater events in Accra.")

    const first = await propose("We bake wedding cakes in Accra.")
    expect((await listProposals("acme", { status: "pending" }, deps())).map((p) => p.id)).toEqual([first.id])

    const kept = await keepProposal("acme", first.id, ["We bake and deliver wedding cakes in Accra."], deps())
    expect(kept).toMatchObject({ ok: true, already: false })
    expect((await listProposals("acme", { status: "kept" }, deps()))[0].changes[0].now).toBe("We bake and deliver wedding cakes in Accra.")
    expect((await readMemory("acme", deps())).facts.find((f) => f.field === "company_summary.domain")?.value).toBe(
      "We bake and deliver wedding cakes in Accra."
    )

    const second = await propose("Brides who want cakes delivered", "customer.segments.0.job_to_be_done")
    expect(await discardProposal("acme", second.id, deps())).toMatchObject({ ok: true })
    expect(await countPendingProposals("acme", deps())).toBe(0)
  })

  it("imports nothing from the UI, the app routes or the chat", async () => {
    const dir = path.join(process.cwd(), "lib/memory-core")
    for (const name of (await readdir(dir)).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
      const src = await readFile(path.join(dir, name), "utf-8")
      expect(src, name).not.toMatch(/from ["'](@\/components\/|@\/app\/|@\/lib\/chat|\.\.\/chat|\.\.\/\.\.\/(app|components)\/)/)
    }
  })
})

describe("AC2: readMemory returns data, not a prompt", () => {
  it("gives every fact with its field path and full value, and the decisions and notes it includes", async () => {
    const long = "x".repeat(300)
    await writeFile(profilePath(), PROFILE.replace("<<TODO>>\ncustomer", `${long}\ncustomer`))
    await mkdir(path.join(root, "docs/decisions"), { recursive: true })
    await mkdir(path.join(root, "notes/company/sessions"), { recursive: true })
    await writeFile(path.join(root, "docs/decisions/2026-10-12-pricing.md"), "# Pricing\n")
    await writeFile(path.join(root, "docs/decisions/README.md"), "about")
    await writeFile(path.join(root, "notes/company/sessions/2026-11-01-call.md"), "# Call\n")
    const memory = await readMemory("acme", deps())
    expect(memory.factsReason).toBeUndefined()
    expect(memory.facts).toContainEqual({ field: "company_summary.primary_bottleneck", label: "What's holding the business back", value: long })
    expect(memory.files).toEqual([
      { path: "docs/decisions/2026-10-12-pricing.md", kind: "decision", date: "2026-10-12" },
      { path: "notes/company/sessions/2026-11-01-call.md", kind: "note", date: "2026-11-01" },
    ])
  })

  it("a missing or unparseable company file gives no facts and a plain reason, never a throw", async () => {
    await rm(profilePath())
    expect(await readMemory("acme", deps())).toMatchObject({ facts: [], factsReason: expect.stringMatching(/no company file/) })
    await writeFile(profilePath(), "company_summary: [unclosed")
    expect(await readMemory("acme", deps())).toMatchObject({ facts: [], factsReason: expect.stringMatching(/can't be read/) })
    const broken = await readMemory("acme", deps({ agents: async () => { throw new Error("disk gone") } }))
    expect(broken.facts).toEqual([])
    expect(broken.factsReason).toBeTruthy()
  })
})

describe("AC3: a proposal is stored owner-only in the data folder, with `was` read from disk", () => {
  it("holds the company, the field, the value on disk, the new value, the reason, the quote, the origin and the time", async () => {
    const before = await snapshot(root)
    const p = await propose("We bake wedding cakes.", "company_summary.domain", { quote: "we bake wedding cakes", source: "notes/company/sessions/2026-11-01-call.md" })
    expect(await snapshot(root)).toEqual(before)
    expect(git).toEqual([])
    expect((await stat(storePath())).mode & 0o777).toBe(0o600)
    expect((await stat(path.dirname(storePath()))).mode & 0o777).toBe(0o700)
    const stored = JSON.parse(await readFile(storePath(), "utf-8"))
    expect(stored.proposals).toEqual([
      {
        id: p.id,
        companyId: "acme",
        file: COMPANY_FILE,
        changes: [{ field: "company_summary.domain", was: "We cater events in Accra.", now: "We bake wedding cakes." }],
        reason: "you said so",
        quote: "we bake wedding cakes",
        source: "notes/company/sessions/2026-11-01-call.md",
        outside: false,
        origin: "chat",
        createdAt: "2026-11-05T10:00:00.000Z",
        status: "pending",
      },
    ])
  })

  // AC16: the chat it came from is kept, so its card shows in that chat; anything not shaped like a chat id is dropped.
  it("stores a valid chatId and returns it in the view, and drops one that isn't a chat id", async () => {
    const CHAT = "cccccccc-2222-4333-8444-555555555555"
    const p = await propose("We bake cakes", "company_summary.domain", { chatId: CHAT })
    expect(p.chatId).toBe(CHAT)
    const bad = await propose("Brides", "customer.segment", { chatId: "../x" })
    expect(bad).not.toHaveProperty("chatId")
    const stored = JSON.parse(await readFile(storePath(), "utf8")).proposals
    expect(stored.map((r: { chatId?: string }) => r.chatId)).toEqual([CHAT, undefined])
  })

  it("checks a chat id with the same shape the chat uses", () => {
    expect(CHAT_ID.source).toBe(TURN_ID.source)
    expect(CHAT_ID.flags).toBe(TURN_ID.flags)
  })

  it("marks a source under the outside-text folders as outside (AC30)", async () => {
    const p = await propose("Closed on Sundays", "company_summary.domain", { source: "notes/company/messages/2026-11-03.md" })
    expect(p.outside).toBe(true)
  })

  it("strips quote marks from the reason, so only a verified quote is shown as the person's words (AC29)", async () => {
    const p = await propose("x y z", "company_summary.domain", { reason: 'they said "we sell cakes"' })
    expect(p.because).toBe("they said we sell cakes")
    expect(p.quote).toBeUndefined()
  })

  it("F4: stores a routine's origin and shows it on the card; a chat's card carries no marker", async () => {
    const chat = await propose("We bake cakes")
    expect(chat).not.toHaveProperty("fromRoutine")
    const p = await propose("Brides", "customer.segment", { origin: "routine" })
    expect(p.fromRoutine).toBe(true)
    const stored = JSON.parse(await readFile(storePath(), "utf8")).proposals
    expect(stored.map((r: { origin: string }) => r.origin)).toEqual(["chat", "routine"])
  })

  it("F4: refuses any other origin and stores nothing", async () => {
    const r = await proposeFactChange("acme", { changes: [{ field: "company_summary.domain", value: "x" }], origin: "email" as never }, deps())
    expect(r).toMatchObject({ ok: false, code: "invalid" })
    expect(await exists(storePath())).toBe(false)
  })
})

describe("AC4: refusals store nothing", () => {
  it.each([
    ["an unknown company", "ghost", "We bake."],
    ["a company that isn't command-set", "side", "We bake."],
    ["an empty value", "acme", "   "],
    ["an over-long value", "acme", "a".repeat(501)],
    ["a control character", "acme", "We\u0007bake"],
    ["tag characters", "acme", "We bake\u{E0049}\u{E0047}\u{E004E}"],
    ["a right-to-left override", "acme", "We \u202Eekab"],
    ["a zero-width space", "acme", "We\u200Bbake"],
    ["a credential", "acme", `our key is sk-${"a".repeat(24)}`],
  ])("refuses %s with one plain sentence", async (_name, companyId, value) => {
    const r = await proposeFactChange(companyId, { changes: [{ field: "company_summary.domain", value }], origin: "chat" }, deps())
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.message).toMatch(/^[A-Z][^\n]*\.$/)
    expect(r.message.match(/[.!?](\s|$)/g)).toHaveLength(1)
    expect(await exists(path.join(storeDir, companyId, "proposals.json"))).toBe(false)
  })

  it("stores Persian with a joining mark and emoji", async () => {
    const r = await proposeFactChange("acme", { changes: [{ field: "company_summary.domain", value: "ما کیک می‌پزیم 👩‍🍳 ⚠️" }], origin: "chat" }, deps())
    expect(r.ok).toBe(true)
  })

  it("does not store a change the file already says", async () => {
    const r = await proposeFactChange("acme", { changes: [{ field: "company_summary.domain", value: "We cater events in Accra." }], origin: "chat" }, deps())
    expect(r).toMatchObject({ ok: false, code: "unchanged" })
    expect(await exists(storePath())).toBe(false)
  })
})

describe("AC5: Keep changes only the target and commits exactly that one file", () => {
  it("writes the one line with a # source: comment and commits it with a plain message", async () => {
    const p = await propose("We bake wedding cakes.")
    expect(await keepProposal("acme", p.id, undefined, deps())).toMatchObject({ ok: true, already: false, message: "Saved to your company file." })
    const after = await readFile(profilePath(), "utf-8")
    expect(after).toBe(PROFILE.replace('domain: We cater events in Accra. # the old line', 'domain: "We bake wedding cakes." # source: chat, 2026-11-05'))
    expect(git).toEqual([
      ["-C", root, "add", "--", COMPANY_FILE],
      ["-C", root, "commit", "-m", "Save to company file: What the business does", "--", COMPANY_FILE],
    ])
    expect((await listProposals("acme", {}, deps()))[0]).toMatchObject({ status: "kept", committed: true })
  })

  it("a failed commit is not a failed save, and is recorded", async () => {
    const p = await propose("We bake wedding cakes.")
    const failing = deps({ execFile: async () => { throw new Error("no identity") } })
    expect(await keepProposal("acme", p.id, undefined, failing)).toMatchObject({ ok: true })
    expect(await readFile(profilePath(), "utf-8")).toContain('"We bake wedding cakes."')
    expect((await listProposals("acme", {}, deps()))[0]).toMatchObject({ status: "kept", committed: false })
  })
})

describe("AC6: Keep writes nothing and says what to do", () => {
  async function refusedAndPending(id: string, code: string) {
    const before = await snapshot(root)
    const r = await keepProposal("acme", id, undefined, deps())
    expect(r).toMatchObject({ ok: false, code })
    if (!r.ok) expect(r.message).toMatch(/^[A-Z][^\n]*\.$/)
    expect(await snapshot(root)).toEqual(before)
    expect(git).toEqual([])
    expect((await listProposals("acme", { status: "pending" }, deps())).map((x) => x.id)).toContain(id)
  }

  it("(a) the file no longer says what the person was shown", async () => {
    const p = await propose("We bake wedding cakes.")
    await writeFile(profilePath(), PROFILE.replace("We cater events in Accra.", "We run a food truck."))
    await refusedAndPending(p.id, "changed")
  })

  it("(b) the company file doesn't parse", async () => {
    const p = await propose("We bake wedding cakes.")
    await writeFile(profilePath(), "company_summary: [unclosed")
    await refusedAndPending(p.id, "unparseable")
  })

  it.each(["define-company", "refresh", "session-note", "apply-session-facts"])("(c) a %s review that writes the company file is waiting", async (commandId) => {
    const p = await propose("We bake wedding cakes.")
    await mkdir(path.join(runDataRoot, "acme"), { recursive: true })
    await writeFile(path.join(runDataRoot, "acme", `${commandId}.run.json`), "{}")
    await refusedAndPending(p.id, "busy")
  })

  it("(c) a run holds the company's run lock", async () => {
    const p = await propose("We bake wedding cakes.")
    await mkdir(path.join(runDataRoot, "acme"), { recursive: true })
    await writeFile(path.join(runDataRoot, "acme", "company-command.lock"), String(process.pid))
    await refusedAndPending(p.id, "busy")
    // The lock it waited on is still the run's own.
    expect(await readFile(path.join(runDataRoot, "acme", "company-command.lock"), "utf-8")).toBe(String(process.pid))
  })

  it("(e) a record stored under an older rule holds a hidden character: Keep with no edits re-checks it, Discard still works", async () => {
    const p = await propose("We bake wedding cakes.")
    const stored = JSON.parse(await readFile(storePath(), "utf-8"))
    stored.proposals[0].changes[0].now = "We bake \u202Esekac gniddew."
    await writeFile(storePath(), JSON.stringify(stored))
    await refusedAndPending(p.id, "invalid")
    expect(await discardProposal("acme", p.id, deps())).toEqual({ ok: true, message: "Discarded." })
  })

  it("(d) the stored record names some other file", async () => {
    const p = await propose("We bake wedding cakes.")
    const stored = JSON.parse(await readFile(storePath(), "utf-8"))
    stored.proposals[0].file = "AGENTS.md"
    await writeFile(storePath(), JSON.stringify(stored))
    await refusedAndPending(p.id, "unsafe")
  })
})

describe("AC7: one proposal kept twice at once", () => {
  it("is written and committed once, and the second Keep is told it is already saved", async () => {
    const p = await propose("We bake wedding cakes.")
    // Real file locks; the loser waits on the winner's lock itself rather than on a clock.
    const lock = path.join(storeDir, "acme", ".lock")
    const sleep = async () => {
      for (let i = 0; i < 100_000 && (await exists(lock)); i++) await new Promise((r) => setImmediate(r))
    }
    const results = await Promise.all([keepProposal("acme", p.id, undefined, deps({ sleep })), keepProposal("acme", p.id, undefined, deps({ sleep }))])
    expect(results.map((r) => r.ok && r.already).sort()).toEqual([false, true])
    expect(results.find((r) => r.ok && r.already)?.message).toBe("Already saved.")
    expect(git.filter((args) => args.includes("commit"))).toHaveLength(1)
  })
})

describe("AC8: discard", () => {
  it("leaves every pending list and changes nothing in the company folder", async () => {
    const p = await propose("We bake wedding cakes.")
    const before = await snapshot(root)
    expect(await discardProposal("acme", p.id, deps())).toEqual({ ok: true, message: "Discarded." })
    expect(await listProposals("acme", { status: "pending" }, deps())).toEqual([])
    expect(await countPendingProposals("acme", deps())).toBe(0)
    expect(await snapshot(root)).toEqual(before)
    expect(git).toEqual([])
    expect(await keepProposal("acme", p.id, undefined, deps())).toMatchObject({ ok: false, code: "not-found" })
  })
})

describe("AC9: a company with no company file", () => {
  it("creates the file from the app's starter with only that fact and the name filled, committed as one file", async () => {
    await rm(path.join(root, "definitions"), { recursive: true })
    const p = await propose("We bake wedding cakes.")
    expect(p.changes[0]).toMatchObject({ field: "company_summary.domain", wasText: "Not filled in yet" })
    expect(await keepProposal("acme", p.id, undefined, deps())).toMatchObject({ ok: true })
    const read = readFacts(await readFile(profilePath(), "utf-8"))
    if (!read.ok) throw new Error("unparseable")
    const filled = read.facts.filter((f) => !isUnfilled(f.value))
    expect(filled).toEqual([
      { field: "company_summary.name", value: "Acme Bakes" },
      { field: "company_summary.domain", value: "We bake wedding cakes." },
    ])
    expect(git.filter((a) => a.includes("commit"))).toEqual([["-C", root, "commit", "-m", "Save to company file: What the business does", "--", COMPANY_FILE]])
  })

  it("F5: a symlinked definitions/ is refused before anything is created outside the company", async () => {
    await rm(path.join(root, "definitions"), { recursive: true })
    const elsewhere = path.join(base, "elsewhere")
    await mkdir(elsewhere)
    await symlink(elsewhere, path.join(root, "definitions"))
    const p = await propose("We bake wedding cakes.")
    expect(await keepProposal("acme", p.id, undefined, deps())).toMatchObject({ ok: false, code: "unsafe" })
    expect(await readdir(elsewhere)).toEqual([])
  })

  it("F5: a dangling definitions symlink is the same plain refusal, not a throw", async () => {
    await rm(path.join(root, "definitions"), { recursive: true })
    await symlink(path.join(base, "nowhere"), path.join(root, "definitions"))
    const p = await propose("We bake wedding cakes.")
    expect(await keepProposal("acme", p.id, undefined, deps())).toMatchObject({ ok: false, code: "unsafe" })
    expect(await exists(path.join(base, "nowhere"))).toBe(false)
  })

  it("a fact that matches no field goes to other_facts and nowhere else", async () => {
    const before = readFacts(PROFILE)
    const p = await propose("Our secret sauce is mango", "pricing.secret_sauce")
    expect(p.changes[0]).toMatchObject({ field: OTHER_FACTS_KEY, label: "Other things to know about the business" })
    await keepProposal("acme", p.id, undefined, deps())
    const after = readFacts(await readFile(profilePath(), "utf-8"))
    if (!before.ok || !after.ok) throw new Error("unparseable")
    expect(after.facts).toEqual([...before.facts, { field: "other_facts.0", value: "Our secret sauce is mango" }])
  })
})

describe("AC31: a folder that isn't a company", () => {
  it("is refused for propose and keep", async () => {
    expect(await proposeFactChange("side", { changes: [{ field: "x", value: "y" }], origin: "chat" }, deps())).toMatchObject({ ok: false, code: "not-command-set" })
    expect(await keepProposal("side", "id-1", undefined, deps())).toMatchObject({ ok: false, code: "not-command-set" })
  })
})

describe("AC11: the read paths are safe on every render", () => {
  it("reading memory, listing and counting never spawn a process", async () => {
    await propose("We bake wedding cakes.")
    const noExec = deps({ execFile: async () => { throw new Error("spawned") } })
    await readMemory("acme", noExec)
    await listProposals("acme", {}, noExec)
    expect(await countPendingProposals("acme", noExec)).toBe(1)
  })

  it("an unreadable store reads as nothing waiting, and the next write moves it aside rather than over it", async () => {
    await mkdir(path.dirname(storePath()), { recursive: true })
    await writeFile(storePath(), "{not json")
    expect(await countPendingProposals("acme", deps())).toBe(0)
    await propose("We bake wedding cakes.")
    const names = await readdir(path.dirname(storePath()))
    expect(names.some((n) => n.startsWith("proposals.json.unreadable-"))).toBe(true)
    expect(await countPendingProposals("acme", deps())).toBe(1)
  })
})
