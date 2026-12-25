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
vi.mock("@/components/os/chat/files-panel", async (real) => ({ ...(await real<typeof import("@/components/os/chat/files-panel")>()), FilesPanel: () => null }))
vi.mock("@/lib/adopt-folder-impl", () => ({ isEmptyCompany: vi.fn(async () => false) }))
// The page now reads Claude Code's usage for the picker whatever the company's AI is: never the real app data.
vi.mock("@/lib/chat/chat-ai-store", () => ({ readAiLimits: vi.fn(async () => []) }))
vi.mock("@/lib/voice/settings-impl", () => ({ readVoiceSettingsViewImpl: vi.fn(async () => ({ readAloud: false, speaker: "system", hasElevenLabsKey: false, elevenlabsVoiceId: null, persona: null })) }))

import ChatPage from "./page"
import { FirstRunHero } from "@/components/os/dashboard/first-run-hero"
import { AiSetupCard } from "@/components/os/dashboard/ai-setup-card"
import { MigrationNotice } from "@/components/os/dashboard/migration-notice"
import { getEffectiveAgents } from "@/lib/get-effective-agents"
import { listPendingReviews } from "@/lib/company-commands/pending-reviews"
import { checkRunLockStatus } from "@/lib/company-commands/run-lock"
import { getCompanyOntologyImpl } from "@/lib/get-company-ontology-impl"
import { companyAiStatusImpl } from "@/lib/connect/connect-status-impl"
import { readFirstRun } from "@/lib/os/first-run-state"
import { CompanyChat } from "@/components/os/chat/company-chat"
import { readRecentTurns } from "@/lib/chat/conversation"
import { listQueuedSends } from "@/lib/chat/send-later"
import { listProposals } from "@/lib/memory-core/proposals"
import { resolveAiExecutorForAgent } from "@/lib/ai-executor-registry"
import { readPersonaForCompany } from "@/lib/assistant/resolve-persona"
import { readMigrationNotice } from "@/lib/migrate/notice"
import { readVoiceSettingsViewImpl } from "@/lib/voice/settings-impl"
import { listToolActions } from "@/lib/tools/actions-store"
import { listConnectedToolsCached } from "@/lib/tools/connected"
import { readAssistantSettings } from "@/lib/assistant/settings"
import { ChatHeader } from "@/components/os/chat/chat-header"
import { ChatAgentMenu } from "@/components/os/chat/agent-picker"
import { ToolsLine } from "@/components/os/chat/tools-line"
import { WaitingTray } from "@/components/os/chat/waiting-tray"
import { TERMINAL_ONLY_NOTE } from "@/lib/assistant/basics"
import { readSkillsPanel } from "@/lib/os/skills/panel"
import { SkillsPanel } from "@/components/os/skills/skills-panel"
import { FilesPanel } from "@/components/os/chat/files-panel"
import { UsageStrip } from "@/components/os/chat/usage-strip"
import { isEmptyCompany } from "@/lib/adopt-folder-impl"
import { AddMemoryCard } from "@/components/os/dashboard/add-memory-card"

const CHAT = "cccccccc-2222-4333-8444-555555555555"

type Scene = {
  kind?: "command-set" | "external"
  aiConnected?: boolean
  answered?: boolean
  pending?: string[]
  running?: boolean
  firstRun?: { firstSavedAt?: string; dismissedAt?: string }
  chatId?: string
  draft?: string | string[]
  waiting?: string
  skills?: string
  files?: string
}

const ANSWERS = { domain: "We cater events in Accra.", stakeholders: [], valueFlow: { input: "", transform: "", output: "" }, bottleneck: "" }

