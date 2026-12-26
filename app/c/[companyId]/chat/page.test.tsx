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
const open = (companyId = "acme", query: { waiting?: string | string[]; skills?: string | string[]; files?: string | string[] } = {}) =>
  AssistantPage({ params: Promise.resolve({ companyId }), searchParams: Promise.resolve(query) })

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

  // AC17: the old Approvals address arrives as ?waiting=1 and opens the chat with its tray.
  it("carries ?waiting=1 onto the chat it opens", async () => {
    vi.mocked(listChats).mockResolvedValueOnce([{ chatId: CHAT, title: "hi", updatedAt: "2026-11-05T10:00:00.000Z", unread: false }])
    await expect(open("acme", { waiting: "1" })).rejects.toThrow(`redirect:/c/acme/chat/${CHAT}?waiting=1`)
    await expect(open("acme", { waiting: "1" })).rejects.toThrow("redirect:/c/acme/chat/new?waiting=1")
  })

  // AC20: the old Skills page arrives as ?skills=1 and opens the chat with its skills list.
  it("carries ?skills=1 onto the chat it opens, with and without ?waiting=1", async () => {
    await expect(open("acme", { skills: "1" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new\?skills=1$/)
    await expect(open("acme", { skills: "1", waiting: "1" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new\?waiting=1&skills=1$/)
  })

  it("carries ?files=1 on the same way, and Skills wins when both are asked for", async () => {
    await expect(open("acme", { files: "1" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new\?files=1$/)
    await expect(open("acme", { files: "1", skills: "1" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new\?skills=1$/)
  })

  it("forwards nothing else", async () => {
    await expect(open("acme", { files: "yes" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new$/)
    await expect(open("acme", { waiting: "yes" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new$/)
    await expect(open("acme", { waiting: ["1", "1"] })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new$/)
    await expect(open("acme", { skills: "yes" })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new$/)
    await expect(open("acme", { skills: ["1", "1"] })).rejects.toThrow(/^redirect:\/c\/acme\/chat\/new$/)
  })
})
