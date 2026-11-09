import { describe, it, expect, vi, beforeEach } from "vitest"

const { clear } = vi.hoisted(() => ({ clear: vi.fn(async () => true) }))
vi.mock("next/cache", () => ({ revalidatePath: () => {} }))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: async () => [{ id: "acme" }] }))
vi.mock("@/lib/chat/conversation", async (orig) => ({ ...(await orig<typeof import("@/lib/chat/conversation")>()), clearChatUnread: clear }))
vi.mock("@/lib/routines/run", () => ({ runRoutineNow: vi.fn(async () => { throw new Error("boom") }) }))

import { markChatRead, runRoutine } from "./actions"

const ID = "11111111-2222-3333-4444-555555555555"
beforeEach(() => clear.mockClear())

describe("markChatRead", () => {
  it("clears a valid chat of a known company", async () => {
    expect(await markChatRead("acme", "sales", ID)).toEqual({ ok: true, cleared: true })
    expect(clear).toHaveBeenCalledWith({ companyId: "acme", botSlug: "sales", chatId: ID })
  })
  it("reports a marker that was already gone", async () => {
    clear.mockResolvedValueOnce(false)
    expect(await markChatRead("acme", "sales", ID)).toEqual({ ok: true, cleared: false })
  })
  it("refuses bad ids and unknown companies without throwing", async () => {
    expect(await markChatRead("acme", "../x", ID)).toMatchObject({ ok: false })
    expect(await markChatRead("acme", "sales", "../c")).toMatchObject({ ok: false })
    expect(await markChatRead("nope", "sales", ID)).toMatchObject({ ok: false })
    expect(await markChatRead(1 as never, "sales", ID)).toMatchObject({ ok: false })
    expect(clear).not.toHaveBeenCalled()
  })
})

describe("runRoutine", () => {
  it("never throws", async () => {
    expect(await runRoutine("acme", "sales", "r")).toEqual({ ok: false, message: "boom" })
  })
})
