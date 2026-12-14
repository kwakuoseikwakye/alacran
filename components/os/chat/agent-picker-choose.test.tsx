import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run AgentPicker as a function with scripted hooks (dictation-session.test.tsx's pattern).
// useState slots, in call order: 0 ownOpen, 1 scope, 2 viewing, 3 pending, 4 message, 5 readiness, 6 now.
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, i: 0, context: null as unknown }))
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return {
    ...real,
    useContext: () => h.context,
    useEffect: () => {},
    useState: (init: unknown) => {
      const idx = h.i++
      h.setters[idx] ??= vi.fn()
      return [idx in h.states ? h.states[idx] : init, h.setters[idx]]
    },
  }
})
const act = vi.hoisted(() => ({ saveChatSelection: vi.fn() }))
vi.mock("@/lib/chat-engine/selection-actions", () => act)
vi.mock("@/lib/ai-readiness", () => ({ getAiReadiness: vi.fn(async () => ({})) }))
vi.mock("@/components/connect-panel", () => ({ TOOL_BRAND: { "claude-code": "claude" } }))
vi.mock("next/link", () => ({ default: "a" }))

import { AgentPicker, AgentPickerContent, type AgentPickerProps, type PickerAgent } from "./agent-picker"

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
const find = (node: unknown, match: (el: El) => boolean, out: El[] = []): El[] => {
  if (Array.isArray(node)) node.forEach((n) => find(n, match, out))
  else if (node && typeof node === "object" && "props" in node) {
    if (match(node as El)) out.push(node as El)
    find((node as El).props.children, match, out)
  }
  return out
}

const CLAUDE: PickerAgent = {
  agentId: "claude-code", label: "Claude Code", version: "2.1.341", levels: ["ask"],
  models: [{ id: "opus", label: "Opus 5.5", efforts: ["low", "high"], suggested: true, supportsAuto: true }, { id: "sonnet", label: "Sonnet 5.5", efforts: ["low", "high"], suggested: true, supportsAuto: true }],
}
const OPUS = { agentId: "claude-code", model: "opus", effort: "high", level: "ask" as const }
const SONNET = { agentId: "claude-code", model: "sonnet", effort: "high", level: "ask" as const }
const CHAT = "cccccccc-2222-4333-8444-555555555555"

let onChange: ReturnType<typeof vi.fn>
const render = (over: Partial<AgentPickerProps> = {}) => {
  h.i = 0
  return AgentPicker({
    chat: { companyId: "acme", chatId: CHAT }, selection: OPUS, companyDefault: OPUS, followsDefault: true, agents: [CLAUDE], busy: false, onChange, fallbackLabel: "Claude Code",
    ...over,
  }) as unknown
}
const content = (tree: unknown) => find(tree, (el) => el.type === AgentPickerContent)[0].props as unknown as React.ComponentProps<typeof AgentPickerContent>
const root = (tree: unknown) => (tree as El).props as { open: boolean; onOpenChange: (open: boolean) => void }

beforeEach(() => {
  h.states = []
  h.setters = []
  h.context = null
  onChange = vi.fn()
  act.saveChatSelection.mockReset()
})

describe("choosing in the picker", () => {
  it("choosing a row calls saveChatSelection with the chosen scope and onChange", async () => {
    act.saveChatSelection.mockResolvedValue({ ok: true })
    content(render()).onPick({ selection: SONNET, how: "chat+company" })
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(SONNET, "chat+company"))
    expect(act.saveChatSelection).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT }, SONNET, "chat+company")
  })

  it("the default row follows the company: saved as default, and onChange gets the company's choice", async () => {
    act.saveChatSelection.mockResolvedValue({ ok: true })
    content(render({ selection: SONNET, followsDefault: false })).onPick({ selection: null, how: "default" })
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(OPUS, "default"))
    expect(act.saveChatSelection).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT }, null, "default")
  })

  it("a pick shows at once; a refusal shows its sentence and undoes it", async () => {
    let resolve: (v: { ok: false; message: string }) => void = () => {}
    act.saveChatSelection.mockReturnValue(new Promise((r) => (resolve = r)))
    const undo = vi.fn()
    onChange.mockReturnValue(undo)
    content(render()).onPick({ selection: SONNET, how: "chat" })
    // Before the save answers, the choice is already shown.
    expect(onChange).toHaveBeenCalledWith(SONNET, "chat")
    expect(undo).not.toHaveBeenCalled()
    resolve({ ok: false, message: "That AI or model isn't available, so nothing changed." })
    await vi.waitFor(() => expect(h.setters[4]).toHaveBeenCalledWith("That AI or model isn't available, so nothing changed."))
    expect(undo).toHaveBeenCalledOnce()
  })

  it("in a new chat, the choice is saved under the id the chat will use for its first send", async () => {
    act.saveChatSelection.mockResolvedValue({ ok: true })
    const newChatId = vi.fn(() => CHAT)
    h.context = { busy: false, setBusy: () => {}, open: false, setOpen: () => {}, newChatId }
    content(render({ chat: { companyId: "acme", chatId: "new" } })).onPick({ selection: SONNET, how: "chat" })
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(newChatId).toHaveBeenCalledOnce()
    expect(act.saveChatSelection).toHaveBeenCalledWith({ companyId: "acme", chatId: CHAT }, SONNET, "chat")
  })
})

describe("opening and closing", () => {
  it("Escape (Radix's onOpenChange(false)) closes the menu", () => {
    h.states[0] = true
    const tree = render()
    expect(root(tree).open).toBe(true)
    root(tree).onOpenChange(false)
    expect(h.setters[0]).toHaveBeenCalledWith(false)
  })

  it("while busy it never opens, even when Switch AI asks it to", () => {
    const setOpen = vi.fn()
    h.context = { busy: true, setBusy: () => {}, open: true, setOpen, newChatId: () => CHAT }
    const tree = render({ busy: true })
    expect(root(tree).open).toBe(false)
    root(tree).onOpenChange(true)
    expect(setOpen).toHaveBeenCalledWith(false)
  })
})
