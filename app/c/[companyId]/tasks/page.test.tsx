import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound")
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn() }))
vi.mock("@/lib/company-commands/pending-reviews", () => ({ listPendingReviews: vi.fn() }))
vi.mock("@/lib/os/first-run-state", () => ({ readFirstRun: vi.fn(async () => ({})) }))
vi.mock("@/components/os/tasks-board", () => ({ TasksBoard: () => null }))
vi.mock("@/components/os/loop-strip", () => ({ LoopStrip: () => null }))
vi.mock("@/lib/memory-core/proposals", () => ({ listProposals: vi.fn(async () => []) }))
vi.mock("@/components/os/chat/save-card", () => ({ SaveCard: () => null }))

import TasksPage from "./page"
import { TasksBoard } from "@/components/os/tasks-board"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { listProposals } from "@/lib/memory-core/proposals"
import { SaveCard } from "@/components/os/chat/save-card"

async function render(opts: { pending?: string[] } = {}) {
  vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }] as never)
  vi.mocked(listPendingReviews).mockResolvedValue((opts.pending ?? []).map((commandId) => ({ agentId: "acme", commandId })))
  return TasksPage({ params: Promise.resolve({ companyId: "acme" }) })
}

function findAll(node: unknown, match: (el: React.ReactElement) => boolean, out: React.ReactElement[] = []): React.ReactElement[] {
  if (Array.isArray(node)) {
    node.forEach((child) => findAll(child, match, out))
    return out
  }
  if (!React.isValidElement(node)) return out
  if (match(node)) out.push(node)
  findAll((node.props as { children?: unknown }).children, match, out)
  return out
}
const ofType = (tree: unknown, type: unknown) => findAll(tree, (el) => el.type === type)

beforeEach(() => vi.clearAllMocks())

describe("Approvals page", () => {
  it("command reviews still reach the board untouched", async () => {
    const tree = await render({ pending: ["digest"] })
    expect(ofType(tree, TasksBoard)[0].props).toMatchObject({
      companyId: "acme",
      reviews: [{ agentId: "acme", commandId: "digest" }],
    })
  })

  it("a pending make-posts review still reaches the board, with no separate posts section", async () => {
    const tree = await render({ pending: ["make-posts", "digest"] })
    expect(ofType(tree, TasksBoard)[0].props).toMatchObject({
      reviews: [{ commandId: "make-posts" }, { commandId: "digest" }],
    })
    expect(JSON.stringify(tree)).not.toContain("Posts to approve")
    expect(JSON.stringify(tree)).not.toContain("Unattended jobs")
  })

  it("an unknown company is a 404 before anything is read", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([])
    await expect(TasksPage({ params: Promise.resolve({ companyId: "ghost" }) })).rejects.toThrow("notFound")
  })
})

describe("Approvals and the chat's waiting facts (AC10)", () => {
  const FACT = { id: "p1", status: "pending", changes: [], because: "you said so", outside: false, createdAt: "" }

  it("shows each waiting fact as a Save card, keeps them off the board, and the board says nothing about being empty", async () => {
    vi.mocked(listProposals).mockResolvedValueOnce([FACT] as never)
    const tree = await render({ pending: ["digest"] })
    expect(listProposals).toHaveBeenCalledWith("acme", { status: "pending" })
    const cards = ofType(tree, SaveCard)
    expect(cards).toHaveLength(1)
    expect(cards[0].props).toMatchObject({ companyId: "acme", proposal: FACT })
    expect(JSON.stringify(tree)).toContain("Facts to save")
    expect(ofType(tree, TasksBoard)[0].props).toMatchObject({ suppressEmpty: true, reviews: [{ agentId: "acme", commandId: "digest" }] })
  })

  it("with nothing waiting, no section", async () => {
    const tree = await render()
    expect(ofType(tree, SaveCard)).toHaveLength(0)
    expect(JSON.stringify(tree)).not.toContain("Facts to save")
  })
})
