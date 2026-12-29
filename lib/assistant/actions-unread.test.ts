import { describe, it, expect, vi, beforeEach } from "vitest"

const { clear, clearAsking } = vi.hoisted(() => ({ clear: vi.fn(async () => true), clearAsking: vi.fn(async () => false) }))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: async () => [{ id: "acme" }] }))
vi.mock("@/lib/chat/conversation", async (orig) => ({ ...(await orig<typeof import("@/lib/chat/conversation")>()), clearChatUnread: clear, clearChatAsking: clearAsking }))
vi.mock("@/lib/routines/run", () => ({ runRoutineNow: vi.fn(async () => { throw new Error("boom") }) }))

import { markChatRead, runRoutine } from "./actions"

const ID = "11111111-2222-3333-4444-555555555555"
beforeEach(() => void (clear.mockClear(), clearAsking.mockClear()))

describe("markChatRead", () => {
  it("clears a valid chat of a known company", async () => {
    expect(await markChatRead("acme", ID)).toEqual({ ok: true, cleared: true })
    expect(clear).toHaveBeenCalledWith({ companyId: "acme", chatId: ID })
  })
  it("reading a question answers its red dot, but never one that waits for Approve", async () => {
    clear.mockResolvedValueOnce(false)
    clearAsking.mockResolvedValueOnce(true)
    expect(await markChatRead("acme", ID)).toEqual({ ok: true, cleared: true })
    expect(clearAsking).toHaveBeenCalledWith({ companyId: "acme", chatId: ID }, {}, "question")
  })
  it("reports a marker that was already gone", async () => {
    clear.mockResolvedValueOnce(false)
    expect(await markChatRead("acme", ID)).toEqual({ ok: true, cleared: false })
  })
  it("refuses bad ids and unknown companies without throwing", async () => {
    expect(await markChatRead("acme", "../c")).toMatchObject({ ok: false })
    expect(await markChatRead("../x", ID)).toMatchObject({ ok: false })
    expect(await markChatRead("nope", ID)).toMatchObject({ ok: false })
    expect(await markChatRead(1 as never, ID)).toMatchObject({ ok: false })
    expect(clear).not.toHaveBeenCalled()
    expect(clearAsking).not.toHaveBeenCalled()
  })
})

describe("runRoutine", () => {
  it("never throws", async () => {
    expect(await runRoutine("acme", "r")).toEqual({ ok: false, message: "boom" })
  })
})