async function render(scene: Scene = {}) {
  const s = { kind: "command-set", aiConnected: true, answered: false, pending: [] as string[], running: false, firstRun: {}, chatId: CHAT, ...scene }
  vi.mocked(getEffectiveAgents).mockResolvedValue([{ id: "acme", name: "Acme", rootPath: "/fake/acme", kind: s.kind }] as never)
  vi.mocked(listPendingReviews).mockResolvedValue(s.pending.map((commandId) => ({ agentId: "acme", commandId })))
  vi.mocked(companyAiStatusImpl).mockResolvedValue({ id: "claude-code", label: "Claude Code", connected: s.aiConnected, detail: "", guidance: { steps: [] } } as never)
  vi.mocked(checkRunLockStatus).mockResolvedValue({ running: s.running })
  vi.mocked(getCompanyOntologyImpl).mockResolvedValue(
    (s.answered ? { ok: true, answers: ANSWERS } : { ok: false, message: "no saved company.yaml yet", nothingSaved: true }) as never
  )
  vi.mocked(readFirstRun).mockResolvedValue(s.firstRun)
  return ChatPage({
    params: Promise.resolve({ companyId: "acme", chatId: s.chatId }),
    searchParams: Promise.resolve({
      ...(s.draft === undefined ? {} : { draft: s.draft }),
      ...(s.waiting === undefined ? {} : { waiting: s.waiting }),
      ...(s.skills === undefined ? {} : { skills: s.skills }),
      ...(s.files === undefined ? {} : { files: s.files }),
    }),
  })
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
const text = (tree: unknown) => JSON.stringify(tree)
const chatProps = (tree: unknown) => ofType(tree, CompanyChat)[0].props as Record<string, unknown>

const longAgo = "2020-01-01T00:00:00.000Z"

beforeEach(() => {
  vi.clearAllMocks()
})

describe("the assistant's chat page", () => {
  it("is force-dynamic", async () => {
    expect((await import("./page")).dynamic).toBe("force-dynamic")
  })

  it("an unknown company is not found", async () => {
    vi.mocked(getEffectiveAgents).mockResolvedValueOnce([])
    await expect(ChatPage({ params: Promise.resolve({ companyId: "ghost", chatId: "new" }), searchParams: Promise.resolve({}) })).rejects.toThrow("notFound")
  })

  // AC6: an old bot address's leftover segment, or any id that isn't a chat's, opens a new chat, never a 404.
  it("an id that isn't a chat's redirects to a new chat", async () => {
    for (const chatId of ["settings", "../etc", "not-a-uuid"]) await expect(render({ chatId })).rejects.toThrow("redirect:/c/acme/chat/new")
  })

  it("renders one chat with its turns, keyed by the chat, with no bot slug anywhere", async () => {
    const TURNS = [{ v: 1, id: "t1", role: "user", text: "hello", at: "2026-11-05T10:00:00Z" }]
    vi.mocked(readRecentTurns).mockResolvedValueOnce(TURNS as never)
    const tree = await render()
    const chats = ofType(tree, CompanyChat)
    expect(chats).toHaveLength(1)
    expect(chats[0].key).toBe(`acme/${CHAT}`)
    expect(chats[0].props).toMatchObject({ companyId: "acme", assistantName: "Assistant", chatId: CHAT, initialTurns: TURNS, canSave: true })
    expect(chats[0].props).not.toHaveProperty("botSlug")
    expect(readRecentTurns).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT })
    expect(listQueuedSends).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT })
  })

  // Owner, 2026-12-13: Preferences › Voice is gone, so a saved read-aloud "on" or ElevenLabs speaker has no switch left
  // and is ignored: nothing reads by itself, and Read this aloud uses the Mac's voice.
  it("ignores a saved read-aloud and ElevenLabs speaker, keeps the system voice, and never passes the key", async () => {
    const persona = { assistantName: "", userName: "", spokenLanguage: "en-US", replyLanguage: "fr-FR", voiceURI: "Samantha" }
    vi.mocked(readVoiceSettingsViewImpl).mockResolvedValue({ readAloud: true, speaker: "elevenlabs", hasElevenLabsKey: true, elevenlabsVoiceId: null, persona })
    vi.mocked(readPersonaForCompany).mockResolvedValue(persona)
    const follows = chatProps(await render())
    expect(follows).toMatchObject({ voiceURI: "Samantha", replyLanguage: "fr-FR" })
    expect(follows.readAloud).toBeUndefined()
    expect(follows.speaker).toBeUndefined()
    expect(JSON.stringify(follows)).not.toMatch(/elevenlabsKey|hasElevenLabsKey/)
    vi.mocked(readPersonaForCompany).mockResolvedValue(null)
  })

  it("a valid chat id with no file yet is an empty chat, not a 404", async () => {
    const tree = await render()
    expect(chatProps(tree)).toMatchObject({ chatId: CHAT, initialTurns: [] })
  })

  it("/new is an empty chat that reads no conversation and no queued sends", async () => {
    const tree = await render({ chatId: "new" })
    expect(chatProps(tree)).toMatchObject({ chatId: "new", initialTurns: [], queued: [] })
    expect(readRecentTurns).not.toHaveBeenCalled()
    expect(listQueuedSends).not.toHaveBeenCalled()
  })

  it("?draft= seeds the box and nothing else (it never sends)", async () => {
    const tree = await render({ chatId: "new", draft: "We moved to Kumasi." })
    expect(chatProps(tree)).toMatchObject({ initialDraft: "We moved to Kumasi." })
    expect(chatProps(await render({ chatId: "new" })).initialDraft).toBeUndefined()
    expect(chatProps(await render({ chatId: "new", draft: ["a", "b"] })).initialDraft).toBeUndefined()
  })

  it("the assistant answers to the name the person gave it", async () => {
    vi.mocked(readPersonaForCompany).mockResolvedValue({ assistantName: "Ama" } as never)
    const tree = await render()
    expect(chatProps(tree)).toMatchObject({ assistantName: "Ama" })
    expect(ofType(tree, ChatHeader)[0].props).toMatchObject({ name: "Ama", companyId: "acme" })
    vi.mocked(readPersonaForCompany).mockResolvedValue(null)
  })

  // AC7: the chip is the chat's agent picker, with Claude Code's readiness dot; no bot settings, no usage on the page.
  it("the AI chip is the chat's agent picker, with Claude Code's dot; no bot settings", async () => {
    const tree = await render()
    expect(resolveAiExecutorForAgent).toHaveBeenCalledWith("acme")
    const [picker] = ofType(tree, ChatAgentMenu)
    expect(picker.props).toMatchObject({ companyId: "acme", fallbackLabel: "Claude Code", ready: "ready" })
    expect(JSON.stringify(picker.props)).not.toContain("Running on")
    expect(text(tree)).not.toMatch(/Bot settings|\/bots\/|usage/i)
    // A failure's Switch AI still has the profile's AI section to fall back to.
    expect(chatProps(tree)).toMatchObject({ executorId: "claude-code", aiHref: "/c/acme/agents#ai" })
  })

  // AC13: above the conversation, only a small header — the name. The picker sits in the message box (2026-12-21).
  it("the header is the name, with no picker, no glyph, no status line and no Running on", async () => {
    const tree = await render()
    const header = ofType(tree, ChatHeader)
    expect(header).toHaveLength(1)
    expect(header[0].props).toMatchObject({ name: "Assistant" })
    expect(ofType((header[0].props as { children?: unknown }).children, ChatAgentMenu)).toHaveLength(0)
    expect(ofType((chatProps(tree) as { agentMenu?: unknown }).agentMenu, ChatAgentMenu)).toHaveLength(1)
    const page = text(tree)
    expect(page).not.toContain("home-chat-glyph")
    expect(page).not.toContain("Running on")
    for (const line of ["Let's set up your business.", "Ready when you are.", "One thing needs your attention.", "Everything is clear.", "Alacrán is preparing your draft."]) {
      expect(page).not.toContain(line)
    }
  })

  it("a folder the app only opens: the chat works, read-only, with no edit links", async () => {
    const tree = await render({ kind: "external" })
    expect(chatProps(tree)).toMatchObject({ canSave: false, aiHref: null })
    expect(text(tree)).not.toContain("/agents#ai")
  })
})

