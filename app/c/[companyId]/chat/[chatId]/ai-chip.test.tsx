import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

vi.mock("next/link", () => ({ default: "a" }))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound")
  },
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`)
  },
}))
vi.mock("@/lib/get-effective-agents", () => ({ getEffectiveAgents: vi.fn() }))
vi.mock("@/lib/company-commands/pending-reviews", () => ({ listPendingReviews: vi.fn() }))
vi.mock("@/lib/company-commands/run-lock", () => ({ checkRunLockStatus: vi.fn() }))
vi.mock("@/lib/get-company-ontology-impl", () => ({ getCompanyOntologyImpl: vi.fn() }))
vi.mock("@/lib/connect/connect-status-impl", () => ({ companyAiStatusImpl: vi.fn(), aiExecutorStatusesImpl: vi.fn() }))
vi.mock("@/lib/ai-executor-registry", () => ({ resolveAiExecutorForAgent: vi.fn(async () => ({ id: "claude-code", label: "Claude Code" })) }))
vi.mock("@/lib/executor-readiness", () => ({ readinessOf: vi.fn(() => "ready") }))
vi.mock("@/lib/os/first-run-state", () => ({ readFirstRun: vi.fn() }))
vi.mock("@/lib/assistant/resolve-persona", () => ({ readPersonaForCompany: vi.fn(async () => null) }))
vi.mock("@/lib/migrate/notice", () => ({ readMigrationNotice: vi.fn(async () => null), noticeLines: () => ["moved"] }))
vi.mock("@/components/os/dashboard/ai-setup-card", () => ({ AiSetupCard: () => null }))
vi.mock("@/components/os/dashboard/first-run-hero", () => ({ FirstRunHero: () => null }))
vi.mock("@/components/os/dashboard/migration-notice", () => ({ MigrationNotice: () => null }))
vi.mock("@/lib/chat/conversation", () => ({ MAX_TURN_TEXT: 40_000, readRecentTurns: vi.fn(async () => []) }))
vi.mock("@/lib/chat/own-copy", () => ({ hasOwnCopy: vi.fn(async () => false) }))
vi.mock("@/lib/chat/send-later", () => ({ listQueuedSends: vi.fn(async () => []) }))
vi.mock("@/lib/memory-core/proposals", () => ({ listProposals: vi.fn(async () => []), readMemory: vi.fn(async () => ({ facts: [], files: [] })) }))
vi.mock("@/components/os/chat/company-chat", () => ({ CompanyChat: () => null }))
vi.mock("@/lib/tools/actions-store", () => ({ listToolActions: vi.fn(async () => []) }))
vi.mock("@/lib/tools/connected", () => ({ listConnectedToolsCached: vi.fn(async () => []) }))
vi.mock("@/lib/assistant/settings", () => ({ readAssistantSettings: vi.fn(async () => ({ tools: [], routines: [] })) }))
vi.mock("@/lib/os/skills/panel", () => ({ readSkillsPanel: vi.fn(async () => ({ skills: [], packs: [], library: [], needsMove: false })) }))
vi.mock("@/components/os/skills/skills-panel", () => ({ SkillsPanel: () => null }))
vi.mock("@/lib/adopt-folder-impl", () => ({ isEmptyCompany: vi.fn(async () => false) }))
vi.mock("@/lib/voice/settings-impl", () => ({ readVoiceSettingsViewImpl: vi.fn(async () => ({ readAloud: false, speaker: "system", hasElevenLabsKey: false, elevenlabsVoiceId: null, persona: null })) }))
vi.mock("@/lib/chat/chat-ai-store", () => ({ readAiLimits: vi.fn(async () => []) }))

import ChatPage from "./page"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { checkRunLockStatus } from "@/lib/company-commands/run-lock"
import { getCompanyOntologyImpl } from "@/lib/get-company-ontology-impl"
import * as connectStatus from "@/lib/connect/connect-status-impl"
import { readFirstRun } from "@/lib/os/first-run-state"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { readAiLimits } from "@/lib/chat/chat-ai-store"
import { AiMenuProvider, ChatAgentMenu } from "@/components/os/chat/agent-picker"
import { ChatHeader } from "@/components/os/chat/chat-header"
import { CompanyChat } from "@/components/os/chat/company-chat"

const CHAT = "cccccccc-2222-4333-8444-555555555555"

async function render(kind: "command-set" | "external" = "command-set") {
  vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind }] as never)
  vi.mocked(listPendingReviews).mockResolvedValue([])
  vi.mocked(connectStatus.companyAiStatusImpl).mockResolvedValue({ id: "claude-code", label: "Claude Code", connected: true, detail: "", guidance: { steps: [] } } as never)
  vi.mocked(checkRunLockStatus).mockResolvedValue({ running: false })
  vi.mocked(getCompanyOntologyImpl).mockResolvedValue({ ok: false, message: "none", nothingSaved: true } as never)
  vi.mocked(readFirstRun).mockResolvedValue({})
  return ChatPage({ params: Promise.resolve({ companyId: "acme", chatId: CHAT }), searchParams: Promise.resolve({}) })
}

function findAll(node: unknown, match: (el: React.ReactElement) => boolean, out: React.ReactElement[] = []): React.ReactElement[] {
  if (Array.isArray(node)) {
    node.forEach((child) => findAll(child, match, out))
    return out
  }
  if (!React.isValidElement(node)) return out
  if (match(node)) out.push(node)
  findAll((node.props as { children?: unknown }).children, match, out)
  // The picker is handed to the chat as a prop, to be drawn in its message box.
  findAll((node.props as { agentMenu?: unknown }).agentMenu, match, out)
  return out
}
const ofType = (tree: unknown, type: unknown) => findAll(tree, (el) => el.type === type)

const IN_AN_HOUR = () => new Date(Date.now() + 3600_000).toISOString()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveAiExecutorForAgent).mockResolvedValue({ id: "claude-code", label: "Claude Code", chatUsageSource: "claude-rate-limit-event" } as never)
})

// AC11, AC1: the picker carries what is left of the most-used window, and opens in place.
describe("the chat's agent picker", () => {
  it("a known figure is passed as N% left, with Claude Code's readiness; the provider wraps the header and the chat", async () => {
    vi.mocked(readAiLimits).mockResolvedValue([
      { type: "five_hour", at: new Date().toISOString(), utilization: 0.24, resetsAt: IN_AN_HOUR() },
      { type: "seven_day", at: new Date().toISOString(), status: "allowed" },
    ])
    const tree = await render()
    expect(readAiLimits).toHaveBeenCalledWith("claude-code")
    const [picker] = ofType(tree, ChatAgentMenu)
    expect(picker.props).toMatchObject({ companyId: "acme", chatId: CHAT, fallbackLabel: "Claude Code", ready: "ready", left: 76 })
    // The provider wraps the page's content, so the chat and the picker share one menu state; keyed by chat.
    const [provider] = ofType(tree, AiMenuProvider)
    expect(provider.key).toBe(`acme/${CHAT}`)
    // It loads the picker's data once, for the picker, the level pill and each answer's "Answered by" line.
    expect(provider.props).toMatchObject({ companyId: "acme", chatId: CHAT })
    expect(ofType(provider, ChatHeader)).toHaveLength(1)
    expect(ofType(provider, CompanyChat)).toHaveLength(1)
  })

  it("with no known figure, nothing is left to show", async () => {
    vi.mocked(readAiLimits).mockResolvedValue([{ type: "five_hour", at: new Date().toISOString(), status: "allowed_warning", resetsAt: IN_AN_HOUR() }])
    expect(ofType(await render(), ChatAgentMenu)[0].props).toMatchObject({ left: null })
  })

  it("the chat's agent is Claude Code whatever the company's AI for jobs is: its usage is read, and no readiness dot is guessed", async () => {
    vi.mocked(resolveAiExecutorForAgent).mockResolvedValue({ id: "kiro", label: "Kiro", chatUsageSource: null } as never)
    vi.mocked(connectStatus.companyAiStatusImpl).mockResolvedValue({ id: "kiro", label: "Kiro", connected: true, detail: "", guidance: { steps: [] } } as never)
    vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }] as never)
    vi.mocked(listPendingReviews).mockResolvedValue([])
    vi.mocked(checkRunLockStatus).mockResolvedValue({ running: false })
    vi.mocked(getCompanyOntologyImpl).mockResolvedValue({ ok: false, message: "none", nothingSaved: true } as never)
    vi.mocked(readFirstRun).mockResolvedValue({})
    const tree = await ChatPage({ params: Promise.resolve({ companyId: "acme", chatId: CHAT }), searchParams: Promise.resolve({}) })
    expect(readAiLimits).toHaveBeenCalledWith("claude-code")
    expect(ofType(tree, ChatAgentMenu)[0].props).toMatchObject({ fallbackLabel: "Claude Code", ready: undefined })
  })

  // AC17: an external folder keeps a plain label.
  it("an external folder gets a plain label: no picker, no store reads", async () => {
    const tree = await render("external")
    expect(ofType(tree, ChatAgentMenu)).toHaveLength(0)
    const chat = ofType(tree, CompanyChat)[0]
    expect(findAll((chat.props as { agentMenu?: unknown }).agentMenu, (el) => el.type === "span" && (el.props as { className?: string }).className === "ai-chip-btn")).toHaveLength(1)
    expect(readAiLimits).not.toHaveBeenCalled()
  })

  // AC14: no extra CLI probe at render; readiness for the other agents loads when the menu opens.
  it("never asks every AI's status while rendering", async () => {
    await render()
    expect(connectStatus.aiExecutorStatusesImpl).not.toHaveBeenCalled()
    expect(connectStatus.companyAiStatusImpl).toHaveBeenCalledTimes(1)
  })
})
