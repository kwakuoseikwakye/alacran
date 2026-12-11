import { describe, it, expect, vi, beforeEach } from "vitest"
import React from "react"
globalThis.React = React

// No DOM in this suite: the card runs as a function with scripted hooks, and its handlers are called directly.
const h = vi.hoisted(() => ({ states: [] as unknown[], setters: [] as Array<ReturnType<typeof vi.fn>>, stateI: 0, refs: [] as Array<{ current: unknown }>, refI: 0 }))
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
  }
})
const copy = vi.hoisted(() => ({ copyText: vi.fn(async () => true) }))
vi.mock("@/lib/copy-text", () => copy)
const reader = vi.hoisted(() => ({ readAloud: vi.fn(async () => null) }))
vi.mock("@/lib/voice/reader", () => reader)

import { DropdownMenu, Popover } from "radix-ui"
import { ChatCard, findCard, forkOutcome, replyingLabel, replyPartLabel, type ChatCardProps } from "./chat-card"
import { CardMenu } from "./card-menu"
import { ReactionPicker } from "./reaction-picker"
import { buildThread, type ChatTurn } from "@/lib/chat/thread"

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
const text = (n: unknown): string => (typeof n === "string" ? n : Array.isArray(n) ? n.map(text).join("") : n && typeof n === "object" && "props" in n ? text((n as El).props.children) : "")

const A = "aaaaaaaa-1111-4222-8333-444444444444"
const READ = { speaker: "system" as const, voiceURI: "Samantha", language: "en-US" }
const props = (over: Partial<ChatCardProps> = {}): ChatCardProps => ({
  cardId: `${A}#1`, text: "Second **part**.", reactions: [], pinned: false,
  onReply: vi.fn(), onReact: vi.fn(), onPin: vi.fn(), onFork: vi.fn(), readOptions: READ, ...over,
})
const render = (p: ChatCardProps) => {
  h.stateI = 0
  return ChatCard(p) as unknown as El
}
/** The card's … menu, expanded so its items can be reached. */
const menuOf = (tree: El) => {
  const menu = find(tree, (el) => el.type === CardMenu)[0]
  h.refI = 0
  return CardMenu(menu.props as Parameters<typeof CardMenu>[0]) as unknown as El
}
const item = (menu: El, label: string) => find(menu, (el) => el.type === DropdownMenu.Item && text(el).includes(label))[0]

beforeEach(() => {
  h.states = []
  h.setters = []
  h.refs = []
  copy.copyText.mockClear()
  reader.readAloud.mockClear()
})

describe("the … menu", () => {
  it("an old answer's card has all six items, and no Copy message ID", () => {
    const labels = find(menuOf(render(props())), (el) => el.type === DropdownMenu.Item).map(text)
    expect(labels).toEqual(["Reply", "Copy message", "Read this aloud", "Show raw markdown", "Pin message", "Fork conversation from here"])
    expect(labels.join()).not.toMatch(/ID/)
  })

  it("its trigger and the reaction button are labelled for screen readers", () => {
    const trigger = find(menuOf(render(props())), (el) => el.type === "button")[0]
    expect(trigger.props["aria-label"]).toBe("More")
    const smiley = find(ReactionPicker({ onPick: vi.fn() }) as unknown as El, (el) => el.type === "button")[0]
    expect(smiley.props["aria-label"]).toBe("Add reaction")
  })

  it("Copy message copies only that card", () => {
    ;(item(menuOf(render(props())), "Copy message").props.onSelect as () => void)()
    expect(copy.copyText).toHaveBeenCalledWith("Second **part**.")
  })

  it("after Copy message the card says Copied for a moment, as a status", async () => {
    ;(item(menuOf(render(props())), "Copy message").props.onSelect as () => void)()
    await vi.waitFor(() => expect(h.setters[1]).toHaveBeenCalledWith(true))
    expect(find(render(props()), (el) => el.props.role === "status")).toHaveLength(0)
    h.states[1] = true
    const status = find(render(props()), (el) => el.props.role === "status")
    expect(status.map(text)).toEqual(["Copied"])
  })

  it("Read this aloud reads that card, as speech rather than markdown, with the chosen speaker", () => {
    ;(item(menuOf(render(props())), "Read this aloud").props.onSelect as () => void)()
    expect(reader.readAloud).toHaveBeenCalledWith("Second part.", READ)
  })

  it("after Reply the menu hands focus to the message box instead of back to …; otherwise focus goes back", () => {
    const focus = vi.fn()
    const box = { focus }
    const content = (menu: El) => find(menu, (el) => el.type === DropdownMenu.Content)[0]
    let menu = menuOf(render(props()))
    // The trigger's ref: the message box is found from it.
    h.refs.find((r) => r.current === null)!.current = { closest: () => ({ querySelector: () => box }) }
    ;(item(menu, "Reply").props.onSelect as () => void)()
    const replied = { preventDefault: vi.fn() }
    ;(content(menu).props.onCloseAutoFocus as (e: unknown) => void)(replied)
    expect(replied.preventDefault).toHaveBeenCalledOnce()
    expect(focus).toHaveBeenCalledOnce()

    menu = menuOf(render(props()))
    ;(item(menu, "Copy message").props.onSelect as () => void)()
    const copied = { preventDefault: vi.fn() }
    ;(content(menu).props.onCloseAutoFocus as (e: unknown) => void)(copied)
    expect(copied.preventDefault).not.toHaveBeenCalled()
    expect(focus).toHaveBeenCalledOnce()
  })

  it("Show raw markdown toggles a monospace block of the card's own text, as text", () => {
    const tree = render(props())
    expect(find(tree, (el) => el.type === "pre")).toHaveLength(0)
    ;(item(menuOf(tree), "Show raw markdown").props.onSelect as () => void)()
    expect(h.setters[0]).toHaveBeenCalledWith(true)
    h.states = [true]
    const raw = render(props())
    const pre = find(raw, (el) => el.type === "pre")
    expect(pre).toHaveLength(1)
    expect(pre[0].props.className).toBe("chat-card-raw")
    expect(pre[0].props.children).toBe("Second **part**.")
    expect(text(item(menuOf(raw), "formatted"))).toBe("Show formatted text")
  })

  it("Reply, Pin and Fork hand over to the chat; a pinned card offers Unpin", () => {
    const p = props()
    const menu = menuOf(render(p))
    for (const label of ["Reply", "Pin message", "Fork conversation from here"]) (item(menu, label).props.onSelect as () => void)()
    expect(p.onReply).toHaveBeenCalledOnce()
    expect(p.onPin).toHaveBeenCalledOnce()
    expect(p.onFork).toHaveBeenCalledOnce()
    expect(find(menuOf(render(props({ pinned: true }))), (el) => el.type === DropdownMenu.Item).map(text)).toContain("Unpin message")
  })
})

