import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the components as functions with scripted hooks (the dictation-session harness).
const h = vi.hoisted(() => ({
  states: [] as unknown[],
  setters: [] as Array<ReturnType<typeof vi.fn>>,
  refs: [] as Array<{ current: unknown }>,
  effects: [] as Array<() => void | (() => void)>,
  stateI: 0,
  refI: 0,
  chatOver: {} as Record<string, unknown>,
}))
vi.mock("react", async (orig) => {
  const real = await orig<typeof import("react")>()
  return {
    ...real,
    useState: (init: unknown) => {
      const idx = h.stateI++
      h.setters[idx] ??= vi.fn()
      return [idx in h.states ? h.states[idx] : init, h.setters[idx]]
    },
    useRef: (init: unknown) => {
      const idx = h.refI++
      h.refs[idx] ??= { current: init }
      return h.refs[idx]
    },
    useEffect: (fn: () => void | (() => void)) => void h.effects.push(fn),
    useReducer: (_r: unknown, arg: unknown, init: (a: unknown) => object) => [{ ...init(arg), ...h.chatOver }, vi.fn()],
    useContext: () => null,
  }
})
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))
vi.mock("@/lib/chat/chat-actions", () => ({ clearChat: vi.fn(), rememberOpenChat: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/voice/reader", async (orig) => {
  const real = await orig<typeof import("@/lib/voice/reader")>()
  return { ...real, readAloud: vi.fn(async () => null) }
})

import { ChatView, type ChatViewProps } from "./company-chat"
import { DictationButton, DictationButtonView } from "./dictation-button"
import { Composer } from "@/components/os/composer"
import { ADVANCED_MODE_KEY } from "@/lib/advanced-mode"

type El = { type: unknown; props: Record<string, unknown> & { children?: unknown } }
const find = (node: unknown, match: (el: El) => boolean): El[] => {
  const out: El[] = []
  const walk = (n: unknown) => {
    if (Array.isArray(n)) n.forEach(walk)
    else if (n && typeof n === "object" && "props" in n) {
      if (match(n as El)) out.push(n as El)
      walk((n as El).props.children)
    }
  }
  walk(node)
  return out
}

function fakeBridge() {
  const text: Array<(t: { text: string; final: boolean }) => void> = []
  const end: Array<(e: { reason: string }) => void> = []
  return {
    start: vi.fn(async () => ({ ok: true as const })),
    stop: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    onTranscript: vi.fn((cb: (t: { text: string; final: boolean }) => void) => (text.push(cb), () => text.splice(text.indexOf(cb), 1))),
    onEnd: vi.fn((cb: (e: { reason: string }) => void) => (end.push(cb), () => end.splice(end.indexOf(cb), 1))),
    say: (t: string, final = false) => text.forEach((cb) => cb({ text: t, final })),
    end: (reason: string) => end.forEach((cb) => cb({ reason })),
  }
}

function setShell(alacran: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) {
  vi.stubGlobal("window", { alacran, ...extra })
  vi.stubGlobal("document", { documentElement: { getAttribute: (n: string) => (n === "data-shell" ? "mac" : null) } })
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const render = (props: Parameters<typeof DictationButton>[0], states: unknown[]) => {
  h.stateI = 0
  h.refI = 0
  h.states = states
  return DictationButton(props) as unknown as El | null
}

const view = (over: Partial<ChatViewProps> = {}): ChatViewProps => ({
  companyId: "acme", companyName: "Acme", assistantName: "Ama", aiHref: null, greeting: "Hi.", canSave: true, executorId: "claude-code",
  now: new Date("2026-12-10T12:00:00Z"), thread: [], live: null, liveAnswers: [], dropped: {}, proposals: {}, queued: {}, tips: [],
  draft: "", notice: null, announcement: "",
  on: { draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() },
  ...over,
})
const micOf = (v: ChatViewProps) => {
  const composer = find(ChatView(v), (el) => el.type === Composer)
  expect(composer).toHaveLength(1)
  return composer[0].props.dictation as El
}

beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
  h.effects = []
  h.chatOver = {}
  vi.unstubAllGlobals()
})

