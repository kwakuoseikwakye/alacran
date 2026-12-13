import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: run the components as functions with scripted hooks.
const h = vi.hoisted(() => ({
  states: [] as unknown[],
  /** Each slot's initial value, so a slot is found by what it holds rather than by its position. */
  inits: [] as unknown[],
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
      h.inits[idx] = init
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
    useContext: () => null,
  }
})
const nav = vi.hoisted(() => ({ replace: (() => {}) as (href: string) => void }))
// The chat reads its marks on open; never the real data directory here.
vi.mock("@/lib/chat/meta-actions", () => ({ getChatMeta: vi.fn(async () => ({ ok: false })), reactToCard: vi.fn(), pinCard: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: (href: string) => nav.replace(href) }) }))
vi.mock("next/link", () => ({ default: "a" }))
vi.mock("@/components/assistant/proposal-card", () => ({ ProposalCard: () => null }))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/desktop-dictation", async (orig) => {
  const real = await orig<typeof import("@/lib/desktop-dictation")>()
  return { ...real, cancelDictation: vi.fn(real.cancelDictation) }
})
vi.mock("@/lib/voice/reader", async (orig) => {
  const real = await orig<typeof import("@/lib/voice/reader")>()
  return { ...real, stopReading: vi.fn(real.stopReading), readAloud: vi.fn(async () => null) }
})
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))

import { DictationButton, DictationButtonView, MESSAGE_MS } from "./dictation-button"
import { CompanyChat } from "./company-chat"
import { Composer } from "@/components/os/composer"
import * as dictation from "@/lib/desktop-dictation"
import * as reader from "@/lib/voice/reader"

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

function setShell(alacran: Record<string, unknown> | undefined, shell: string | null = "mac") {
  vi.stubGlobal("window", { alacran })
  vi.stubGlobal("document", { documentElement: { getAttribute: (name: string) => (name === "data-shell" ? shell : null) } })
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

/** The chat's reading flag: its only state that starts as false. */
function readingSlot(): number {
  expect(h.inits.filter((v) => v === false)).toHaveLength(1)
  return h.inits.indexOf(false)
}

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
    expect(h.setters[2]).toHaveBeenLastCalledWith("Alacrán can't use the microphone. Reset it in Preferences › Help & about.")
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
    setShell(undefined, null)
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    h.effects[0]()
    expect(h.setters[0]).toHaveBeenCalledWith(false)
  })

  it("another shell without dictation gets no button: the Fn copy is Mac-only (M6)", () => {
    setShell({ shell: "linux" }, "linux")
    render({ value: "", onChange: vi.fn(), locale: "en-US" }, [])
    h.effects[0]()
    expect(h.setters[0]).toHaveBeenCalledWith(false)
  })

  it("a language with no on-device model is named, and Fn is not suggested (I2)", async () => {
    const bridge = fakeBridge()
    setShell({ shell: "mac", dictation: bridge })
    render({ value: "", onChange: vi.fn(), locale: "ja-JP" }, [])
    h.effects[0]()
    const el = render({ value: "", onChange: vi.fn(), locale: "ja-JP" }, [true, false, null])!
    ;(el.props.onClick as () => void)()
    await flush()
    bridge.end("on-device-unavailable")
    const said = h.setters[2].mock.lastCall![0] as string
    expect(said).toBe("Japanese dictation isn't set up on this Mac yet. Add it in System Settings › Keyboard › Dictation, then try again.")
    expect(said).not.toContain("Fn")
  })
})

