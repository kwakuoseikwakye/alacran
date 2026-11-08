import { describe, it, expect, vi, beforeEach } from "vitest"

const revalidatePath = vi.fn()
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }))
const createBotImpl = vi.fn()
vi.mock("./mutations", () => ({ createBotImpl: (...a: unknown[]) => createBotImpl(...a), updateBotImpl: vi.fn(), deleteBotImpl: vi.fn(), retryBotCommitImpl: vi.fn() }))

import { createBot } from "./actions"

const input = { name: "Sales", color: "#0369a1", agent: null }
beforeEach(() => { revalidatePath.mockReset(); createBotImpl.mockReset() })

describe("bot actions", () => {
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
