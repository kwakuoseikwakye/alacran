import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DropdownMenu } from "radix-ui"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }))
vi.mock("@/lib/chat-engine/selection-actions", () => ({ saveChatSelection: vi.fn() }))
vi.mock("@/lib/ai-readiness", () => ({ getAiReadiness: vi.fn(async () => ({})) }))
// A tooltip draws only its child until hovered; here it also carries its text as an attribute, so the line can be read.
vi.mock("@/components/os/tip", () => ({ Tip: ({ text, children }: { text: string; children: React.ReactNode }) => React.createElement("span", { "data-tip": text }, children) }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null, TOOL_BRAND: { "claude-code": "claude" } }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))

import { AgentPicker, AgentPickerContent, AiMenuContext, BUSY_TIP, modelLabel, PICKER_TIP, SCOPE_HINT, SwitchAiView, type AgentPickerContentProps, type AgentPickerProps, type PickerAgent } from "./agent-picker"
import { groupEfforts } from "@/lib/chat-engine/efforts"
import { ChatView, type ChatViewProps } from "./company-chat"
import { buildThread, type AssistantTurn, type ChatTurn } from "@/lib/chat/thread"

const NOW = new Date("2026-12-10T10:00:00Z")
const LATER = new Date("2026-12-10T12:00:00Z").toISOString()
const CLAUDE: PickerAgent = {
  agentId: "claude-code",
  label: "Claude Code",
  version: "2.1.341",
  levels: ["ask"],
  models: [
    { id: "opus", label: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], suggested: true, supportsAuto: true },
    { id: "sonnet", label: "Sonnet 5.5", efforts: ["low", "high"], suggested: true, supportsAuto: true },
    { id: "haiku", label: "Haiku 5", efforts: [], suggested: true, supportsAuto: false },
    { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5", efforts: [], suggested: false, supportsAuto: false },
  ],
}
const OPUS_HIGH = { agentId: "claude-code", model: "opus", effort: "high", level: "ask" as const }
const SONNET_LOW = { agentId: "claude-code", model: "sonnet", effort: "low", level: "ask" as const }

function trigger(over: Partial<AgentPickerProps> = {}) {
  const p: AgentPickerProps = {
    chat: { companyId: "acme", chatId: "cccccccc-2222-4333-8444-555555555555" },
    selection: OPUS_HIGH,
    companyDefault: OPUS_HIGH,
    followsDefault: true,
    agents: [CLAUDE],
    busy: false,
    onChange: () => {},
    fallbackLabel: "Claude Code",
    ...over,
  }
  return renderToStaticMarkup(<AgentPicker {...p} />)
}

