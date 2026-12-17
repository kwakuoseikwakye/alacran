import { beforeEach, describe, expect, it, vi } from "vitest"

const clearChatImpl = vi.hoisted(() => vi.fn())
const refreshSession = vi.hoisted(() => vi.fn())
vi.mock("./chat-files", () => ({ clearChatImpl }))
vi.mock("./fork", () => ({}))
vi.mock("@/lib/chat-engine/sessions", () => ({ refreshSession }))

import { clearChat } from "./chat-actions"

beforeEach(() => vi.clearAllMocks())

describe("Clear on a chat that stays", () => {
  it("starts its agent again, so it can't answer from the messages that were just cleared", async () => {
    clearChatImpl.mockResolvedValue({ ok: true, message: "Chat cleared.", kept: true })
    expect(await clearChat("acme", "c1")).toMatchObject({ ok: true, kept: true })
    expect(refreshSession).toHaveBeenCalledWith({ companyId: "acme", chatId: "c1" })
  })
  it("a chat that went away has no session to start again", async () => {
    clearChatImpl.mockResolvedValue({ ok: true, message: "Chat cleared." })
    await clearChat("acme", "c1")
    expect(refreshSession).not.toHaveBeenCalled()
  })
})
