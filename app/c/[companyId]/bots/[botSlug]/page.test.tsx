import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound")
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn(async () => [{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }]) }))
vi.mock("@/lib/bots/bots", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/bots/bots")>()
  return { ...real, listBots: vi.fn(async () => [real.implicitAssistant()]) }
})
vi.mock("@/lib/chat/conversation", () => ({ listChats: vi.fn(async () => []) }))

import BotPage from "./page"
import { listChats } from "@/lib/chat/conversation"

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const open = (botSlug: string) => BotPage({ params: Promise.resolve({ companyId: "acme", botSlug }) })

beforeEach(() => vi.clearAllMocks())

describe("/c/<id>/bots/<bot>", () => {
  it("is force-dynamic", async () => {
    expect((await import("./page")).dynamic).toBe("force-dynamic")
  })

  it("opens the bot's newest chat", async () => {
    vi.mocked(listChats).mockResolvedValueOnce([{ chatId: CHAT, title: "hi", updatedAt: "2026-11-05T10:00:00.000Z", unread: false }])
    await expect(open("assistant")).rejects.toThrow(`redirect:/c/acme/bots/assistant/${CHAT}`)
    expect(listChats).toHaveBeenCalledWith("acme", "assistant", {}, 1)
  })

  it("opens a new chat when the bot has none", async () => {
    await expect(open("assistant")).rejects.toThrow("redirect:/c/acme/bots/assistant/new")
  })

  it("an unknown bot is not found", async () => {
    await expect(open("nobody")).rejects.toThrow("notFound")
    await expect(open("../x")).rejects.toThrow("notFound")
  })
})