describe("setup leads on the assistant's chat (Ruling 8)", () => {
  it("shows the update notice, the AI setup card and the first-run hero", async () => {
    vi.mocked(readMigrationNotice).mockResolvedValue({} as never)
    const tree = await render({ answered: false })
    expect(ofType(tree, MigrationNotice)).toHaveLength(1)
    expect(ofType(tree, FirstRunHero)[0].props).toMatchObject({ stage: "describe", companyId: "acme", companyName: "Acme" })
    expect(ofType(await render({ aiConnected: false }), AiSetupCard)).toHaveLength(1)
    vi.mocked(readMigrationNotice).mockResolvedValue(null)
  })

  it("business described, nothing drafted yet: offers the first draft", async () => {
    const tree = await render({ answered: true })
    expect(ofType(tree, FirstRunHero)[0].props).toMatchObject({ stage: "first-draft" })
  })

  it("a draft waiting: the hero carries its plain title", async () => {
    const tree = await render({ answered: false, pending: ["define-company"] })
    expect(ofType(tree, FirstRunHero)[0].props).toMatchObject({ stage: "review", running: false, pendingTitle: "Save your company profile" })
  })

  it("a run in flight with nothing waiting: says it is working", async () => {
    const tree = await render({ answered: true, running: true })
    expect(ofType(tree, FirstRunHero)[0].props).toMatchObject({ stage: "review", running: true })
  })

  it("a chat that already has messages: no hero, so the conversation isn't pushed down", async () => {
    vi.mocked(readRecentTurns).mockResolvedValueOnce([{ v: 1, id: "t1", role: "user", text: "hello", at: "2026-11-05T10:00:00Z" }] as never)
    expect(ofType(await render({ answered: false }), FirstRunHero)).toHaveLength(0)
  })

  it("after the first approval or a dismissal: no hero", async () => {
    expect(ofType(await render({ firstRun: { firstSavedAt: longAgo } }), FirstRunHero)).toHaveLength(0)
    expect(ofType(await render({ firstRun: { dismissedAt: longAgo } }), FirstRunHero)).toHaveLength(0)
  })

  it("a waiting fact with no chat is in the tray, and counts", async () => {
    vi.mocked(listProposals).mockResolvedValueOnce([{ id: "p1", status: "pending", changes: [], because: "", outside: false, createdAt: "" }] as never)
    const tree = await render({ firstRun: { firstSavedAt: longAgo } })
    const tray = ofType(tree, WaitingTray)[0].props as { tray: { count: number; facts: Array<{ id: string }> } }
    expect(tray.tray.count).toBe(1)
    expect(tray.tray.facts.map((f) => f.id)).toEqual(["p1"])
  })

  it("an external company is never guided", async () => {
    const tree = await render({ kind: "external", answered: false })
    expect(ofType(tree, FirstRunHero)).toHaveLength(0)
  })

  it("'At a glance' is gone", async () => {
    expect(text(await render({ firstRun: { firstSavedAt: longAgo } }))).not.toContain("At a glance")
  })
})

