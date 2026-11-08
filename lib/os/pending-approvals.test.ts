import { describe, it, expect, vi, beforeEach } from "vitest"

const listPendingReviews = vi.fn()

vi.mock("@/lib/company-commands/pending-reviews", () => ({
  listPendingReviews: (...args: unknown[]) => listPendingReviews(...args),
}))
const openFlagCount = vi.fn(async () => 0)
vi.mock("@/lib/jobs/view", () => ({
  openFlagCount: () => openFlagCount(),
}))
const countPendingProposals = vi.fn(async () => 0)
vi.mock("@/lib/memory-core/proposals", () => ({ countPendingProposals: () => countPendingProposals() }))

import { countWaitingApprovals } from "./pending-approvals"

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

  it("adds what unattended jobs flagged for a person", async () => {
    listPendingReviews.mockResolvedValue([review("digest")])
    openFlagCount.mockResolvedValueOnce(2)
    expect(await countWaitingApprovals(agent)).toBe(3)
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

  it("asks about that one company only", async () => {
    listPendingReviews.mockResolvedValue([])
    await countWaitingApprovals(agent)
    expect(listPendingReviews).toHaveBeenCalledWith([agent])
  })
})
