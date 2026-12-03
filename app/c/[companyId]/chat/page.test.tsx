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
vi.mock("@/lib/chat/conversation", () => ({ listChats: vi.fn(async () => []) }))

import AssistantPage from "./page"
import { listChats } from "@/lib/chat/conversation"

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const open = (companyId = "acme") => AssistantPage({ params: Promise.resolve({ companyId }) })

beforeEach(() => vi.clearAllMocks())

describe("/c/<id>/chat", () => {
  it("is force-dynamic", async () => {
    expect((await import("./page")).dynamic).toBe("force-dynamic")
  })

  it("opens the assistant's newest chat", async () => {
    vi.mocked(listChats).mockResolvedValueOnce([{ chatId: CHAT, title: "hi", updatedAt: "2026-11-05T10:00:00.000Z", unread: false }])
    await expect(open()).rejects.toThrow(`redirect:/c/acme/chat/${CHAT}`)
    expect(listChats).toHaveBeenCalledWith("acme", {}, 1)
  })

  it("opens a new chat when it has none", async () => {
    await expect(open()).rejects.toThrow("redirect:/c/acme/chat/new")
  })

  it("an unknown company is not found", async () => {
    await expect(open("nobody")).rejects.toThrow("notFound")
  })
})
