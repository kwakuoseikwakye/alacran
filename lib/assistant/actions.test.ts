import { describe, it, expect, vi, beforeEach } from "vitest"

const revalidatePath = vi.fn()
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))
const setAssistantToolImpl = vi.fn()
const saveRoutineImpl = vi.fn()
vi.mock("./mutations", () => ({ setAssistantToolImpl: (...a: unknown[]) => setAssistantToolImpl(...a), saveRoutineImpl: (...a: unknown[]) => saveRoutineImpl(...a), deleteRoutineImpl: vi.fn() }))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: async () => [{ id: "acme", name: "Acme", rootPath: "/x", kind: "command-set" }] }))
const listChats = vi.fn(async () => [{ chatId: "c", title: "t", updatedAt: "u" }])
vi.mock("@/lib/chat/conversation", () => ({ listChats: (...a: unknown[]) => listChats(...(a as [])) }))

import { listAssistantChats, saveRoutine, setAssistantTool } from "./actions"

beforeEach(() => {
  revalidatePath.mockReset()
  setAssistantToolImpl.mockReset()
  saveRoutineImpl.mockReset()
})

describe("assistant actions", () => {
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

// The sidebar's "All chats": on demand, so a render only ever reads eight titles.
describe("listAssistantChats", () => {
  it("lists a registered company's chats", async () => {
    expect(await listAssistantChats("acme")).toEqual({ ok: true, chats: [{ chatId: "c", title: "t", updatedAt: "u" }] })
    expect(listChats).toHaveBeenCalledWith("acme")
  })
  it("refuses a company that isn't registered, without reading anything", async () => {
    listChats.mockClear()
    expect(await listAssistantChats("nobody")).toEqual({ ok: false, message: expect.any(String) })
    expect(listChats).not.toHaveBeenCalled()
  })
})
