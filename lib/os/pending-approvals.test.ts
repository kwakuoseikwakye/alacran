import { describe, it, expect, vi, beforeEach } from "vitest"

const listPendingReviews = vi.fn()

vi.mock("@/lib/company-commands/pending-reviews", () => ({
  listPendingReviews: (...args: unknown[]) => listPendingReviews(...args),
}))
const countPendingProposals = vi.fn(async () => 0)
vi.mock("@/lib/memory-core/proposals", () => ({ countPendingProposals: () => countPendingProposals() }))
const listToolActions = vi.fn(async (): Promise<Array<{ status: string }>> => [])
vi.mock("@/lib/tools/actions-store", () => ({ listToolActions: (...args: unknown[]) => listToolActions(...(args as [])) }))
const companyLevel = vi.fn(async () => "ask")
vi.mock("@/lib/chat-engine/selection", () => ({ companyLevel: () => companyLevel() }))

import { countWaitingApprovals, listWaitingReviews } from "./pending-approvals"
import { trayFor } from "./waiting"
import type { PendingReview } from "@/lib/company-commands/pending-reviews"
import type { ProposalView } from "@/lib/memory-core/proposals"
import type { ToolAction } from "@/lib/tools/actions-store"
import type { ChatTurn } from "@/lib/chat/thread"

const agent = { id: "acme", name: "Acme", rootPath: "/companies/acme", kind: "command-set" as const }
const review = (commandId: string) => ({ agentId: "acme", commandId })

beforeEach(() => {
  listPendingReviews.mockReset()
})

describe("countWaitingApprovals", () => {
  it("counts command reviews", async () => {
    listPendingReviews.mockResolvedValue([review("digest"), review("retro")])
    expect(await countWaitingApprovals(agent)).toBe(2)
  })

  it("adds facts the chat suggested saving, so the assistant never says nothing is waiting while one does (AC10)", async () => {
    listPendingReviews.mockResolvedValue([])
    countPendingProposals.mockResolvedValueOnce(2)
    expect(await countWaitingApprovals(agent)).toBe(2)
  })

  it("is 0 when nothing at all is waiting", async () => {
    listPendingReviews.mockResolvedValue([])
    expect(await countWaitingApprovals(agent)).toBe(0)
  })

  it("is null, never 0, when the command reviews cannot be listed, so nobody is told nothing is waiting", async () => {
    listPendingReviews.mockRejectedValue(new Error("disk gone"))
    expect(await countWaitingApprovals(agent)).toBeNull()
  })

  it("adds the assistant's pending tool actions, and only pending ones", async () => {
    listPendingReviews.mockResolvedValue([review("digest")])
    listToolActions.mockResolvedValueOnce([{ status: "pending" }, { status: "done" }, { status: "discarded" }, { status: "pending" }])
    expect(await countWaitingApprovals(agent)).toBe(3)
  })

  it("ignores another company's reviews even if the list returns them", async () => {
    listPendingReviews.mockResolvedValue([review("digest"), { agentId: "other", commandId: "digest" }])
    expect(await countWaitingApprovals(agent)).toBe(1)
  })

  it("asks about that one company only", async () => {
    listPendingReviews.mockResolvedValue([])
    await countWaitingApprovals(agent)
    expect(listPendingReviews).toHaveBeenCalledWith([agent])
  })

  // The sidebar badge and the chat's tray are two sums over the same things. Fed the same
  // fixtures (settled items, inline cards, another chat's card, a fact with no chat), they must
  // agree. A new pending card kind added to one and not the other fails here.
  it("equals the tray's count for the same fixtures", async () => {
    const HERE = "aaaaaaaa-1111-4222-8333-444444444444"
    const THERE = "bbbbbbbb-1111-4222-8333-444444444444"
    const reviews = [review("digest"), review("retro")] as unknown as PendingReview[]
    const f = (id: string, status: ProposalView["status"], chatId?: string): ProposalView => ({
      id, status, changes: [{ field: "f", label: "Price", was: "", wasText: "", now: "x" }], because: "", outside: false, createdAt: "", ...(chatId ? { chatId } : {}),
    })
    const facts = [f("p1", "pending"), f("p2", "pending", HERE), f("p3", "kept", HERE)]
    const a = (id: string, chatId: string, status: ToolAction["status"]): ToolAction => ({ id, chatId, toolId: "mcp:figma", name: "post", arguments: {}, summary: id, createdAt: "", status })
    // A skill drafted in chat is one more pending action: counted by both, with no kind of its own.
    const skill = (id: string, chatId: string, status: ToolAction["status"]): ToolAction => ({ ...a(id, chatId, status), toolId: "alacran:skill", name: id, arguments: { description: "d", files: { "SKILL.md": "x" } } })
    const actions = [a("a1", HERE, "pending"), a("a2", THERE, "pending"), a("a3", HERE, "done"), skill("s1", HERE, "pending"), skill("s2", THERE, "pending"), skill("s3", HERE, "done")]
    const turns: ChatTurn[] = [{
      v: 1, id: "t", role: "assistant", replyTo: "u", status: "finished", text: "", sources: [], executorId: "claude-code", at: "",
      cards: [{ kind: "action", actionId: "a1", summary: "x" }, { kind: "fact", proposal: facts[1] }],
    }]

    listPendingReviews.mockResolvedValue(reviews)
    countPendingProposals.mockResolvedValueOnce(facts.filter((x) => x.status === "pending").length)
    listToolActions.mockResolvedValueOnce(actions)
    const badge = await countWaitingApprovals(agent)
    expect(badge).toBe(trayFor({ reviews, facts, actions }, HERE, turns).count)
    expect(badge).toBe(8)
  })
})

