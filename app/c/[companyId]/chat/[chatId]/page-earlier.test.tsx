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
vi.mock("@/lib/connect/connect-status-impl", () => ({ companyAiStatusImpl: vi.fn() }))
vi.mock("@/lib/ai-executor-registry", () => ({ resolveAiExecutorForAgent: vi.fn(async () => ({ id: "claude-code", label: "Claude Code" })) }))
vi.mock("@/lib/executor-readiness", () => ({ readinessOf: vi.fn(() => "ready") }))
vi.mock("@/lib/os/first-run-state", () => ({ readFirstRun: vi.fn() }))
vi.mock("@/lib/assistant/resolve-persona", () => ({ readPersonaForCompany: vi.fn(async () => null) }))
vi.mock("@/lib/migrate/notice", () => ({ readMigrationNotice: vi.fn(async () => null), noticeLines: () => ["moved"] }))
vi.mock("@/components/os/dashboard/ai-setup-card", () => ({ AiSetupCard: () => null }))
vi.mock("@/components/os/dashboard/first-run-hero", () => ({ FirstRunHero: () => null }))
vi.mock("@/components/os/dashboard/migration-notice", () => ({ MigrationNotice: () => null }))
vi.mock("@/lib/chat/conversation", () => ({ MAX_TURN_TEXT: 40_000, READ_ALL: { maxBytes: Infinity, maxRecords: Infinity }, readRecentTurns: vi.fn(async () => []) }))
vi.mock("@/lib/chat/chat-files", () => ({ chatFilesView: vi.fn(async () => ({ earlier: false, chats: null })) }))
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


import ChatPage from "./page"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { checkRunLockStatus } from "@/lib/company-commands/run-lock"
import { getCompanyOntologyImpl } from "@/lib/get-company-ontology-impl"
import { companyAiStatusImpl } from "@/lib/connect/connect-status-impl"
import { readFirstRun } from "@/lib/os/first-run-state"
import { CompanyChat } from "@/components/os/chat/company-chat"
import { READ_ALL, readRecentTurns } from "@/lib/chat/conversation"
import { chatFilesView } from "@/lib/chat/chat-files"
import { WaitingTray } from "@/components/os/chat/waiting-tray"
import { listToolActions } from "@/lib/tools/actions-store"

const CHAT = "cccccccc-2222-4333-8444-555555555555"
const OTHER = "dddddddd-2222-4333-8444-555555555555"

async function render(search: Record<string, string> = {}) {
  vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: "command-set" }] as never)
  vi.mocked(listPendingReviews).mockResolvedValue([])
  vi.mocked(companyAiStatusImpl).mockResolvedValue({ id: "claude-code", label: "Claude Code", connected: true, detail: "", guidance: { steps: [] } } as never)
  vi.mocked(checkRunLockStatus).mockResolvedValue({ running: false })
  vi.mocked(getCompanyOntologyImpl).mockResolvedValue({ ok: false, message: "none", nothingSaved: true } as never)
  vi.mocked(readFirstRun).mockResolvedValue({})
  return ChatPage({ params: Promise.resolve({ companyId: "acme", chatId: CHAT }), searchParams: Promise.resolve(search) })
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
const chatProps = (tree: unknown) => findAll(tree, (el) => el.type === CompanyChat)[0].props as Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
})

describe("AC6: Show earlier messages", () => {
  it("a chat holding more than the page read offers the rest, keeping an open Skills list", async () => {
    vi.mocked(chatFilesView).mockResolvedValueOnce({ earlier: true, chats: new Set([CHAT]) })
    expect(chatProps(await render())).toMatchObject({ earlierHref: `/c/acme/chat/${CHAT}?earlier=1` })
    expect(readRecentTurns).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT })
    vi.mocked(chatFilesView).mockResolvedValueOnce({ earlier: true, chats: new Set([CHAT]) })
    expect(chatProps(await render({ skills: "1" }))).toMatchObject({ earlierHref: `/c/acme/chat/${CHAT}?earlier=1&skills=1` })
  })

  it("?earlier=1 reads the whole chat and offers nothing more", async () => {
    const tree = await render({ earlier: "1" })
    expect(readRecentTurns).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT }, READ_ALL)
    expect(chatFilesView).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT }, 0, true)
    expect(chatProps(tree).earlierHref).toBeUndefined()
  })
})

describe("AC8: the tray knows which chats still exist", () => {
  it("a card drafted in a cleared chat is a card in the tray, not a link to the chat", async () => {
    vi.mocked(listToolActions).mockResolvedValueOnce([
      { id: "act-1", chatId: OTHER, toolId: "mcp:figma", name: "x", arguments: {}, summary: "Post it", createdAt: "2026-12-10T09:00:00Z", status: "pending" },
    ] as never)
    vi.mocked(chatFilesView).mockResolvedValueOnce({ earlier: false, chats: new Set([CHAT]) })
    const tray = findAll(await render(), (el) => el.type === WaitingTray)[0].props as { tray: { actions: Array<{ id: string }>; elsewhere: unknown[]; count: number } }
    expect(tray.tray.actions.map((a) => a.id)).toEqual(["act-1"])
    expect(tray.tray.elsewhere).toEqual([])
    expect(tray.tray.count).toBe(1)
  })
})
