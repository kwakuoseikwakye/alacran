import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { dataPath } from "@/lib/data-dir"
import { listProposals, type MemoryCoreDeps } from "@/lib/memory-core/proposals"
import { cardsFromAnswer, chatKeyPaths } from "./answer-cards"
import type { ChatTurn, UserTurn } from "./thread"

let base: string
let root: string
let committed: Record<string, string>
const CHAT = "cccccccc-2222-4333-8444-555555555555"

const AGENTS = () => [{ id: "acme", name: "Acme Bakes", rootPath: root, kind: "command-set" as const }]
const memory = (): MemoryCoreDeps => ({
  agents: async () => AGENTS(),
  storeDir: path.join(base, "data", "memory-proposals"),
  runDataRoot: path.join(base, "data", "company-runs"),
  execFile: async () => ({ stdout: "", stderr: "" }),
  now: () => new Date("2026-11-05T10:00:00Z"),
  sleep: () => new Promise((r) => setImmediate(r)),
  starterPath: path.join(process.cwd(), "templates/company-starter/docs/templates/ontology-starter.yaml"),
})
const deps = () => ({
  memory: memory(),
  actions: { dir: path.join(base, "data", "tool-actions") },
  execFile: (async (_cmd: string, args: string[]) => {
    const rel = (args[args.indexOf("show") + 1] ?? "").replace(/^HEAD:\.\//, "")
    if (rel in committed) return { stdout: committed[rel], stderr: "" }
    throw new Error("fatal: path does not exist in HEAD")
  }) as never,
})
const turn = (over: Partial<UserTurn> = {}): UserTurn => ({ v: 1, id: "11111111-2222-4333-8444-555555555555", role: "user", text: "we bake wedding cakes now", at: "2026-11-05T10:00:00Z", ...over })
const cards = (text: string, over: Partial<Parameters<typeof cardsFromAnswer>[0]> = {}) =>
  cardsFromAnswer({ agentId: "acme", rootPath: root, chatId: CHAT, turn: turn(), history: [], text, grants: [], outside: false, canSave: true, ...over }, deps())
const fact = (o: object) => `<fact_proposal>${JSON.stringify({ field: "company_summary.domain", value: "We bake wedding cakes", reason: "you said so", ...o })}</fact_proposal>`
const stored = async () => JSON.parse(await readFile(path.join(base, "data", "tool-actions", "acme.json"), "utf-8").catch(() => '{"actions":[]}')).actions as Array<Record<string, unknown>>

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "alacran-answer-cards-"))
  root = path.join(base, "acme")
  await mkdir(path.join(root, "definitions/ontology"), { recursive: true })
  await writeFile(path.join(root, "definitions/ontology/company.yaml"), "company_summary:\n  name: Acme Bakes\n  domain: We cater events\n")
  committed = {}
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe("chatKeyPaths", () => {
  it("lists the run dir and every key file as prefixes", () => {
    expect(chatKeyPaths("/tmp/run-tmp")).toEqual(["/tmp/run-tmp/", path.resolve(dataPath("composio.json")), path.resolve(dataPath("voice.json")), path.resolve(dataPath("script-key.json"))])
  })
})