function menu(over: Partial<AgentPickerContentProps> = {}) {
  const p: AgentPickerContentProps = {
    agents: [CLAUDE],
    viewing: "claude-code",
    selection: SONNET_LOW,
    companyDefault: OPUS_HIGH,
    followsDefault: false,
    scope: "chat",
    pending: false,
    message: null,
    limits: [],
    now: NOW,
    onView: () => {},
    onScope: () => {},
    onPick: () => {},
    ...over,
  }
  return renderToStaticMarkup(
    <DropdownMenu.Root open modal={false}>
      <AgentPickerContent {...p} />
    </DropdownMenu.Root>
  )
}
const rows = (html: string, role: string) => [...html.matchAll(new RegExp(`<div[^>]*role="${role}"[^>]*>(.*?)</div>`, "g"))].map((m) => m[0])
const names = (html: string) => [...html.matchAll(/ai-menu-name">([^<]+)/g)].map((m) => m[1].replace(/&#x27;/g, "'"))
const text = (html: string) => html.replace(/<span aria-hidden="true"[^>]*><svg.*?<\/svg><\/span>/g, "").replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'")

describe("the trigger", () => {
  it('reads "Opus 5.5 · High", with the agent\'s mark and a menu popup', () => {
    const html = trigger()
    // The effort is quieter than the model, as in the owner's reference recording (2026-12-16).
    expect(html).toContain('<span class="agent-picker-label">Opus 5.5<span class="agent-picker-label-effort"> · High</span></span>')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toMatch(/<svg[^>]*aria-label="Claude"[^>]*class="[^"]*agent-picker-mark/)
    // The narrow header shows the mark only, so the trigger's own name carries the whole summary.
    expect(html).toContain('aria-label="Claude Code, Opus 5.5 · High"')
  })

  it("carries the readiness dot and % left over from the old chip", () => {
    const html = trigger({ ready: "ready", left: 76 })
    expect(html).toContain('class="ai-chip-dot" data-state="ready"')
    expect(html).toContain('<span class="ai-chip-left">76% left</span>')
    expect(html).toContain('aria-label="Claude Code, Opus 5.5 · High, 76% left"')
  })

  it("never shows Claude Code's % left on a Codex chat", () => {
    const CODEX: PickerAgent = { agentId: "codex", label: "Codex CLI", version: null, levels: ["ask"], models: [{ id: "gpt-6-luna[low]", label: "6 Luna (low)", efforts: [], suggested: true, supportsAuto: true }] }
    const html = trigger({ agents: [CLAUDE, CODEX], selection: { agentId: "codex", model: "gpt-6-luna[low]", level: "ask" }, left: 76 })
    expect(html).toContain("6 Luna (low)")
    expect(html).not.toContain("% left")
  })

  it("before the agents load, reads the fallback label", () => {
    expect(trigger({ selection: null, agents: [] })).toMatch(/agent-picker-label">Claude Code</)
  })

  it("while busy, the trigger is disabled with the busy tooltip; otherwise its tooltip says what it chooses", () => {
    const html = trigger({ busy: true })
    expect(BUSY_TIP).toBe("Wait for the answer to finish")
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain(`data-tip="${BUSY_TIP}"`)
    // One tooltip, not the browser's slow one on top of it.
    expect(html).not.toMatch(/agent-picker-trigger[^>]*title=/)
    expect(trigger()).not.toContain("aria-disabled")
    expect(trigger()).toContain(`data-tip="${PICKER_TIP}"`)
  })
})

describe("the menu", () => {
  it("opens on a summary: the AI and the model, each a row that leads on, then Thinking", () => {
    const html = menu()
    const items = rows(html, "menuitem").map(text)
    expect(items[0]).toMatch(/^AIClaude Code/)
    expect(items[1]).toBe("ModelSonnet 5.5")
    expect(text(html)).toContain("Thinking")
    expect(html).not.toContain("Only this chat")
    expect(html).not.toContain("AI agents and sign-in")
  })

  it("the AI row carries 5h and Week bars of what is left, and none once a window has reset", () => {
    const limits = [
      { type: "five_hour" as const, at: NOW.toISOString(), utilization: 0.25, resetsAt: LATER },
      { type: "seven_day" as const, at: NOW.toISOString(), utilization: 0.5 },
    ]
    const html = menu({ limits })
    expect(html).toMatch(/agent-picker-bar">5h<meter[^>]*value="0.75"[^>]*aria-label="5-hour limit: 75% left"/)
    expect(html).toMatch(/agent-picker-bar">Week<meter[^>]*value="0.5"/)
    expect(menu({ limits, now: new Date("2026-12-11T00:00:00Z") })).not.toContain(">5h<")
  })

  it("Codex and Antigravity get the same Model row and Thinking control as Claude Code, not one row per level", () => {
    // As codex-acp reports them (2026-12-21): every level is a model of its own until the catalog folds them.
    const reported = ["low", "medium", "high", "xhigh", "max"].map((e) => ({ id: `gpt-6-luna[${e}]`, label: `6 Luna (${e})`, efforts: [], suggested: true, supportsAuto: true }))
    const CODEX: PickerAgent = { agentId: "codex", label: "Codex CLI", version: null, levels: ["auto-edits"], models: groupEfforts(reported) }
    const html = menu({ agents: [CODEX], viewing: "codex", selection: { agentId: "codex", model: "gpt-6-luna", effort: "high", level: "auto-edits" } })
    expect(rows(html, "menuitem").map(text)[1]).toBe("Model6 Luna")
    expect(rows(html, "menuitemradio").map(text)).toEqual(["Low", "Medium", "High", "X-High", "Max"])
    expect(text(html)).toContain("Thinks it through. A good default.")
    expect(modelLabel([CODEX], "codex", "gpt-6-luna[low]")).toBe("6 Luna")
  })

  it("says what the chosen effort does, under the Thinking control", () => {
    expect(text(menu({ selection: { ...OPUS_HIGH, effort: "xhigh" } }))).toContain("Very careful, for tricky multi-step work. Slower still.")
    expect(text(menu())).toContain("Quick answers for simple questions.")
  })

  it("lists suggested models only, with a check on the current one", () => {
    const html = menu({ page: "model" })
    const models = rows(html, "menuitemradio").filter((r) => r.includes("ai-menu-name") && !/Only this chat|This chat \+/.test(r))
    expect(models.map((r) => text(r))).toEqual(["Opus 5.5", "Sonnet 5.5", "Haiku 5"])
    expect(html).toContain("Suggested")
    expect(html).not.toContain("Haiku 4.5")
    expect(models[1]).toContain('aria-checked="true"')
    expect(models[1]).toContain("agent-picker-check")
    expect(models[0]).toContain('aria-checked="false"')
    expect(models[0]).not.toContain("agent-picker-check")
  })

  it("the default row names agent, model and effort", () => {
    const [row] = rows(menu({ page: "model" }), "menuitemcheckbox")
    expect(text(row)).toContain("Use the company's default")
    expect(text(row)).toContain("Claude Code · Opus 5.5 · High")
  })

  it('"(company\'s model)" marks the default row', () => {
    const [row] = rows(menu({ page: "model" }), "menuitemcheckbox")
    expect(text(row)).toContain("(company's model)")
    expect(text(menu({ page: "model" })).match(/\(company's model\)/g)).toHaveLength(1)
    // Checked while the chat follows the default.
    expect(row).toContain('aria-checked="false"')
    expect(rows(menu({ page: "model", followsDefault: true }), "menuitemcheckbox")[0]).toContain('aria-checked="true"')
  })

  it("effort row shows the selected model's efforts only", () => {
    const efforts = (html: string) => [...html.matchAll(/class="agent-picker-effort"[^>]*>([^<]+)</g)].map((m) => m[1])
    expect(efforts(menu())).toEqual(["Low", "High"])
    expect(efforts(menu({ selection: OPUS_HIGH }))).toEqual(["Low", "Medium", "High", "X-High", "Max"])
    expect(efforts(menu({ selection: { agentId: "claude-code", model: "haiku", level: "ask" } }))).toEqual([])
  })

  it("scope toggle shows the matching hint", () => {
    const model = (over: Partial<AgentPickerContentProps> = {}) => menu({ page: "model", ...over })
    expect(names(model())).toEqual(expect.arrayContaining(["Only this chat", "This chat + company default"]))
    expect(text(model())).toContain(SCOPE_HINT.chat)
    expect(SCOPE_HINT.chat).toBe("This chat only. It keeps this model when the company's default changes.")
    expect(text(model({ scope: "chat+company" }))).toContain("This chat and the company's default. New chats start with it.")
    expect(text(model({ scope: "chat+company" }))).not.toContain(SCOPE_HINT.chat)
  })

  it("version badge shows catalog.version", () => {
    expect(menu({ page: "model" })).toMatch(/<span class="agent-picker-version">2\.1\.341<\/span>/)
    expect(menu({ page: "model", agents: [{ ...CLAUDE, version: null }] })).not.toContain("agent-picker-version")
  })

  it('the footer links "AI agents and sign-in" to Connected tools', () => {
    expect(menu({ page: "ai" })).toMatch(/<a href="\/system\/connectors"[^>]*>AI agents and sign-in<\/a>/)
  })

  it("the AI page lists one named row per admitted agent, checked on the chat's, with a way back", () => {
    const html = menu({ page: "ai" })
    expect(html).toContain('aria-label="AI agents"')
    const agents = rows(html, "menuitemradio")
    expect(agents.map(text)).toEqual(["Claude Code"])
    expect(agents[0]).toContain("agent-picker-check")
    expect(rows(html, "menuitem").map(text)[0]).toBe("AI")
  })

  it("while saving, every model and effort is disabled; a refusal shows its sentence", () => {
    const html = menu({ page: "model", pending: true, message: "That AI or model isn't available, so nothing changed." })
    for (const row of rows(html, "menuitemradio").filter((r) => /Opus|Sonnet|Haiku/.test(r))) expect(row).toContain("data-disabled")
    expect(html).toMatch(/role="alert"[^>]*>That AI or model isn&#x27;t available/)
  })
})

describe("what a pick sends", () => {
  const picks = (over: Partial<AgentPickerContentProps> = {}) => {
    const onPick = vi.fn()
    // Called as a function: the presentational content's handlers, without a DOM.
    const tree = AgentPickerContent({ ...baseContent(), ...over, onPick }) as React.ReactElement
    return { onPick, tree }
  }
  const baseContent = (): AgentPickerContentProps => ({
    agents: [CLAUDE], viewing: "claude-code", selection: SONNET_LOW, companyDefault: OPUS_HIGH, followsDefault: false, scope: "chat",
    pending: false, message: null, limits: [], now: NOW, onView: () => {}, onScope: () => {}, onPick: () => {},
  })
  type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
  const find = (node: unknown, match: (el: El) => boolean, out: El[] = []): El[] => {
    if (Array.isArray(node)) node.forEach((n) => find(n, match, out))
    else if (node && typeof node === "object" && "props" in node) {
      if (match(node as El)) out.push(node as El)
      find((node as El).props.children, match, out)
    }
    return out
  }
  const event = () => ({ preventDefault: vi.fn() })

  it("a model row picks that model at an effort it has, the chosen scope and the chat's level", () => {
    const { onPick, tree } = picks({ scope: "chat+company", page: "model" })
    const opus = find(tree, (el) => el.props.value === "opus")[0]
    ;(opus.props.onSelect as (e: unknown) => void)(event())
    expect(onPick).toHaveBeenCalledWith({ selection: { agentId: "claude-code", model: "opus", effort: "low", level: "ask" }, how: "chat+company" })
    const haiku = find(tree, (el) => el.props.value === "haiku")[0]
    ;(haiku.props.onSelect as (e: unknown) => void)(event())
    expect(onPick).toHaveBeenLastCalledWith({ selection: { agentId: "claude-code", model: "haiku", level: "ask" }, how: "chat+company" })
  })

  it("an effort keeps the model; the default row asks to follow the company", () => {
    const { onPick, tree } = picks()
    const effortGroup = find(tree, (el) => el.props.className === "agent-picker-efforts")[0]
    ;(effortGroup.props.onValueChange as (v: string) => void)("high")
    expect(onPick).toHaveBeenCalledWith({ selection: { ...SONNET_LOW, effort: "high" }, how: "chat" })
    const onModelPage = picks({ page: "model" })
    const defaultRow = find(onModelPage.tree, (el) => el.props.checked !== undefined && typeof el.props.onSelect === "function")[0]
    ;(defaultRow.props.onSelect as (e: unknown) => void)(event())
    expect(onModelPage.onPick).toHaveBeenLastCalledWith({ selection: null, how: "default" })
  })
})

describe("the usage section and setup line, carried over from the AI menu", () => {
  it("a utilization gives a meter and N% used; a status alone gives its words; each says when it resets and as of when", () => {
    const html = menu({
      page: "ai",
      limits: [
        { type: "five_hour", at: NOW.toISOString(), status: "allowed_warning", utilization: 0.86, resetsAt: LATER },
        { type: "seven_day", at: NOW.toISOString(), status: "allowed" },
      ],
    })
    expect(html).toContain("5-hour limit")
    expect(html).toMatch(/<meter[^>]*value="0.86"/)
    expect(html).toContain(">86% used<")
    expect(html).toContain("Within your limit")
    expect(html.match(/Resets /g)).toHaveLength(1)
    expect(html.match(/as of /g)).toHaveLength(2)
  })

  it("no reading yet says so", () => {
    expect(menu({ page: "ai" })).toContain("Usage shows here after Claude Code answers in a chat.")
  })

  it("an agent that isn't installed or signed in says so, with the Connected tools link", () => {
    for (const [state, words] of [["not-installed", "Not installed yet."], ["needs-sign-in", "Not signed in yet."]] as const) {
      const html = menu({ ready: state })
      expect(html).toContain(words)
      expect(html).toMatch(/<a[^>]*href="\/system\/connectors"[^>]*>Finish setup in Connected tools<\/a>/)
    }
    expect(menu({ ready: "ready" })).not.toContain("Finish setup")
  })

  it("with no agent installed, the menu still has the setup line and the footer", () => {
    const html = menu({ agents: [], selection: null, companyDefault: null, ready: "not-installed" })
    expect(html).toContain("No AI agent is ready to answer here yet.")
    expect(html).toContain("Finish setup in Connected tools")
    expect(html).toContain("AI agents and sign-in")
  })

  it("is not wrapped in Advanced mode", () => {
    const src = readFileSync(path.join(__dirname, "agent-picker.tsx"), "utf-8")
    expect(src).not.toContain("advanced-only")
    expect(src).not.toContain("AdvancedOnly")
  })
})

// AC16, AC6: the failure row opens the picker, and each answer names the AI that wrote it.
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
  const inPage = (v: ChatViewProps, agents?: PickerAgent[]) =>
    renderToStaticMarkup(
      <AiMenuContext.Provider
        value={{ busy: false, setBusy: () => {}, open: false, setOpen: () => {}, newChatId: () => "x", ...(agents ? { loaded: { agents, companyDefault: null, selection: null, source: null } } : {}) }}
      >
        {ChatView(v)}
      </AiMenuContext.Provider>
    )

  it("Switch AI on an out-of-usage or unsupported failure is a button that opens the picker", () => {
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

  it("the answered-by line names agent and model", () => {
    // The model's label comes from the agent's own catalog once it has loaded…
    expect(inPage(view(answer({ model: "opus" })), [CLAUDE])).toContain('<span class="chat-by">Answered by Claude Code · Opus 5.5</span>')
    // …the registry's before then, and the id for a model neither knows.
    expect(inPage(view(answer({ model: "opus" })))).toContain('<span class="chat-by">Answered by Claude Code · Opus</span>')
    expect(inPage(view(answer({ model: "claude-x-9" })))).toContain('<span class="chat-by">Answered by Claude Code · claude-x-9</span>')
    expect(inPage(view(answer({})))).toContain('<span class="chat-by">Answered by Claude Code</span>')
    for (const over of [{ local: true }, { executorId: "send-later" }, { executorId: "unknown" }, { text: "" }]) {
      expect(inPage(view(answer(over))), JSON.stringify(over)).not.toContain("chat-by")
    }
  })
})