describe("reactions", () => {
  it("the picker offers exactly the six emoji, and choosing one reacts", () => {
    const onPick = vi.fn()
    const picker = ReactionPicker({ onPick }) as unknown as El
    const choices = find(picker, (el) => el.type === Popover.Close).map((c) => find(c, (el) => el.type === "button")[0])
    expect(choices.map(text)).toEqual(["👍", "❤️", "😂", "🎉", "👀", "🙏"])
    ;(choices[0].props.onClick as () => void)()
    expect(onPick).toHaveBeenCalledWith("👍")
  })

  it("the card's picker reacts on that card; a chip shows each reaction and clicking it takes it off", () => {
    const p = props({ reactions: ["🎉"] })
    const tree = render(p)
    ;(find(tree, (el) => el.type === ReactionPicker)[0].props.onPick as (e: string) => void)("👍")
    expect(p.onReact).toHaveBeenCalledWith("👍")
    const chips = find(tree, (el) => el.type === "button" && el.props["aria-pressed"] === true)
    expect(chips.map(text)).toEqual(["🎉 1"])
    expect(chips[0].props["aria-label"]).toBe("Remove 🎉 reaction")
    ;(chips[0].props.onClick as () => void)()
    expect(p.onReact).toHaveBeenLastCalledWith("🎉")
    expect(find(render(props()), (el) => el.props.className === "chat-reactions")).toHaveLength(0)
  })
})

describe("labels and outcomes", () => {
  const U1 = "bbbbbbbb-1111-4222-8333-444444444444"
  const OLD = "cccccccc-1111-4222-8333-444444444444"
  const turns: ChatTurn[] = [
    { v: 1, id: U1, role: "user", text: "plan it", at: "2026-12-11T10:00:00Z" },
    { v: 1, id: OLD, role: "assistant", replyTo: U1, status: "failed", text: "Old.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-11T10:00:01Z" },
    { v: 1, id: A, role: "assistant", replyTo: U1, status: "finished", text: "One.\n\nTwo.", breaks: [6], sources: [], cards: [], executorId: "claude-code", at: "2026-12-11T10:00:05Z" },
  ]
  const thread = buildThread(turns)

  it("a card resolves only when its answer is the latest for its message here and the index is in range", () => {
    expect(findCard(thread, `${A}#1`)).toEqual({ text: "Two.", part: 2 })
    expect(findCard(thread, `${A}#2`)).toBeNull()
    expect(findCard(thread, `${OLD}#0`)).toBeNull()
    expect(findCard(thread, "nonsense")).toBeNull()
  })

  it("a reply shows ↩ part n only for a card in this chat", () => {
    expect(replyPartLabel(thread, `${A}#0`)).toBe("↩ part 1")
    expect(replyPartLabel(thread, `${A}#5`)).toBeNull()
    expect(replyPartLabel(thread, undefined)).toBeNull()
  })

  it("Replying to: the first ~60 characters of the card, on one line", () => {
    expect(replyingLabel("Short one.")).toBe("Replying to: Short one.")
    expect(replyingLabel("## A **bold** `x` and [a link](https://e.com)")).toBe("Replying to: A bold (code) and a link")
    const long = replyingLabel(`A line\nthat ${"goes on ".repeat(20)}`)
    expect(long).not.toContain("\n")
    expect(long.length).toBeLessThanOrEqual("Replying to: ".length + 61)
    expect(long.endsWith("…")).toBe(true)
  })

  it("Fork goes to the new chat on ok, and says the refusal otherwise", () => {
    expect(forkOutcome("acme co", { ok: true, chatId: U1 })).toEqual({ href: `/c/acme%20co/chat/${U1}` })
    expect(forkOutcome("acme", { ok: false, message: "Wait for the answer to finish." })).toEqual({ message: "Wait for the answer to finish." })
  })
})