describe("the first chat's opening line (Ruling 8)", () => {
  const LINE = "Hi! I don't know anything about Acme yet. What do you sell, and who to?"

  it("the assistant's empty chat of an undescribed company opens by asking", async () => {
    expect(chatProps(await render({ chatId: "new", firstRun: { dismissedAt: longAgo } })).openingLine).toBe(LINE)
    expect(chatProps(await render({ firstRun: { dismissedAt: longAgo } })).openingLine).toBe(LINE)
  })

  it("not once the company is described, the chat has turns, or the folder is external", async () => {
    const firstRun = { dismissedAt: longAgo }
    expect(chatProps(await render({ answered: true, firstRun })).openingLine).toBeUndefined()
    vi.mocked(readRecentTurns).mockResolvedValueOnce([{ v: 1, id: "t1", role: "user", text: "hi", at: "2026-11-05T10:00:00Z" }] as never)
    expect(chatProps(await render({ firstRun })).openingLine).toBeUndefined()
    expect(chatProps(await render({ kind: "external", firstRun })).openingLine).toBeUndefined()
  })

  it("a company the welcome flow created (guide dismissed) gets the line, not the old hero", async () => {
    const tree = await render({ chatId: "new", answered: false, firstRun: { dismissedAt: longAgo } })
    expect(ofType(tree, FirstRunHero)).toHaveLength(0)
    expect(chatProps(tree).openingLine).toBe(LINE)
  })

  it("an existing, never-dismissed company keeps the old hero, and the line stays hidden while it shows", async () => {
    const tree = await render({ chatId: "new", answered: false })
    expect(ofType(tree, FirstRunHero)).toHaveLength(1)
    expect(chatProps(tree).openingLine).toBeUndefined()
  })
})

