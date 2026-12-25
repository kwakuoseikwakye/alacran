import { describe, it, expect, vi, beforeEach } from "vitest"

const revalidatePath = vi.fn()
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))
const setAssistantToolImpl = vi.fn()
const saveRoutineImpl = vi.fn()
const skillImpls = {
  createSkillImpl: vi.fn(),
  copySkillImpl: vi.fn(),
  addPackSkillImpl: vi.fn(),
  addLibrarySkillImpl: vi.fn(),
  installGithubSkillImpl: vi.fn(),
  previewGithubSkillImpl: vi.fn(),
}
vi.mock("./mutations", () => ({
  setAssistantToolImpl: (...a: unknown[]) => setAssistantToolImpl(...a),
  saveRoutineImpl: (...a: unknown[]) => saveRoutineImpl(...a),
  deleteRoutineImpl: vi.fn(),
  createSkillImpl: (...a: unknown[]) => skillImpls.createSkillImpl(...a),
  copySkillImpl: (...a: unknown[]) => skillImpls.copySkillImpl(...a),
  addPackSkillImpl: (...a: unknown[]) => skillImpls.addPackSkillImpl(...a),
  addLibrarySkillImpl: (...a: unknown[]) => skillImpls.addLibrarySkillImpl(...a),
  installGithubSkillImpl: (...a: unknown[]) => skillImpls.installGithubSkillImpl(...a),
  previewGithubSkillImpl: (...a: unknown[]) => skillImpls.previewGithubSkillImpl(...a),
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: async () => [{ id: "acme", name: "Acme", rootPath: "/x", kind: "command-set" }] }))
const listChats = vi.fn(async () => [{ chatId: "c", title: "t", updatedAt: "u" }])
vi.mock("@/lib/chat/conversation", () => ({ listChats: (...a: unknown[]) => listChats(...(a as [])) }))
const refreshCompany = vi.fn(async (_companyId: string) => {})
vi.mock("@/lib/chat-engine/sessions", () => ({ refreshCompany: (id: string) => refreshCompany(id) }))

import { addLibrarySkill, addPackSkill, copySkill, createSkill, installGithubSkill, listAssistantChats, previewGithubSkill, saveRoutine, setAssistantTool } from "./actions"

beforeEach(() => {
  revalidatePath.mockReset()
  setAssistantToolImpl.mockReset()
  saveRoutineImpl.mockReset()
})

describe("assistant actions", () => {
  it("switching an app on or off reaches the chats already open; a refused switch changes nothing", async () => {
    refreshCompany.mockClear()
    setAssistantToolImpl.mockResolvedValueOnce({ ok: false, message: "no" })
    await setAssistantTool("acme", "mcp:figma", true)
    expect(refreshCompany).not.toHaveBeenCalled()
    setAssistantToolImpl.mockResolvedValueOnce({ ok: true })
    expect(await setAssistantTool("acme", "mcp:figma", false)).toEqual({ ok: true })
    expect(refreshCompany).toHaveBeenCalledWith("acme")
  })

  it("setAssistantTool passes only domain parameters and turns a throw into a sentence", async () => {
    setAssistantToolImpl.mockRejectedValueOnce(new Error("boom"))
    expect(await setAssistantTool("acme", "mcp:figma", true)).toEqual({ ok: false, message: "boom" })
    setAssistantToolImpl.mockResolvedValueOnce({ ok: true })
    expect(await setAssistantTool("acme", "mcp:figma", false)).toEqual({ ok: true })
    expect(setAssistantToolImpl).toHaveBeenLastCalledWith("acme", "mcp:figma", false)
  })
  it("a refusal is returned as-is and nothing is revalidated", async () => {
    saveRoutineImpl.mockResolvedValue({ ok: false, message: "no" })
    expect(await saveRoutine("acme", { name: "x", prompt: "y", time: "07:00" })).toEqual({ ok: false, message: "no" })
    expect(revalidatePath).not.toHaveBeenCalled()
  })
  it("success revalidates the company", async () => {
    saveRoutineImpl.mockResolvedValue({ ok: true, id: "x" })
    expect(await saveRoutine("acme", { name: "x", prompt: "y", time: "07:00" })).toEqual({ ok: true, id: "x" })
    expect(revalidatePath).toHaveBeenCalledWith("/c/acme", "layout")
  })
})

const GH = "https://github.com/acme/skills/tree/main/pdf"
const SHA = "a".repeat(40)

// AC25/AC26/AC28: the skill actions take domain parameters only, revalidate on success, never throw.
describe("skill actions", () => {
  it.each([
    ["createSkill", () => createSkill("acme", "Invoices", "When a bill is due."), skillImpls.createSkillImpl, ["acme", "Invoices", "When a bill is due."]],
    ["copySkill", () => copySkill("acme", "copywriting", "my-copy"), skillImpls.copySkillImpl, ["acme", "copywriting", "my-copy"]],
    ["addPackSkill", () => addPackSkill("acme", "hr-people", "hr-onboarding"), skillImpls.addPackSkillImpl, ["acme", "hr-people", "hr-onboarding"]],
    ["addLibrarySkill", () => addLibrarySkill("acme", "invoices"), skillImpls.addLibrarySkillImpl, ["acme", "invoices"]],
    ["installGithubSkill", () => installGithubSkill("acme", GH, SHA), skillImpls.installGithubSkillImpl, ["acme", GH, SHA]],
  ] as const)("%s", async (_name, call, impl, args) => {
    impl.mockReset()
    impl.mockResolvedValueOnce({ ok: true })
    expect(await call()).toEqual({ ok: true })
    expect(impl).toHaveBeenCalledWith(...args)
    expect(revalidatePath).toHaveBeenCalledWith("/c/acme", "layout")
    revalidatePath.mockReset()
    impl.mockRejectedValueOnce(new Error("boom"))
    expect(await call()).toEqual({ ok: false, message: "boom" })
    expect(revalidatePath).not.toHaveBeenCalled()
  })
})

// AC29: Show files writes nothing, so it never revalidates; a throw is still a sentence.
describe("previewGithubSkill", () => {
  it("passes domain parameters only, never revalidates, and turns a throw into a sentence", async () => {
    const impl = skillImpls.previewGithubSkillImpl
    impl.mockReset()
    impl.mockResolvedValueOnce({ ok: true, files: [] })
    expect(await previewGithubSkill("acme", GH)).toEqual({ ok: true, files: [] })
    expect(impl).toHaveBeenCalledWith("acme", GH)
    impl.mockRejectedValueOnce(new Error("boom"))
    expect(await previewGithubSkill("acme", GH)).toEqual({ ok: false, message: "boom" })
    expect(revalidatePath).not.toHaveBeenCalled()
  })
})

// The sidebar's "All chats": on demand, so a render only ever reads eight titles.
describe("listAssistantChats", () => {
  it("lists a registered company's chats", async () => {
    expect(await listAssistantChats("acme")).toEqual({ ok: true, chats: [{ chatId: "c", title: "t", updatedAt: "u" }] })
    expect(listChats).toHaveBeenCalledWith("acme", {}, undefined, false, true)
  })
  it("with archived, lists only the archived chats (the sidebar's Archived)", async () => {
    listChats.mockClear()
    expect((await listAssistantChats("acme", true)).ok).toBe(true)
    expect(listChats).toHaveBeenCalledWith("acme", {}, undefined, true)
  })
  it("refuses a company that isn't registered, without reading anything", async () => {
    listChats.mockClear()
    expect(await listAssistantChats("nobody")).toEqual({ ok: false, message: expect.any(String) })
    expect(listChats).not.toHaveBeenCalled()
  })
})
