import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { appendTurn, chatFile, chatMarksFile, listChats, type ChatRef } from "./conversation"
import { readMeta, toggleReaction } from "./meta"
import { INSTRUCTION_MAX } from "./profile"
import { profileForSeed } from "./seed-profile"
import { chatSetupImpl, saveChatSetupImpl, type ChatSetupInput, type SetupDeps } from "./setup"

const REF: ChatRef = { companyId: "acme", chatId: "11111111-2222-4333-8444-555555555555" }
const U1 = "00000001-2222-4333-8444-555555555555"
const A1 = "0000000a-2222-4333-8444-555555555555"
let tmp: string
let deps: SetupDeps
let refreshed: ChatRef[]
const input = (over: Partial<ChatSetupInput> = {}): ChatSetupInput => ({ title: "Sales helper", icon: "megaphone", focus: { kind: "skill", id: "pricing" }, instruction: "Answer in two lines.", ...over })
const save = (over: Partial<ChatSetupInput> = {}, create = false, ref = REF) => saveChatSetupImpl(ref.companyId, ref.chatId, input(over), create, deps)

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "alacran-setup-"))
  const root = path.join(tmp, "company")
  await mkdir(path.join(root, ".agents/skills/pricing"), { recursive: true })
  await writeFile(path.join(root, ".agents/skills/pricing/SKILL.md"), "---\nname: pricing\ndescription: Set prices\n---\n")
  await mkdir(path.join(root, "definitions"), { recursive: true })
  await writeFile(path.join(root, "definitions/departments.yaml"), 'departments:\n  - slug: events\n    name: Events\n    purpose: Run our dinners\n    color: "#112233"\n')
  refreshed = []
  deps = { dataDir: path.join(tmp, "chats"), agents: async () => [{ id: "acme", rootPath: root }], refresh: async (ref) => void refreshed.push(ref) }
  await appendTurn(REF, { v: 1, id: U1, role: "user", text: "hello", at: "2026-12-17T00:00:00Z" }, deps)
  await appendTurn(REF, { v: 1, id: A1, role: "assistant", replyTo: U1, status: "finished", text: "hi", sources: [], cards: [], executorId: "claude-code", at: "2026-12-17T00:00:01Z" }, deps)
})
afterEach(() => rm(tmp, { recursive: true, force: true }))

describe("setting up a chat", () => {
  it("saves the name, icon, focus and instruction beside the chat, keeps its reactions, and restarts its session", async () => {
    await toggleReaction(REF, `${A1}#0`, "👍", deps)
    expect(await save({ title: "  Sales   helper ", instruction: " Answer in\n two lines. " })).toMatchObject({ ok: true, chatId: REF.chatId })
    expect(await readMeta(REF, deps)).toMatchObject({ title: "Sales helper", icon: "megaphone", focus: { kind: "skill", id: "pricing" }, instruction: "Answer in two lines.", reactions: { [`${A1}#0`]: ["👍"] } })
    expect(refreshed).toEqual([REF])
  })

  it("empty fields remove what was there", async () => {
    await save()
    await save({ title: "", icon: null, focus: null, instruction: "  " })
    const meta = await readMeta(REF, deps)
    expect([meta.title, meta.icon, meta.focus, meta.instruction]).toEqual([undefined, undefined, undefined, undefined])
  })

  it("a new chat that is set up is in the list before its first message", async () => {
    const fresh = { ...REF, chatId: "22222222-2222-4333-8444-555555555555" }
    expect((await save({}, true, fresh)).ok).toBe(true)
    expect((await stat(chatFile(fresh, deps))).size).toBe(0)
    expect((await listChats("acme", deps)).find((c) => c.chatId === fresh.chatId)).toMatchObject({ title: "Sales helper", icon: "megaphone" })
  })

  it("refuses, and changes nothing: a deleted chat, an unknown icon, focus or company, hidden characters, and an instruction that is too long", async () => {
    const gone = { ...REF, chatId: "33333333-2222-4333-8444-555555555555" }
    const results = [
      await save({}, false, gone),
      await save({ icon: "nope" as never }),
      await save({ focus: { kind: "skill", id: "../secrets" } }),
      await save({ focus: { kind: "department", id: "ghost" } }),
      await save({ title: "a\u202Eb" }),
      await save({ instruction: "a\u202Eb" }),
      await save({ instruction: "x".repeat(INSTRUCTION_MAX + 1) }),
      await save({}, false, { ...REF, companyId: "ghost" }),
      await save({}, true, { ...REF, chatId: "../x" }),
      await saveChatSetupImpl("acme", REF.chatId, null as never, false, deps),
    ]
    for (const r of results) expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/\.$/) })
    await expect(stat(chatMarksFile(REF, deps))).rejects.toThrow()
    await expect(stat(chatFile(gone, deps))).rejects.toThrow()
    expect(refreshed).toEqual([])
  })

  it("the dialog gets what is saved, and the company's own departments and skills to pick from", async () => {
    await save({ focus: { kind: "department", id: "events" } })
    const r = await chatSetupImpl("acme", REF.chatId, deps)
    if (!r.ok) throw new Error(r.message)
    expect(r.setup).toEqual({ title: "Sales helper", icon: "megaphone", focus: { kind: "department", id: "events" }, instruction: "Answer in two lines." })
    expect(r.departments).toContainEqual({ id: "events", name: "Events" })
    expect(r.skills).toEqual([{ id: "pricing", name: "pricing" }])
    // "new" has nothing saved yet, only the choices.
    const fresh = await chatSetupImpl("acme", "new", deps)
    expect(fresh).toMatchObject({ ok: true, setup: { title: "", icon: null, focus: null, instruction: "" } })
  })
})

describe("profileForSeed", () => {
  const root = () => path.join(tmp, "company")
  it("names the focus from the company's own files, and drops one that is gone", async () => {
    await save({ focus: { kind: "department", id: "events" } })
    expect(profileForSeed(await readMeta(REF, deps), root(), [])).toEqual({ name: "Sales helper", instruction: "Answer in two lines.", focus: { kind: "department", name: "Events", purpose: "Run our dinners", folder: "records/events/" } })
    await save()
    const skills = [{ name: "pricing", description: "", path: ".agents/skills/pricing/SKILL.md" }]
    expect(profileForSeed(await readMeta(REF, deps), root(), skills)?.focus).toEqual({ kind: "skill", name: "pricing", path: ".agents/skills/pricing/SKILL.md" })
    expect(profileForSeed(await readMeta(REF, deps), root(), [])?.focus).toBeUndefined()
  })
  it("a chat that is only named has no setup to tell the agent", async () => {
    await save({ icon: null, focus: null, instruction: "" })
    expect(profileForSeed(await readMeta(REF, deps), root(), [])).toBeUndefined()
  })
})
