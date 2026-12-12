import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

vi.mock("@/lib/company-commands/pending-reviews", () => ({ listPendingReviews: vi.fn(async () => []) }))
vi.mock("@/lib/memory-core/proposals", () => ({ countPendingProposals: async () => 0 }))
const stored = vi.hoisted(() => ({ actions: [] as unknown[] }))
vi.mock("@/lib/tools/actions-store", () => ({ listToolActions: async () => stored.actions }))

import { countWaitingApprovals } from "./pending-approvals"
import { trayFor } from "./waiting"
import { appendTurn } from "@/lib/chat/conversation"
import { archiveChatImpl, chatFilesView, deleteChatImpl } from "@/lib/chat/chat-files"
import type { ToolAction } from "@/lib/tools/actions-store"

const HERE = "aaaaaaaa-2222-4333-8444-555555555555"
const ARCHIVED = "bbbbbbbb-2222-4333-8444-555555555555"
const DELETED = "cccccccc-2222-4333-8444-555555555555"
const agent = { id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" as const }
const action = (id: string, chatId: string): ToolAction =>
  ({ id, chatId, toolId: "mcp:figma", name: "post", arguments: {}, summary: `Do ${id}`, createdAt: "2026-12-10T09:00:00Z", status: "pending" }) as ToolAction

let base: string
beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "alacran-waiting-archived-"))
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe("AC11: archiving or deleting a chat never hides what waits for the owner's OK", () => {
  it("an archived chat's item stays a link to it, a deleted chat's moves into the tray, and the count equals countWaitingApprovals", async () => {
    const dataDir = path.join(base, "chats")
    const deps = { dataDir, trashRoot: path.join(base, "trash"), agents: async () => [{ id: "acme" }] }
    for (const chatId of [HERE, ARCHIVED, DELETED]) {
      await appendTurn({ companyId: "acme", chatId }, { v: 1, id: "u-1", role: "user", text: "hi", at: "2026-12-10T09:00:00Z" }, { dataDir })
    }
    const actions = [action("act-archived", ARCHIVED), action("act-deleted", DELETED)]
    const all = { reviews: [], facts: [], actions }
    const before = trayFor(all, HERE, [], (await chatFilesView({ companyId: "acme", chatId: HERE }, 0, false, deps)).chats)

    expect((await archiveChatImpl("acme", ARCHIVED, deps)).ok).toBe(true)
    expect((await deleteChatImpl("acme", DELETED, deps)).ok).toBe(true)

    const tray = trayFor(all, HERE, [], (await chatFilesView({ companyId: "acme", chatId: HERE }, 0, false, deps)).chats)
    expect(tray.elsewhere).toEqual([{ chatId: ARCHIVED, summary: "Do act-archived" }])
    expect(tray.actions.map((a) => a.id)).toEqual(["act-deleted"])
    expect(tray.count).toBe(before.count)
    stored.actions = actions
    expect(await countWaitingApprovals(agent)).toBe(tray.count)
  })
})