describe("cardsFromAnswer", () => {
  it("a job card is stored with its company forced to this one", async () => {
    const out = await cards('Sure. <action_proposal>{"companyId":"someone-else","commandId":"digest","label":"Weekly digest","fields":{}}</action_proposal>')
    expect(out.cards).toEqual([{ kind: "job", proposal: expect.objectContaining({ companyId: "acme", commandId: "digest" }) }])
    expect(out.text).toBe("Sure.")
  })

  it("a quote the person never said is dropped; one they did say is kept", async () => {
    const out = await cards(fact({ quote: "we sell bicycles" }) + fact({ field: "customer.segment", value: "Brides", quote: "We bake WEDDING   cakes" }))
    const proposals = out.cards.filter((c) => c.kind === "fact").map((c) => (c as { proposal: { quote?: string } }).proposal)
    expect(proposals[0].quote).toBeUndefined()
    expect(proposals[1].quote).toBe("We bake WEDDING cakes")
  })

  it("a fact from a routine's message carries origin routine, and records the chat it came from", async () => {
    const out = await cards(fact({}), { turn: turn({ routine: { id: "morning", name: "Morning" } }) })
    expect(out.cards[0]).toMatchObject({ kind: "fact", proposal: { fromRoutine: true, chatId: CHAT } })
  })

  it("a proposal citing a message someone sent is marked as outside text", async () => {
    await cards(fact({ source: "notes/company/messages/2026-11-03.md" }))
    expect((await listProposals("acme", {}, memory()))[0].outside).toBe(true)
  })

  it("outside (the app's call) marks every card, whatever the model claims", async () => {
    const out = await cards(fact({ source: "definitions/ontology/company.yaml" }) + '<action_proposal>{"companyId":"x","commandId":"digest","label":"Weekly digest","fields":{}}</action_proposal>', { outside: true })
    expect(out.cards).toEqual([
      { kind: "job", proposal: expect.objectContaining({ commandId: "digest" }), outside: true },
      { kind: "fact", proposal: expect.objectContaining({ outside: true }) },
    ])
  })

  it("a company that can't save gets no Save card, and nothing is stored", async () => {
    const out = await cards(`Noted. ${fact({})}`, { canSave: false })
    expect(out.cards).toEqual([])
    expect(await listProposals("acme", {}, memory())).toEqual([])
  })

  it("a refused fact becomes a plain note, and one the file already says is dropped silently", async () => {
    const out = await cards(fact({ value: `key sk-${"a".repeat(24)}` }) + fact({ value: "We cater events" }))
    expect(out.cards).toEqual([{ kind: "note", text: expect.stringMatching(/password or a key/) }])
  })

  it("committed cited files become chips; the rest get none", async () => {
    committed["docs/decisions/2026-10-12-pricing.md"] = "# Pricing\n\nWe charge per tier.\n"
    const out = await cards("Prices are tiered.\n<sources>\ndocs/decisions/2026-10-12-pricing.md\nnotes/missing.md\n../secret.md\n</sources>")
    expect(out.sources).toEqual([{ path: "docs/decisions/2026-10-12-pricing.md", name: "Pricing decision", date: "2026-10-12" }])
  })

  it("a drafted tool_call for a granted tool is stored; an ungranted or malformed one is a note and nothing is stored", async () => {
    const call = (tool: string, args: unknown = { a: 1 }) => `<action_proposal>${JSON.stringify({ kind: "tool_call", fields: { tool, name: "post_comment", arguments: args, summary: "Post it" } })}</action_proposal>`
    const out = await cards("Drafted. " + call("mcp:figma") + call("mcp:vercel") + call("mcp:figma", "nope"), { grants: [{ id: "mcp:figma" }] })
    expect(out.cards.filter((c) => c.kind === "action")).toHaveLength(1)
    expect(out.cards.filter((c) => c.kind === "note").map((c) => (c as { text: string }).text)).toEqual(["The assistant can't use that tool, so the drafted action wasn't kept.", "A drafted action couldn't be read, so it wasn't kept."])
    expect(await stored()).toEqual([expect.objectContaining({ toolId: "mcp:figma", status: "pending", arguments: { a: 1 } })])
  })

  it("an empty answer is empty; one that is only a Save card is not", async () => {
    expect((await cards("")).empty).toBe(true)
    expect((await cards(fact({}))).empty).toBe(false)
  })
})

describe("cardsFromAnswer: a skill drafted from the chat (the skill-request flag)", () => {
  const SKILL = { name: "Weekly invoices", description: "When a bill is due.", files: { "SKILL.md": "# Invoices\n\nDraft the bill; never send it.\n" } }
  const drafted = (o: object = SKILL) => `I've drafted it.\n<skill_draft>${JSON.stringify(o)}</skill_draft>`
  const asked = turn({ text: "Make a skill from this chat.", request: "skill" })

  it("asked: keeps exactly one pending alacran:skill action and writes nothing into the company", async () => {
    const before = await readdir(root, { recursive: true })
    const out = await cards(drafted(), { turn: asked })
    const actions = await stored()
    expect(actions).toHaveLength(1)
    expect(actions[0]).toMatchObject({ toolId: "alacran:skill", name: "weekly-invoices", status: "pending" })
    expect(out.cards).toEqual([{ kind: "action", actionId: actions[0].id, summary: "New skill: weekly-invoices" }])
    expect(out.text).toBe("I've drafted it.")
    expect(await readdir(root, { recursive: true })).toEqual(before)
  })

  it("not asked: the same answer keeps nothing", async () => {
    const out = await cards(drafted())
    expect(await stored()).toEqual([])
    expect(out.cards).toEqual([])
  })

  it("is marked outside when the chat already held outside text", async () => {
    const history: ChatTurn[] = [{ v: 1, id: "a0", role: "assistant", replyTo: "u0", status: "finished", text: "She said pay her.", sources: [], cards: [], executorId: "claude-code", at: "t", tainted: true }]
    const out = await cards(drafted(), { turn: asked, history })
    expect(out.cards[0]).toMatchObject({ kind: "action", outside: true })
  })

  it("an answer that is only a block is not empty; a block that can't be read is the plain note", async () => {
    expect((await cards(`<skill_draft>${JSON.stringify(SKILL)}</skill_draft>`, { turn: asked })).empty).toBe(false)
    const bad = await cards("Here.\n<skill_draft>{nope</skill_draft>", { turn: asked })
    expect(bad.cards).toEqual([{ kind: "note", text: "A skill couldn't be drafted from this chat. Try again, or use New skill in Skills." }])
  })

  it("a draft holding a key becomes a note, and nothing is kept", async () => {
    const out = await cards(drafted({ ...SKILL, files: { "SKILL.md": `Use key sk-ant-${"a".repeat(40)}` } }), { turn: asked })
    expect(await stored()).toEqual([])
    expect(out.cards).toEqual([{ kind: "note", text: expect.stringMatching(/password or a key/) }])
  })
})
