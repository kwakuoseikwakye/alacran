import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DropdownMenu } from "radix-ui"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }))
vi.mock("@/lib/set-ai-executor", () => ({ setAiExecutor: vi.fn(), setChatModel: vi.fn() }))
vi.mock("@/lib/ai-readiness", () => ({ getAiReadiness: vi.fn(async () => ({})) }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))

import { AiMenu, AiMenuContent, AiMenuContext, SwitchAiView, stayInChat, type AiMenuContentProps } from "./ai-menu"
import { ChatView, type ChatViewProps } from "./company-chat"
import { buildThread, type AssistantTurn, type ChatTurn } from "@/lib/chat/thread"

const NOW = new Date("2026-12-10T10:00:00Z")
const LATER = new Date("2026-12-10T12:00:00Z").toISOString()

function menu(over: Partial<AiMenuContentProps> = {}) {
  const p: AiMenuContentProps = {
    currentId: "claude-code",
    model: null,
    limits: [],
    readiness: { "claude-code": "ready", kiro: "not-installed", codex: "needs-sign-in" },
    busy: false,
    pending: false,
    message: null,
    now: NOW,
    onPickAgent: () => {},
    onPickModel: () => {},
    ...over,
  }
  return renderToStaticMarkup(
    <DropdownMenu.Root open modal={false}>
      <AiMenuContent {...p} />
    </DropdownMenu.Root>
  )
}
const items = (html: string) => [...html.matchAll(/<div[^>]*role="menuitemradio"[^>]*>(.*?)<\/div>/g)].map((m) => m[0])