describe("AC1: the chat's message box carries the mic", () => {
  it("the one Composer's dictation slot is the DictationButton itself, not wrapped", () => {
    expect(micOf(view()).type).toBe(DictationButton)
  })
})

describe("AC2: dictating after typed text, then pressing the mic again", () => {
  it("adds the words after one space, and the second press finishes without sending or discarding", async () => {
    const bridge = fakeBridge()
    const fetchStub = vi.fn()
    setShell({ shell: "mac", dictation: bridge })
    vi.stubGlobal("fetch", fetchStub)
    const onChange = vi.fn()
    render({ value: "Hi", onChange, locale: "en-US" }, [])
    h.effects[0]()

    const idle = render({ value: "Hi", onChange, locale: "en-US" }, [true, false, null])!
    expect(idle.props).toMatchObject({ listening: false })
    ;(idle.props.onClick as () => void)()
    await flush()
    expect(h.setters[1]).toHaveBeenCalledWith(true)
    bridge.say("hello")
    expect(onChange).toHaveBeenLastCalledWith("Hi hello")

    const listening = render({ value: "Hi hello", onChange, locale: "en-US" }, [true, true, null])!
    expect(listening.props).toMatchObject({ listening: true })
    ;(listening.props.onClick as () => void)()
    await flush()
    expect(bridge.stop).toHaveBeenCalledOnce()
    expect(bridge.cancel).not.toHaveBeenCalled()

    bridge.say("hello there", true)
    expect(onChange).toHaveBeenLastCalledWith("Hi hello there")
    bridge.end("completed")
    expect(h.setters[1]).toHaveBeenLastCalledWith(false)
    expect(h.setters[2]).not.toHaveBeenCalledWith(expect.any(String))
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it("the listening button says so", () => {
    const button = find(DictationButtonView({ listening: true, message: null, onClick: () => {} }), (el) => el.type === "button")[0]
    expect(button.props).toMatchObject({ "aria-pressed": true, "aria-label": "Stop dictating" })
  })
})

describe("AC3: a mouse press on the mic leaves the caret in the box, so Enter sends", () => {
  it.each([false, true])("listening=%s: mousedown is prevented", (listening) => {
    const button = find(DictationButtonView({ listening, message: null, onClick: () => {} }), (el) => el.type === "button")[0]
    const preventDefault = vi.fn()
    ;(button.props.onMouseDown as (e: { preventDefault: () => void }) => void)({ preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
  })
})

describe("AC7: the dictation language", () => {
  it("is the assistant's spoken language, and en-US when none is set", () => {
    expect(micOf(view()).props.locale).toBe("en-US")
    expect(micOf(view({ dictationLocale: "fr-FR" })).props.locale).toBe("fr-FR")
  })
})

describe("AC11: the mic shows in simple and Advanced mode alike", () => {
  it.each(["0", "1"])("advanced mode %s", (mode) => {
    const store = new Map([[ADVANCED_MODE_KEY, mode]])
    setShell({ shell: "mac", dictation: fakeBridge() }, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: () => {} } })
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    h.effects[0]()
    expect(h.setters[0]).toHaveBeenCalledWith(true)
  })
})

describe("AC13: dictation never starts by itself", () => {
  it("mounting starts nothing, a stray transcript changes nothing, and dictation only ever reaches the draft", () => {
    const bridge = fakeBridge()
    setShell({ shell: "mac", dictation: bridge })
    const onChange = vi.fn()
    render({ value: "Recovered draft", onChange, locale: "en-US" }, [])
    for (const effect of h.effects) effect()
    expect(bridge.start).not.toHaveBeenCalled()
    bridge.say("ghost")
    expect(onChange).not.toHaveBeenCalled()

    const v = view({ draft: "Recovered draft" })
    const mic = micOf(v)
    expect(mic.props.onChange).toBe(v.on.draft)
    expect(mic.props.value).toBe("Recovered draft")
  })
})
