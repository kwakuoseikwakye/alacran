import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/company-commands/pending-reviews", () => ({ listPendingReviews: vi.fn(async () => []) }))
const pendingFacts = vi.hoisted(() => ({ n: 0 }))
vi.mock("@/lib/memory-core/proposals", () => ({ countPendingProposals: async () => pendingFacts.n }))
const stored = vi.hoisted(() => ({ actions: [] as unknown[] }))
vi.mock("@/lib/tools/actions-store", () => ({ listToolActions: async () => stored.actions }))

import { countWaitingApprovals } from "./pending-approvals"
import { actionViews, trayFor } from "./waiting"
import type { ProposalView } from "@/lib/memory-core/proposals"
import type { ToolAction } from "@/lib/tools/actions-store"

const HERE = "aaaaaaaa-2222-4333-8444-555555555555"
const OTHER = "bbbbbbbb-2222-4333-8444-555555555555"
const STILL = "cccccccc-2222-4333-8444-555555555555"
const agent = { id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" as const }

const action = (id: string, chatId: string): ToolAction =>
  ({ id, chatId, toolId: "mcp:figma", name: "post", arguments: {}, summary: `Do ${id}`, createdAt: "2026-12-10T09:00:00Z", status: "pending" }) as ToolAction
const fact = (id: string, chatId: string) =>
  ({ id, chatId, status: "pending", changes: [{ field: "x", label: "Price", value: "1" }] }) as unknown as ProposalView

describe("AC8: a card drafted in a cleared chat stays in the tray, never a link to the chat that is gone", () => {
  it("goes to the tray's cards (and ships its view), while a card in a chat that still exists stays a link; the count never moves", async () => {
    const actions = [action("act-cleared", OTHER), action("act-still", STILL)]
    const facts = [fact("fact-cleared", OTHER)]
    const all = { reviews: [], facts, actions }
    const chats = new Set([HERE, STILL])

    const tray = trayFor(all, HERE, [], chats)
    expect(tray.actions.map((a) => a.id)).toEqual(["act-cleared"])
    expect(tray.facts.map((f) => f.id)).toEqual(["fact-cleared"])
    expect(tray.elsewhere).toEqual([{ chatId: STILL, summary: "Do act-still" }])
    expect(Object.keys(actionViews(actions, tray, [], "Ama", []))).toEqual(["act-cleared"])

    // Before Clear (no set given) both were links: the count is the same either way, and equals the sidebar's.
    const before = trayFor(all, HERE, [])
    expect(before.elsewhere.map((e) => e.chatId)).toEqual([OTHER, OTHER, STILL])
    expect(tray.count).toBe(before.count)
    stored.actions = actions
    pendingFacts.n = facts.length
    expect(await countWaitingApprovals(agent)).toBe(tray.count)
    // Can't tell which chats exist: every link kept, as today.
    expect(trayFor(all, HERE, [], null).elsewhere).toHaveLength(3)
  })
})