// AC2: exactly chatPickerExecutors(current), each with its readiness, the current one checked in words.
describe("the agent rows", () => {
  it("lists Claude Code, Kiro and Codex CLI with their readiness words; the current one says Current", () => {
    const html = menu()
    const rows = items(html).slice(0, 3)
    expect(rows.map((r) => r.match(/ai-menu-name">([^<]+)/)![1])).toEqual(["Claude Code", "Kiro", "Codex CLI"])
    expect(rows[0]).toContain("Ready")
    expect(rows[1]).toContain("Not installed")
    expect(rows[2]).toContain("Needs sign-in")
    expect(rows[0]).toContain('aria-checked="true"')
    expect(rows[0]).toContain("Current")
    expect(rows[1]).toContain('aria-checked="false"')
    expect(rows[1]).not.toContain("Current")
    expect(html).not.toContain("Kimi Code")
    expect(html).not.toContain("Google Antigravity")
  })

  it("Kimi Code is listed only while it is the company's AI", () => {
    const html = menu({ currentId: "kimi" })
    expect(html).toContain("Kimi Code")
    expect(html).not.toContain("Google Antigravity")
  })
})

// AC4, AC3: the not-ready line, and a refusal's own sentence, inside the menu.
describe("setup and refusals", () => {
  it("a current AI that isn't installed or signed in says so, with the Connected tools link", () => {
    for (const [state, words] of [["not-installed", "Not installed yet."], ["needs-sign-in", "Not signed in yet."]] as const) {
      const html = menu({ currentId: "kiro", readiness: { kiro: state } })
      expect(html).toContain(words)
      expect(html).toMatch(/<a[^>]*href="\/system\/connectors"[^>]*>Finish setup in Connected tools<\/a>/)
    }
    expect(menu()).not.toContain("Finish setup")
  })

  it("shows the refusal's sentence", () => {
    expect(menu({ message: "Kimi Code can't answer in chat in Alacrán yet, so pick another AI." })).toContain("Kimi Code can&#x27;t answer in chat")
  })
})

// AC7, AC8: the model row exists only where a model list was measured.
describe("the model row", () => {
  it("Claude Code: Default, Fable, Opus, Sonnet, with the chosen one checked", () => {
    const rows = items(menu({ model: "opus" })).slice(3)
    expect(rows.map((r) => r.match(/ai-menu-name">([^<]+)/)![1])).toEqual(["Default", "Fable", "Opus", "Sonnet"])
    expect(rows[2]).toContain('aria-checked="true"')
    expect(rows[0]).toContain('aria-checked="false"')
    expect(items(menu())[3]).toContain('aria-checked="true"')
  })

  it("Kiro has no model row, even with a model stored", () => {
    const html = menu({ currentId: "kiro", model: "opus" })
    expect(html).not.toContain(">Model<")
    expect(items(html)).toHaveLength(3)
  })
})

// AC10, AC12: usage words, never an invented figure.
describe("the usage section", () => {
  it("a utilization gives a meter and N% used; a status alone gives its words; each says when it resets and as of when", () => {
    const html = menu({
      limits: [
        { type: "five_hour", at: NOW.toISOString(), status: "allowed_warning", utilization: 0.86, resetsAt: LATER },
        { type: "seven_day", at: NOW.toISOString(), status: "allowed" },
        { type: "seven_day_opus", at: NOW.toISOString(), status: "rejected", resetsAt: LATER },
      ],
    })
    expect(html).toContain("5-hour limit")
    expect(html).toMatch(/<meter[^>]*value="0.86"/)
    expect(html).toContain(">86% used<")
    expect(html).toContain("Weekly limit")
    expect(html).toContain("Within your limit")
    expect(html).toContain("Weekly Opus")
    expect(html).toContain("Limit reached")
    expect(html.match(/<meter/g)).toHaveLength(1)
    expect(html.match(/Resets /g)).toHaveLength(2)
    expect(html.match(/as of /g)).toHaveLength(3)
  })

  it("a window whose reset has passed shows no figure", () => {
    const html = menu({ limits: [{ type: "five_hour", at: NOW.toISOString(), status: "rejected", utilization: 1, resetsAt: NOW.toISOString() }] })
    expect(html).toContain("Reset since this reading.")
    expect(html).not.toContain("<meter")
    expect(html).not.toContain("Limit reached")
  })

  it("no reading yet, and an AI that reports nothing, each say so", () => {
    expect(menu()).toContain("Usage shows here after Claude Code answers in a chat.")
    expect(menu({ currentId: "kiro" })).toContain("Kiro doesn&#x27;t report its usage to Alacrán.")
  })
})

// AC15: a running answer locks switching, in words.
describe("while an answer is running", () => {
  it("says so, and every agent and model row is disabled", () => {
    const html = menu({ busy: true })
    expect(html).toContain("Switches after this answer finishes.")
    for (const row of items(html)) expect(row).toContain("data-disabled")
    expect(items(menu())[1]).not.toContain("data-disabled")
  })
})

// AC1, AC18: the chip opens the menu in place and is the same in both modes.
describe("the chip", () => {
  it("keeps its href, becomes a menu trigger, and a click never navigates", () => {
    const html = renderToStaticMarkup(
      <AiMenu companyId="acme" currentId="claude-code" model={null} limits={[]} ready="ready">
        {/* createElement: a literal-href JSX <a> trips next's link lint, and the page's chip is a plain <a> on purpose. */}
        {React.createElement("a", { className: "ai-chip-btn", href: "/c/acme/agents#ai" }, "Claude Code")}
      </AiMenu>
    )
    expect(html).toMatch(/<a[^>]*aria-haspopup="menu"[^>]*>/)
    expect(html).toContain('href="/c/acme/agents#ai"')
    const preventDefault = vi.fn()
    stayInChat({ preventDefault } as unknown as React.SyntheticEvent)
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it("is not wrapped in Advanced mode", () => {
    const src = readFileSync(path.join(__dirname, "ai-menu.tsx"), "utf-8")
    expect(src).not.toContain("advanced-only")
    expect(src).not.toContain("AdvancedOnly")
  })
})

// AC16, AC6: the failure row opens the menu, and each answer names the AI that wrote it.
describe("in the chat", () => {
  const user: ChatTurn = { v: 1, id: "u1", role: "user", text: "hi", at: "2026-11-05T10:00:00Z" }
  const answer = (over: Partial<AssistantTurn>): AssistantTurn => ({
    v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Hello.", sources: [], cards: [], executorId: "claude-code", at: "2026-11-05T10:00:05Z", ...over,
  })
  const view = (turn: AssistantTurn): ChatViewProps => ({
    companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: "/c/acme/agents#ai", greeting: "Hi.", canSave: true, executorId: "claude-code",
    now: new Date("2026-11-05T12:00:00Z"), thread: buildThread([user, turn]), live: null, liveAnswers: [], dropped: {}, proposals: {}, queued: {}, tips: [],
    draft: "", notice: null, announcement: "",
    on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() },
  })
  const inPage = (v: ChatViewProps) =>
    renderToStaticMarkup(<AiMenuContext.Provider value={{ busy: false, setBusy: () => {}, open: false, setOpen: () => {} }}>{ChatView(v)}</AiMenuContext.Provider>)

  it("Switch AI on an out-of-usage or unsupported failure is a button that opens the chip's menu", () => {
    for (const kind of ["unsupported", "out-of-usage"] as const) {
      const html = inPage(view(answer({ status: "failed", text: "", failure: { kind, message: "That AI can't answer here.", resetAt: LATER, resetLabel: "noon" } })))
      expect(html, kind).toContain('<button type="button">Switch AI</button>')
      expect(html, kind).not.toContain('href="/c/acme/agents#ai"')
    }
    const open = vi.fn()
    const button = SwitchAiView({ href: "/c/acme/agents#ai", open }) as React.ReactElement<{ onClick: () => void }>
    expect(button.type).toBe("button")
    button.props.onClick()
    expect(open).toHaveBeenCalledOnce()
  })

  it("names the AI under each answer, with the model when one was chosen", () => {
    expect(inPage(view(answer({ model: "opus" })))).toContain('<p class="chat-by">Claude Code · Opus</p>')
    expect(inPage(view(answer({})))).toContain('<p class="chat-by">Claude Code</p>')
    expect(inPage(view(answer({ executorId: "kiro", model: "opus" })))).toContain('<p class="chat-by">Kiro</p>')
    for (const over of [{ local: true }, { executorId: "send-later" }, { executorId: "unknown" }, { text: "" }]) {
      expect(inPage(view(answer(over))), JSON.stringify(over)).not.toContain("chat-by")
    }
  })
})
