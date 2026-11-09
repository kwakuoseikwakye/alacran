import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the components as functions with scripted hooks.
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
      // One setter per slot across renders, as React gives.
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
  }
})
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/desktop-dictation", async (orig) => {
  const real = await orig<typeof import("@/lib/desktop-dictation")>()
  return { ...real, cancelDictation: vi.fn(real.cancelDictation) }
})
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))

import { DictationButton, DictationButtonView } from "./dictation-button"
import { CompanyChat } from "./company-chat"
import { Composer } from "@/components/os/composer"
import * as dictation from "@/lib/desktop-dictation"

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

function setShell(alacran: Record<string, unknown> | undefined, shell = true) {
  vi.stubGlobal("window", { alacran })
  vi.stubGlobal("document", { documentElement: { hasAttribute: () => shell } })
}

// The button's onClick fires toggle() without returning it; let it settle.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const render = (props: Parameters<typeof DictationButton>[0], states: unknown[]) => {
  h.stateI = 0
  h.refI = 0
  h.states = states
  return DictationButton(props) as unknown as El | null
}

beforeEach(() => {
  h.refs = []
  h.effects = []
  h.setters = []
  h.chatOver = {}
  vi.unstubAllGlobals()
})

describe("a session in the Mac shell", () => {
  it("shows, starts in the persona's language, appends after the typed text, and stops on Send's cancel", async () => {
    const bridge = fakeBridge()
    setShell({ shell: "mac", dictation: bridge })
    const onChange = vi.fn()
    const onStart = vi.fn()
    expect(render({ value: "Hi", onChange, locale: "fr-FR", onStart }, [])).toBeNull()
    const cleanup = h.effects[0]() as () => void
    expect(h.setters[0]).toHaveBeenCalledWith(true)

    const el = render({ value: "Hi", onChange, locale: "fr-FR", onStart }, [true, false, null])!
    expect(el.type).toBe(DictationButtonView)
    ;(el.props.onClick as () => void)()
    await flush()
    await Promise.resolve()
    expect(onStart).toHaveBeenCalledOnce()
    expect(bridge.start).toHaveBeenCalledWith({ locale: "fr-FR" })

    bridge.say("bonjour")
    bridge.say("bonjour à tous")
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(["Hi bonjour", "Hi bonjour à tous"])

    // Send empties the box; a transcript already in flight must not refill it.
    dictation.cancelDictation(bridge)
    expect(bridge.cancel).toHaveBeenCalledOnce()
    bridge.say("bonjour à tous et")
    expect(onChange).toHaveBeenCalledTimes(2)
    bridge.end("cancelled")
    expect(h.setters[1]).toHaveBeenLastCalledWith(false)
    expect(h.setters[2]).not.toHaveBeenCalledWith(expect.any(String))

    cleanup()
    expect(bridge.onTranscript).toHaveBeenCalledOnce()
    expect(bridge.cancel).toHaveBeenCalledOnce() // nothing live left to cancel on unmount
  })

  it("the previous session's cancelled end, arriving before start answers, doesn't end the new one (I2)", async () => {
    const bridge = fakeBridge()
    let answer!: (v: { ok: true }) => void
    bridge.start.mockImplementation(() => new Promise((res) => (answer = res)))
    setShell({ shell: "mac", dictation: bridge })
    const onChange = vi.fn()
    render({ value: "Hi", onChange, locale: "en-US" }, [])
    h.effects[0]()
    const el = render({ value: "Hi", onChange, locale: "en-US" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    bridge.end("cancelled") // the shell cancelling the old session, in order before the reply
    answer({ ok: true })
    await flush()
    await Promise.resolve()
    bridge.say("hello")
    expect(onChange).toHaveBeenLastCalledWith("Hi hello")
    expect(h.setters[1]).not.toHaveBeenCalledWith(false)
  })

  it("Send while it is still starting leaves the button idle once start answers", async () => {
    const bridge = fakeBridge()
    let answer!: (v: { ok: true }) => void
    bridge.start.mockImplementation(() => new Promise((res) => (answer = res)))
    setShell({ shell: "mac", dictation: bridge })
    const onChange = vi.fn()
    render({ value: "", onChange, locale: "en-US" }, [])
    h.effects[0]()
    const el = render({ value: "", onChange, locale: "en-US" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    dictation.cancelDictation(bridge)
    answer({ ok: true })
    await flush()
    expect(h.setters[1]).toHaveBeenLastCalledWith(false)
    bridge.say("late")
    expect(onChange).not.toHaveBeenCalled()
  })

  it("typing mid-dictation survives the next transcript (M1)", async () => {
    const bridge = fakeBridge()
    setShell({ shell: "mac", dictation: bridge })
    const onChange = vi.fn()
    render({ value: "", onChange, locale: "en-US" }, [])
    h.effects[0]()
    const el = render({ value: "", onChange, locale: "en-US" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    await flush()
    bridge.say("buy milk")
    bridge.say("buy milk now") // two events before any re-render: not an edit
    expect(onChange).toHaveBeenLastCalledWith("buy milk now")
    render({ value: "buy milk now, eggs", onChange, locale: "en-US" }, [true, true, null])
    bridge.say("buy milk now please")
    expect(onChange).toHaveBeenLastCalledWith("buy milk now, eggs please")
  })

  it("leaving mid-dictation cancels it", async () => {
    const bridge = fakeBridge()
    setShell({ shell: "mac", dictation: bridge })
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    const cleanup = h.effects[0]() as () => void
    const el = render({ value: "", onChange: vi.fn(), locale: "en-US" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    await flush()
    cleanup()
    expect(bridge.cancel).toHaveBeenCalledOnce()
  })

  it("a denied microphone ends with a sentence, never silence", async () => {
    const bridge = fakeBridge()
    setShell({ shell: "mac", dictation: bridge })
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    h.effects[0]()
    const el = render({ value: "", onChange: vi.fn(), locale: "en-US" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    await flush()
    bridge.end("mic-denied")
    expect(h.setters[2]).toHaveBeenLastCalledWith("Alacrán can't use the microphone. Reset it in Preferences › Voice.")
  })

  it("an old Mac shell without the bridge explains Fn twice when pressed", async () => {
    setShell({ shell: "mac" })
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    h.effects[0]()
    expect(h.setters[0]).toHaveBeenCalledWith(true)
    const el = render({ value: "", onChange: vi.fn(), locale: "en-US" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    await flush()
    expect(h.setters[2]).toHaveBeenLastCalledWith("Dictation isn't available here. Press Fn twice to use your Mac's own dictation.")
  })

  it("no shell, no button", () => {
    setShell(undefined, false)
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    h.effects[0]()
    expect(h.setters[0]).toHaveBeenCalledWith(false)
  })
})

describe("the chat ends dictation (Review Focus 3)", () => {
  const props = {
    companyId: "acme", botSlug: "assistant", botName: "Ama", chatId: "new", companyName: "Acme", greeting: "Hi.", canSave: true,
    aiHref: null, executorId: "claude-code", nowIso: "2026-11-05T12:00:00Z", initialTurns: [], proposals: [], queued: [],
    tips: ["Summarize my week"], dictationLocale: "pt-BR",
  }
  const mount = () => {
    h.stateI = 0
    h.refI = 0
    h.states = []
    return CompanyChat(props) as unknown as El
  }

  it("sending cancels dictation, and the mic listens in the persona's language", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    const cancel = vi.mocked(dictation.cancelDictation)
    cancel.mockClear()
    const tree = mount()
    const composer = find(tree, (el) => el.type === Composer)[0]
    expect((composer.props.dictation as El).props.locale).toBe("pt-BR")
    const tip = find(tree, (el) => el.type === "button" && el.props.children === "Summarize my week")[0]
    ;(tip.props.onClick as () => void)()
    expect(cancel).toHaveBeenCalledOnce()
  })

  it("Stop cancels dictation", () => {
    h.chatOver = { live: { turnId: "u1", text: "partial" } }
    const cancel = vi.mocked(dictation.cancelDictation)
    cancel.mockClear()
    const composer = find(mount(), (el) => el.type === Composer)[0]
    ;(composer.props.onStop as () => void)()
    expect(cancel).toHaveBeenCalledOnce()
  })
})
