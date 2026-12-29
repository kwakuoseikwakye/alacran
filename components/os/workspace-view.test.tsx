import { describe, it, expect, vi } from "vitest"
import React from "react"
globalThis.React = React

const redirect = vi.fn((to: string) => {
  throw new Error(`redirect:${to}`)
})
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }))
vi.mock("@/lib/get-effective-agents", () => ({
  getEffectiveAgents: vi.fn(),
  getEffectiveAdapters: vi.fn(async () => ({})),
  getEffectiveSkillAdapters: vi.fn(async () => ({})),
}))
vi.mock("@/lib/avatars-registry", () => ({ getAvatars: vi.fn(async () => []) }))
vi.mock("@/lib/get-all-activities", () => ({ getAllActivities: vi.fn(async () => []), mergeAndSortActivities: () => [] }))
vi.mock("@/lib/get-all-skills", () => ({ getAllSkills: vi.fn(async () => []), mergeAndSortSkills: () => [] }))
vi.mock("@/lib/google-accounts", () => ({ listGoogleAccountEmails: vi.fn(async () => []) }))
vi.mock("@/lib/company-commands/pending-reviews", () => ({ listPendingReviews: vi.fn(async () => []) }))
vi.mock("@/lib/os/pending-approvals", () => ({ countWaitingApprovals: vi.fn(async () => 2) }))
vi.mock("@/lib/chat/conversation", () => ({ listChats: vi.fn(async () => []) }))
vi.mock("@/lib/company-commands/run-signals", () => ({ getRunSignals: vi.fn(async () => ({})) }))
vi.mock("@/lib/skills/departments", () => ({ departmentsByPath: vi.fn(async () => ({})) }))
vi.mock("@/lib/sharing/actions-impl", () => ({ listLiveLinksImpl: vi.fn(async () => []) }))
vi.mock("@/lib/agent-card-flags", () => ({ getAgentCardFlags: vi.fn(async () => ({})) }))
vi.mock("@/lib/vendored-skills", () => ({ isAppManagedSkillPath: vi.fn(async () => false) }))
vi.mock("@/lib/terminal/sessions", () => ({ getCompanyTerminalStatus: () => null }))
vi.mock("@/lib/enter-company", () => ({ enterCompany: vi.fn() }))
vi.mock("@/components/agent-card", () => ({ AgentCard: () => null }))
vi.mock("@/components/workspace", () => ({ Workspace: () => null }))
vi.mock("@/components/add-company-form", () => ({ AddCompanyForm: () => null }))

import { WorkspaceView } from "./workspace-view"
import { getEffectiveAgents } from "@/lib/get-effective-agents"

describe("the company picker on a fresh install (Review Focus 3)", () => {
  it("no agents at all: sends the person to /welcome", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValue([])
    await expect(WorkspaceView({})).rejects.toThrow("redirect:/welcome")
  })

  it("any agent, a built-in included: no redirect, the picker renders", async () => {
    redirect.mockClear()
    vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "plh-ops", name: "PLH Ops", rootPath: "/fake/plh", kind: "command-set" }] as never)
    await expect(WorkspaceView({})).resolves.toBeTruthy()
    expect(redirect).not.toHaveBeenCalled()
  })
})