describe("the message goes away (L2)", () => {
  const MSG = "Dictation stopped. Try again."
  // Effects per render: [mount, clear-on-typing, clear-after-a-while].
  const effectsOf = (value: string) => {
    h.effects = []
    render({ value, onChange: vi.fn(), locale: "en-US" }, [true, false, MSG])
    return h.effects
  }

  it("when the person types in the box", () => {
    setShell({ shell: "mac" })
    effectsOf("draft")[1]() // the message appeared over "draft"
    expect(h.setters[2]).not.toHaveBeenCalled()
    effectsOf("draft!")[1]()
    expect(h.setters[2]).toHaveBeenCalledWith(null)
  })

  it("after a few seconds, and the timer is cleared on unmount", () => {
    vi.useFakeTimers()
    try {
      setShell({ shell: "mac" })
      const cleanup = effectsOf("")[2]() as () => void
      vi.advanceTimersByTime(MESSAGE_MS - 1)
      expect(h.setters[2]).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(h.setters[2]).toHaveBeenCalledWith(null)

      h.setters[2].mockClear()
      const cleanup2 = effectsOf("")[2]() as () => void
      cleanup2()
      vi.advanceTimersByTime(MESSAGE_MS)
      expect(h.setters[2]).not.toHaveBeenCalled()
      cleanup()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("the chat ends dictation (Review Focus 3)", () => {
  const props = {
    companyId: "acme", assistantName: "Ama", chatId: "new", companyName: "Acme", greeting: "Hi.", canSave: true,
    aiHref: null, executorId: "claude-code", nowIso: "2026-11-05T12:00:00Z", initialTurns: [], proposals: [], queued: [],
    tips: ["Summarize my week"], dictationLocale: "pt-BR",
  }
  const mount = () => {
    h.stateI = 0
    h.refI = 0
    // The draft is the chat's first state slot: a message typed and ready to send.
    h.states = ["Summarize my week"]
    return CompanyChat(props) as unknown as El
  }

  it("sending cancels dictation, and the mic listens in the persona's language", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    const cancel = vi.mocked(dictation.cancelDictation)
    cancel.mockClear()
    const tree = mount()
    const composer = find(tree, (el) => el.type === Composer)[0]
    expect((composer.props.dictation as El).props.locale).toBe("pt-BR")
    ;(composer.props.onSend as () => void)()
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

describe("the chat stops reading aloud (Ruling 6)", () => {
  const props = {
    companyId: "acme", assistantName: "Ama", chatId: "new", companyName: "Acme", greeting: "Hi.", canSave: true,
    aiHref: null, executorId: "claude-code", nowIso: "2026-11-05T12:00:00Z", initialTurns: [], proposals: [], queued: [],
    tips: ["Summarize my week"], readAloud: true,
  }
  const mount = (over: Record<string, unknown> = {}) => {
    h.stateI = 0
    h.refI = 0
    h.states = ["Summarize my week"]
    h.refs = []
    h.effects = []
    return CompanyChat({ ...props, ...over }) as unknown as El
  }
  const stop = vi.mocked(reader.stopReading)
  beforeEach(() => {
    h.chatOver = {}
    stop.mockClear()
  })

  it("on send", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    const composer = find(mount(), (el) => el.type === Composer)[0]
    ;(composer.props.onSend as () => void)()
    expect(stop).toHaveBeenCalledOnce()
  })

  it("on Stop", () => {
    h.chatOver = { live: { turnId: "u1", text: "partial" } }
    const composer = find(mount(), (el) => el.type === Composer)[0]
    ;(composer.props.onStop as () => void)()
    expect(stop).toHaveBeenCalledOnce()
  })

  it("on retry, like send", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})))
    h.chatOver = { turns: [{ v: 1, id: "u1", role: "user", text: "hello", at: "2026-11-05T10:00:00Z" }] }
    const reply = find(mount(), (el) => "v" in el.props && "entry" in el.props)[0]
    ;(reply.props.v as { on: { retry: (id: string, text: string) => void } }).on.retry("u1", "hello")
    expect(stop).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
  })

  it("when dictation starts", () => {
    const composer = find(mount(), (el) => el.type === Composer)[0]
    ;((composer.props.dictation as El).props.onStart as () => void)()
    expect(stop).toHaveBeenCalledOnce()
  })

  it("when the chat unmounts (another chat opened)", () => {
    mount()
    const cleanups = h.effects.map((fn) => fn()).filter((c): c is () => void => typeof c === "function")
    cleanups.forEach((c) => c())
    expect(stop).toHaveBeenCalled()
  })

  it("the Stop reading button shows only while reading, and stops it", () => {
    expect(find(mount(), (el) => el.type === Composer)[0].props.onStopReading).toBeUndefined()
    const slot = readingSlot()
    h.states = []
    h.states[slot] = true
    h.stateI = 0
    h.refI = 0
    const composer = find(CompanyChat(props) as unknown as El, (el) => el.type === Composer)[0]
    ;(composer.props.onStopReading as () => void)()
    expect(stop).toHaveBeenCalledOnce()
  })
})

describe("which answers are read aloud (Ruling 6)", () => {
  const base = {
    companyId: "acme", assistantName: "Ama", chatId: "new", companyName: "Acme", greeting: "Hi.", canSave: true,
    aiHref: null, executorId: "claude-code", nowIso: "2026-11-05T12:00:00Z", initialTurns: [], proposals: [], queued: [],
    tips: ["Summarize my week"], speaker: "elevenlabs" as const, voiceURI: "Samantha", replyLanguage: "fr-FR",
  }
  const read = vi.mocked(reader.readAloud)

  async function answer(over: Record<string, unknown>, end: Record<string, unknown>) {
    read.mockClear()
    h.chatOver = {}
    h.stateI = 0
    h.refI = 0
    h.states = ["Summarize my week"]
    h.refs = []
    h.effects = []
    const frame = `data: ${JSON.stringify({ type: "end", answer: { v: 1, id: "a1", role: "assistant", replyTo: "u", sources: [], cards: [], executorId: "claude-code", at: "x", ...end } })}\n\n`
    const fetched = vi.fn(async () => new Response(frame, { status: 200 }))
    vi.stubGlobal("fetch", fetched)
    vi.stubGlobal("crypto", { randomUUID: () => "11111111-1111-4111-8111-111111111111" })
    const tree = CompanyChat({ ...base, ...over }) as unknown as El
    const composer = find(tree, (el) => el.type === Composer)[0]
    ;(composer.props.onSend as () => void)()
    await vi.waitFor(() => expect(fetched).toHaveBeenCalled())
    // Let the stream drain.
    for (let i = 0; i < 20; i++) await Promise.resolve()
    vi.unstubAllGlobals()
  }

  it("a finished answer, read-aloud on: read as plain text with the chosen voice", async () => {
    await answer({ readAloud: true }, { status: "finished", text: "Done. See [the plan](https://x.y)." })
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(read).toHaveBeenCalledWith("Done. See the plan.", { speaker: "elevenlabs", voiceURI: "Samantha", language: "fr-FR" })
  })

  it("a new chat moving to its own address keeps reading; another chat stops it (I1)", async () => {
    const replace = vi.fn()
    nav.replace = replace
    const stop = vi.mocked(reader.stopReading)
    await answer({ readAloud: true, chatId: "new" }, { status: "finished", text: "Done." })
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce())
    const target = "/c/acme/chat/11111111-1111-4111-8111-111111111111"
    expect(replace).toHaveBeenCalledWith(target)
    stop.mockClear()
    // The page is keyed by chat id, so the replace unmounts this instance — at its own address.
    vi.stubGlobal("window", { location: { pathname: target } })
    h.effects.map((fn) => fn()).forEach((c) => typeof c === "function" && c())
    vi.unstubAllGlobals()
    expect(stop).not.toHaveBeenCalled()

    // An existing chat only refreshes; leaving it for another chat stops the reading.
    await answer({ readAloud: true, chatId: "22222222-2222-4222-8222-222222222222" }, { status: "finished", text: "Done." })
    stop.mockClear()
    h.effects.map((fn) => fn()).forEach((c) => typeof c === "function" && c())
    expect(stop).toHaveBeenCalled()
    nav.replace = () => {}
  })

  it("navigating elsewhere while a new chat moves to its address stops the reading (M4)", async () => {
    const stop = vi.mocked(reader.stopReading)
    await answer({ readAloud: true, chatId: "new" }, { status: "finished", text: "Done." })
    stop.mockClear()
    vi.stubGlobal("window", { location: { pathname: "/settings" } })
    h.effects.map((fn) => fn()).forEach((c) => typeof c === "function" && c())
    vi.unstubAllGlobals()
    expect(stop).toHaveBeenCalled()
  })

  it("a note that arrives after the move is shown once, by the remounted chat (I4)", async () => {
    const actual = await vi.importActual<typeof import("@/lib/voice/reader")>("@/lib/voice/reader")
    let refuse!: (r: Response) => void
    const pending = actual.readAloud(
      "Done.",
      { speaker: "elevenlabs", language: "en-US" },
      { fetch: () => new Promise<Response>((r) => (refuse = r)), system: () => () => () => {}, audio: async () => () => () => {} }
    )
    const mountChat = () => {
      h.chatOver = {}
      h.stateI = 0
      h.refI = 0
      h.states = []
      h.refs = []
      h.effects = []
      CompanyChat(base)
      return h.effects.map((fn) => fn())
    }
    // The /new instance that started the reading is gone (its move is covered
    // above); the chat at its own address mounts before ElevenLabs answers.
    h.setters.forEach((set) => set.mockClear())
    mountChat()
    refuse(new Response("{}", { status: 401 }))
    await pending
    const shown = h.setters.flatMap((set) => set.mock.calls).filter(([v]) => v === actual.READ_REFUSED_NOTE)
    expect(shown).toHaveLength(1)
    expect(actual.takeReadNote()).toBeNull()
    actual.stopReading()
  })

  it("a remounted chat picks up a reading already under way", () => {
    h.chatOver = {}
    h.stateI = 0
    h.refI = 0
    h.states = []
    h.refs = []
    h.effects = []
    const reading = vi.spyOn(reader, "isReading").mockReturnValue(true)
    CompanyChat(base)
    const slot = readingSlot()
    h.effects.forEach((fn) => fn())
    expect(h.setters[slot]).toHaveBeenCalledWith(true)
    reading.mockRestore()
  })

  it("read-aloud off: nothing spoken", async () => {
    await answer({ readAloud: false }, { status: "finished", text: "Done." })
    expect(read).not.toHaveBeenCalled()
  })

  it("a failed answer is never read", async () => {
    await answer({ readAloud: true }, { status: "failed", text: "", failure: { kind: "unknown", message: "It broke." } })
    expect(read).not.toHaveBeenCalled()
  })
})