// AC14: the tools line under the message bar.
describe("the tools line", () => {
  const figma = { id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", readTools: [], inChat: "custom" }
  const line = (tree: unknown) => chatProps(tree).toolsLine as React.ReactElement<React.ComponentProps<typeof ToolsLine>>

  it("reads the grants and the cached tool list, and links to the switch", async () => {
    vi.mocked(listConnectedToolsCached).mockResolvedValueOnce([figma] as never)
    vi.mocked(readAssistantSettings).mockResolvedValueOnce({ tools: ["mcp:figma"], routines: [] } as never)
    const props = line(await render()).props
    expect(listConnectedToolsCached).toHaveBeenCalledWith("/fake/acme")
    expect(props).toMatchObject({ granted: ["mcp:figma"], toolsHref: "/c/acme/agents#tools", tools: [figma] })
  })

  it("says the honest note where the AI doesn't enforce a tool scope", async () => {
    vi.mocked(resolveAiExecutorForAgent).mockResolvedValueOnce({ id: "kiro", label: "Kiro", enforcesToolScope: false, supportsMcpToolAllowlist: false } as never)
    expect(line(await render()).props.canUseInChat).toBe(false)
    vi.mocked(resolveAiExecutorForAgent).mockResolvedValueOnce({ id: "claude-code", label: "Claude Code", enforcesToolScope: true, supportsMcpToolAllowlist: true } as never)
    expect(line(await render()).props.canUseInChat).toBe(true)
    expect(TERMINAL_ONLY_NOTE).toContain("Terminal only")
  })

  it("an external company gets no link to switch tools on", async () => {
    expect(line(await render({ kind: "external" })).props.toolsHref).toBeNull()
  })
})

// AC15/AC16/AC17: starters, cards from the store, the tray and its notices.
describe("what waits, in the chat", () => {
  const OTHER = "bbbbbbbb-1111-4222-8333-444444444444"
  const act = (id: string, chatId: string) => ({ id, chatId, toolId: "mcp:figma", name: "post", arguments: {}, summary: `do ${id}`, createdAt: "", status: "pending" })

  it("leads the starters with the waiting question when something waits", async () => {
    const tips = chatProps(await render({ pending: ["digest"], firstRun: { firstSavedAt: longAgo } })).tips as string[]
    expect(tips[0]).toBe("What's waiting for my OK?")
    expect(tips.length).toBeLessThanOrEqual(3)
    expect((chatProps(await render({ firstRun: { firstSavedAt: longAgo } })).tips as string[])).not.toContain("What's waiting for my OK?")
  })

  it("hands the chat every stored action as a card, by id, built from the store", async () => {
    vi.mocked(listToolActions).mockResolvedValueOnce([act("a1", CHAT)] as never)
    const actions = chatProps(await render()).actions as Record<string, { summary: string; assistantName: string; status: string }>
    expect(actions.a1).toMatchObject({ summary: "do a1", assistantName: "Assistant", status: "pending" })
  })

  it("the tray holds reviews and links to another chat's action, and is open with ?waiting", async () => {
    vi.mocked(listToolActions).mockResolvedValue([act("a2", OTHER)] as never)
    const closed = ofType(await render({ pending: ["digest"] }), WaitingTray)[0].props as { open: boolean; tray: { count: number; reviews: unknown[]; elsewhere: unknown[] } }
    expect(closed.open).toBe(false)
    expect(closed.tray).toMatchObject({ count: 2, reviews: [{ agentId: "acme", commandId: "digest" }], elsewhere: [{ chatId: OTHER, summary: "do a2" }] })
    const open = ofType(await render({ pending: ["digest"], waiting: "1" }), WaitingTray)[0].props as { open: boolean }
    expect(open.open).toBe(true)
    vi.mocked(listToolActions).mockResolvedValue([])
  })

  it("?waiting with nothing waiting says so once", async () => {
    expect(text(await render({ waiting: "1", firstRun: { firstSavedAt: longAgo } }))).toContain("Nothing is waiting for your OK.")
    expect(text(await render({ firstRun: { firstSavedAt: longAgo } }))).not.toContain("Nothing is waiting for your OK.")
  })

  it("right after a first save with nothing waiting: Saved", async () => {
    const recent = new Date().toISOString()
    expect(text(await render({ firstRun: { firstSavedAt: recent } }))).toContain("Saved. Alacrán keeps it in your company")
    expect(text(await render({ firstRun: { firstSavedAt: recent }, pending: ["digest"] }))).not.toContain("Saved. Alacrán keeps it")
    expect(text(await render({ firstRun: { firstSavedAt: longAgo } }))).not.toContain("Saved. Alacrán keeps it")
  })
})

// AC20/AC21: Skills opens beside the chat without remounting it, and is read only while open.
describe("the skills list beside the chat", () => {
  const shape = (tree: unknown) => {
    const root = tree as React.ReactElement<{ className: string; children: unknown[] }>
    const [first, second] = root.props.children as React.ReactElement[]
    const chats = ofType(first, CompanyChat)
    return { root, first, second, chatKey: chats.length === 1 ? chats[0].key : null }
  }

  it("keeps the chat first, at the same position and key, open or closed", async () => {
    const closed = shape(await render())
    const open = shape(await render({ skills: "1" }))
    for (const s of [closed, open]) {
      expect(s.root.type).toBe("div")
      expect(s.root.props.className).toBe("chat-split")
      expect(s.first.type).toBe("main")
      expect(s.chatKey).toBe(`acme/${CHAT}`)
    }
    expect(closed.second).toBeNull()
    expect(open.second.type).toBe(SkillsPanel)
    expect(open.second.props).toMatchObject({ companyId: "acme", closeHref: `/c/acme/chat/${CHAT}`, canWrite: true })
  })

  it("?files=1 opens the company's folder in the same place, and Skills wins when both are asked for", async () => {
    const files = shape(await render({ files: "1" }))
    expect(files.chatKey).toBe(`acme/${CHAT}`)
    expect(files.second.type).toBe(FilesPanel)
    expect(files.second.props).toMatchObject({ companyRoot: "/fake/acme", companyName: "Acme", closeHref: `/c/acme/chat/${CHAT}` })
    expect(chatProps(await render())).toMatchObject({ filesHref: `/c/acme/chat/${CHAT}?files=1`, filesOpen: false })
    expect(chatProps(await render({ files: "1" }))).toMatchObject({ filesHref: `/c/acme/chat/${CHAT}`, filesOpen: true })
    expect(shape(await render({ files: "1", skills: "1" })).second.type).toBe(SkillsPanel)
  })

  it("hands the chat the line with what is left on every AI agent, which reads nothing until it is on screen", async () => {
    const line = chatProps(await render()).limitsLine as React.ReactElement
    expect(line.type).toBe(UsageStrip)
  })

  it("reads the list only when it is open", async () => {
    await render()
    await render({ skills: "yes" })
    expect(readSkillsPanel).not.toHaveBeenCalled()
    await render({ skills: "1" })
    expect(readSkillsPanel).toHaveBeenCalledTimes(1)
  })

  it("the Skills button in the message box opens it from this chat (and closes it once open); an external folder's list is read-only", async () => {
    expect(chatProps(await render())).toMatchObject({ skillsHref: `/c/acme/chat/${CHAT}?skills=1`, skillsOpen: false })
    expect(chatProps(await render({ skills: "1" }))).toMatchObject({ skillsHref: `/c/acme/chat/${CHAT}`, skillsOpen: true })
    const ext = shape(await render({ kind: "external", skills: "1" }))
    expect(ext.second.props).toMatchObject({ canWrite: false })
  })
})

// AC31: a company that started empty is offered its memory instead of the first-run hero, in both modes.
describe("a company that started empty", () => {
  it("shows Add company memory in place of the hero, and only for a company the app manages", async () => {
    vi.mocked(isEmptyCompany).mockResolvedValue(true)
    const tree = await render({ chatId: "new" })
    expect(ofType(tree, AddMemoryCard)).toHaveLength(1)
    expect(ofType(tree, AddMemoryCard)[0].props).toMatchObject({ companyId: "acme", companyName: "Acme" })
    expect(ofType(tree, FirstRunHero)).toHaveLength(0)
    expect(isEmptyCompany).toHaveBeenCalledWith("/fake/acme")
    expect(ofType(await render({ chatId: "new", kind: "external" }), AddMemoryCard)).toHaveLength(0)
    vi.mocked(isEmptyCompany).mockResolvedValue(false)
    const later = await render({ chatId: "new" })
    expect(ofType(later, AddMemoryCard)).toHaveLength(0)
    expect(ofType(later, FirstRunHero)).toHaveLength(1)
  })
})