// Owner, 2026-12-12: at Auto a finished run's diff saves itself, so only a review the sweep refused (it carries the
// sentence why) is waiting. The badge and the tray still read one function.
describe("listWaitingReviews at Auto", () => {
  it("counts only reviews that waited, at Auto; every review at Ask", async () => {
    listPendingReviews.mockResolvedValue([review("digest"), { ...review("check-messages"), waiting: "This job reads outside text." }])
    expect(await countWaitingApprovals(agent)).toBe(2)
    companyLevel.mockResolvedValueOnce("auto-edits")
    expect(await countWaitingApprovals(agent)).toBe(1)
    expect(await listWaitingReviews(agent, async () => "auto-edits")).toEqual([{ ...review("check-messages"), waiting: "This job reads outside text." }])
    expect(await listWaitingReviews(agent, async () => "ask")).toHaveLength(2)
  })

  it("a company the sweep never commits for (not command-set) keeps every review waiting, even at Auto", async () => {
    listPendingReviews.mockResolvedValue([review("digest"), { ...review("refresh"), waiting: "x" }])
    expect(await listWaitingReviews({ ...agent, kind: "report-log" as const }, async () => "auto-edits")).toHaveLength(2)
  })

  it("the tray fed listWaitingReviews equals the badge at Auto", async () => {
    const HERE = "aaaaaaaa-1111-4222-8333-444444444444"
    listPendingReviews.mockResolvedValue([review("digest"), { ...review("refresh"), waiting: "Couldn't verify." }, { agentId: "other", commandId: "x", waiting: "y" }])
    companyLevel.mockResolvedValue("auto-edits")
    const reviews = await listWaitingReviews(agent)
    countPendingProposals.mockResolvedValueOnce(0)
    listToolActions.mockResolvedValueOnce([])
    const badge = await countWaitingApprovals(agent)
    expect(badge).toBe(trayFor({ reviews, facts: [], actions: [] }, HERE, []).count)
    expect(badge).toBe(1)
    companyLevel.mockReset()
    companyLevel.mockResolvedValue("ask")
  })
})
