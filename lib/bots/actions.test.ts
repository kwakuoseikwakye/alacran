import { describe, it, expect, vi, beforeEach } from "vitest"

const revalidatePath = vi.fn()
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))
const createBotImpl = vi.fn()
const setBotSkillImpl = vi.fn()
vi.mock("./bots", () => ({ listBots: async () => [{ name: "Assistant" }, { name: "Sales follow-up" }] }))
vi.mock("./mutations", () => ({ createBotImpl: (...a: unknown[]) => createBotImpl(...a), updateBotImpl: vi.fn(), deleteBotImpl: vi.fn(), retryBotCommitImpl: vi.fn(), setBotSkillImpl: (...a: unknown[]) => setBotSkillImpl(...a) }))

vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: async () => [{ id: "acme", name: "Acme", rootPath: "/x", kind: "command-set" }] }))
const listChats = vi.fn(async () => [{ chatId: "c", title: "t", updatedAt: "u" }])
vi.mock("@/lib/chat/conversation", () => ({ listChats: (...a: unknown[]) => listChats(...(a as [])) }))

const fromTemplate = vi.fn()
const fromImported = vi.fn()
vi.mock("./from-template", () => ({ createBotFromTemplateImpl: (...a: unknown[]) => fromTemplate(...a), createBotFromImportedSkillImpl: (...a: unknown[]) => fromImported(...a) }))
vi.mock("./templates", () => ({ listBotTemplates: async () => [{ id: "sales/sales-follow-up", name: "Sales follow-up" }] }))
vi.mock("@/lib/skills/library", () => ({ listLibrary: async () => [{ name: "tidy-notes", description: "Tidy\nnotes", source: "/x", importedAt: "" }] }))
vi.mock("@/lib/connect/connect-status-impl", () => ({ aiExecutorStatusesImpl: async () => [] }))
vi.mock("@/lib/ai-executor-registry", () => ({ getAiExecutorIdForAgent: async () => "claude-code" }))

import { createBot, createBotFromImportedSkill, createBotFromTemplate, listBotChats, loadBotGallery, setBotSkill } from "./actions"

const input = { name: "Sales", color: "#0369a1", agent: null }
beforeEach(() => { revalidatePath.mockReset(); createBotImpl.mockReset() })

describe("bot actions", () => {
  it("setBotSkill passes only domain parameters and turns a throw into a sentence", async () => {
    setBotSkillImpl.mockRejectedValueOnce(new Error("boom"))
    expect(await setBotSkill("acme", "sales", "invoices", true)).toEqual({ ok: false, message: "boom" })
    setBotSkillImpl.mockResolvedValueOnce({ ok: true })
    expect(await setBotSkill("acme", "sales", "invoices", false)).toEqual({ ok: true })
    expect(setBotSkillImpl).toHaveBeenLastCalledWith("acme", "sales", "invoices", false)
  })
  it("a throwing Impl becomes {ok:false} and nothing is revalidated", async () => {
    createBotImpl.mockRejectedValue(new Error("boom"))
    expect(await createBot("acme", input)).toEqual({ ok: false, message: "boom" })
    expect(revalidatePath).not.toHaveBeenCalled()
  })
  it("a refusal is returned as-is and nothing is revalidated", async () => {
    createBotImpl.mockResolvedValue({ ok: false, message: "no" })
    expect(await createBot("acme", input)).toEqual({ ok: false, message: "no" })
    expect(revalidatePath).not.toHaveBeenCalled()
  })
  it("success revalidates the company", async () => {
    createBotImpl.mockResolvedValue({ ok: true, slug: "sales" })
    expect(await createBot("acme", input)).toEqual({ ok: true, slug: "sales" })
    expect(revalidatePath).toHaveBeenCalledWith("/c/acme", "layout")
  })
})

// The sidebar's "All chats": on demand, so a render only ever reads eight titles a bot.
describe("listBotChats", () => {
  it("lists a registered company's bot chats", async () => {
    expect(await listBotChats("acme", "assistant")).toEqual({ ok: true, chats: [{ chatId: "c", title: "t", updatedAt: "u" }] })
    expect(listChats).toHaveBeenCalledWith("acme", "assistant")
  })
  it("refuses a company that isn't registered, without reading anything", async () => {
    listChats.mockClear()
    expect(await listBotChats("nobody", "assistant")).toEqual({ ok: false, message: expect.any(String) })
    expect(listChats).not.toHaveBeenCalled()
  })
})

describe("template actions", () => {
  const choices = { name: "S", color: "#0369a1", soul: "x", agent: null, skills: [] }
  beforeEach(() => { fromTemplate.mockReset(); fromImported.mockReset() })
  it("a throw becomes {ok:false} and nothing is revalidated", async () => {
    fromTemplate.mockRejectedValue(new Error("boom"))
    fromImported.mockRejectedValue(new Error("bang"))
    expect(await createBotFromTemplate("acme", "sales/sales-follow-up", choices)).toEqual({ ok: false, message: "boom" })
    expect(await createBotFromImportedSkill("acme", "tidy-notes", { name: "N", color: "#0369a1", agent: null })).toEqual({ ok: false, message: "bang" })
    expect(revalidatePath).not.toHaveBeenCalled()
  })
  it("revalidates only on success, passing just the domain parameters", async () => {
    fromTemplate.mockResolvedValueOnce({ ok: false, message: "no" })
    await createBotFromTemplate("acme", "sales/sales-follow-up", choices)
    expect(revalidatePath).not.toHaveBeenCalled()
    fromTemplate.mockResolvedValueOnce({ ok: true, slug: "s", missingSkills: [] })
    fromImported.mockResolvedValueOnce({ ok: true, slug: "n", missingSkills: [] })
    await createBotFromTemplate("acme", "sales/sales-follow-up", choices)
    await createBotFromImportedSkill("acme", "tidy-notes", { name: "N", color: "#0369a1", agent: null })
    expect(revalidatePath).toHaveBeenCalledTimes(2)
    expect(fromTemplate).toHaveBeenLastCalledWith("acme", "sales/sales-follow-up", choices)
    expect(fromImported).toHaveBeenLastCalledWith("acme", "tidy-notes", { name: "N", color: "#0369a1", agent: null })
  })
})

describe("loadBotGallery", () => {
  it("lists templates, library skills as one line, and agent choices for a managed company", async () => {
    const res = await loadBotGallery("acme")
    expect(res).toMatchObject({ ok: true, templates: [{ id: "sales/sales-follow-up" }], library: [{ name: "tidy-notes", description: "Tidy notes" }], agents: { selected: "default" }, botNames: ["Assistant", "Sales follow-up"] })
  })
  it("refuses a company that isn't registered", async () => {
    expect(await loadBotGallery("nobody")).toEqual({ ok: false, message: expect.any(String) })
  })
})
