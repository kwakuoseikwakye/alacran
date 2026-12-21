import { describe, it, expect, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }) }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }))
vi.mock("@/components/assistant/proposal-card", () => ({
  ProposalCard: ({ proposal }: { proposal: { commandId: string } }) => React.createElement("div", { "data-proposal-card": proposal.commandId }),
}))
vi.mock("@/components/connect-panel", () => ({ InstallButton: () => null, SignInButton: () => null }))
vi.mock("@/lib/chat/send-later-actions", () => ({ sendChatLater: vi.fn(), cancelChatLater: vi.fn() }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))

import { ChatAnswerText, ChatView, CompanyChat, afterRun, keptQuery, restoresDraft, type ChatViewProps } from "./company-chat"
import { ChatControls } from "./chat-controls"
import { SourceChip } from "./source-chip"
import { Composer } from "@/components/os/composer"
import type { ToolActionView } from "@/components/os/tool-action-card"
import { buildThread, type AssistantTurn, type ChatTurn } from "@/lib/chat/thread"

const on = () => ({ draft: vi.fn(), send: vi.fn(), stop: vi.fn(), retry: vi.fn(), sendLater: vi.fn(), cancelLater: vi.fn(), refresh: vi.fn(), scrolled: vi.fn(), notice: vi.fn() })

function view(over: Partial<ChatViewProps> = {}): ChatViewProps {
  return {
    companyId: "acme",
    companyName: "Acme",
    assistantName: "Acme",
    aiHref: "/c/acme/agents#ai",
    greeting: "Good morning.",
    canSave: true,
    executorId: "claude-code",
    now: new Date("2026-11-05T12:00:00Z"),
    thread: [],
    live: null,
    liveAnswers: [],
    dropped: {},
    proposals: {},
    queued: {},
    tips: ["What do you know about us?", "Summarize my week"],
    draft: "",
    notice: null,
    announcement: "",
    on: on(),
    ...over,
  }
}

const user: ChatTurn = { v: 1, id: "u1", role: "user", text: "run the digest", at: "2026-11-05T10:00:00Z" }
const withJob: AssistantTurn = {
  v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Here you go.", sources: [], executorId: "claude-code", at: "2026-11-05T10:00:05Z",
  cards: [{ kind: "job", proposal: { companyId: "acme", commandId: "digest", label: "Weekly digest", fields: {} } }],
}

const html = (v: ChatViewProps) => renderToStaticMarkup(ChatView(v))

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

describe("answers (AC22)", () => {
  it("shows paragraphs, lists, bold and code, and HTML or script text only as text", () => {
    const out = renderToStaticMarkup(
      React.createElement(ChatAnswerText, {
        text: "First **bold** and `code`.\n\n- one\n- two\n\n1. first\n2. second\n\n```\nx = 1\n```\n\n<script>alert('x')</script><img src=x onerror=alert(1)>",
      })
    )
    expect(out).toContain("<strong>bold</strong>")
    expect(out).toContain("<code>code</code>")
    expect(out).toMatch(/<ul><li>.*one.*<\/li><li>.*two.*<\/li><\/ul>/)
    expect(out).toMatch(/<ol start="1"><li>.*first.*<\/li>/)
    expect(out).toContain("<pre><code>x = 1</code></pre>")
    expect(out).not.toContain("<script")
    expect(out).not.toContain("<img")
    expect(out).toContain("&lt;script&gt;")
  })

  it("no chat component ever sets inner HTML", () => {
    // Built from two parts so a plain grep for the prop over this folder finds nothing at all.
    const prop = "dangerously" + "SetInnerHTML"
    const dir = path.join(process.cwd(), "components/os/chat")
    for (const name of readdirSync(dir).filter((n) => n.endsWith(".tsx") && !n.includes(".test."))) {
      expect(readFileSync(path.join(dir, name), "utf-8"), name).not.toContain(prop)
    }
    expect(readFileSync(path.join(process.cwd(), "components/os/pure-markdown.tsx"), "utf-8")).not.toContain(prop)
  })
})

const tipButtons = (v: ChatViewProps) =>
  findAll(ChatView(v), (el) => el.type === "button" && v.tips.includes((el.props as { children?: unknown }).children as string))

describe("Worked for", () => {
  // A real answer saved at quit, nine hours after its question, once read "Worked for 560m 32s" (2026-12-21).
  const asked: ChatTurn = { v: 1, id: "11111111-1111-4111-8111-111111111111", role: "user", text: "Make a skill", at: "2026-12-17T21:46:43.000Z" }
  const saved = (over: Partial<AssistantTurn>): AssistantTurn => ({ v: 1, id: "22222222-2222-4222-8222-222222222222", role: "assistant", replyTo: asked.id, status: "finished", text: "Done.", sources: [], cards: [], executorId: "claude-code", at: "2026-12-18T07:07:16.000Z", ...over })
  it("measures from when the AI started, never from the question", () => {
    expect(html(view({ thread: buildThread([asked, saved({ startedAt: "2026-12-18T07:07:04.000Z" })]) }))).toContain("Worked for 12s")
    expect(html(view({ thread: buildThread([asked, saved({})]) }))).not.toContain("Worked for")
  })
})

describe("starters (AC15)", () => {
  it("in an empty chat, each one fills the box and never sends", () => {
    const v = view()
    const buttons = tipButtons(v)
    expect(buttons).toHaveLength(2)
    for (const b of buttons) (b.props as { onClick: () => void }).onClick()
    expect(vi.mocked(v.on.draft).mock.calls).toEqual([["What do you know about us?"], ["Summarize my week"]])
    expect(v.on.send).not.toHaveBeenCalled()
  })

  it("are gone once the chat has turns", () => {
    expect(tipButtons(view({ thread: buildThread([user, withJob]) }))).toHaveLength(0)
  })

  it("the empty chat centres the assistant's glyph and name", () => {
    const out = html(view({ assistantName: "Ama" }))
    expect(out).toMatch(/<div class="home-chat-empty"><span class="home-chat-glyph"[^>]*>A<\/span><h2>Ama<\/h2>/)
  })

  it("the empty conversation greets and says what the chat is for", () => {
    const out = html(view())
    expect(out).toContain("Good morning.")
    expect(out).toContain("tell me something new")
    expect(out).toContain('placeholder="Message Acme…"')
  })
})

describe("the message bar (AC13)", () => {
  const composer = (v: ChatViewProps) => findAll(ChatView(v), (el) => el.type === Composer)[0].props as { attach?: React.ReactElement }

  it("has the paperclip where the company holds saved facts, and not elsewhere", () => {
    const attach = composer(view()).attach!
    expect(renderToStaticMarkup(attach)).toContain('aria-label="Attach a picture or a file"')
    expect(composer(view({ canSave: false })).attach).toBeUndefined()
  })

  it("puts the person's turns in a bubble and the answers without one", () => {
    const out = html(view({ thread: buildThread([user, withJob]) }))
    expect(out).toContain('<div class="chat-user"><p>run the digest</p></div>')
    expect(out).toMatch(/<div class="chat-answer" data-status="finished">/)
  })

  it("shows when each message was sent: under the person's bubble and at the start of the answer's row (owner, 2026-12-13)", () => {
    const out = html(view({ thread: buildThread([user, withJob]) }))
    expect(out).toMatch(/<\/div><time class="chat-time chat-time-user" dateTime="2026-11-05T10:00:00Z"[^>]*>[^<]+<\/time>/)
    expect(out).toMatch(/<div class="chat-answer-actions"><time class="chat-time" dateTime="2026-11-05T10:00:05Z"[^>]*>[^<]+<\/time>/)
  })

  it("draws the tools line under the bar", () => {
    const out = html(view({ toolsLine: React.createElement("p", { className: "chat-tools-line" }, "tools here") }))
    expect(out.indexOf("chat-tools-line")).toBeGreaterThan(out.indexOf("<form"))
  })
})

// AC16: a drafted action's card comes from the app's store; the turn only says where it goes.
describe("tool action cards", () => {
  const action: ToolActionView = { id: "act-1", summary: "Post the menu", assistantName: "Ama", toolLabel: "Figma", toolName: "post", arguments: {}, status: "pending" }
  const withAction = (outside?: true): AssistantTurn => ({
    ...withJob,
    cards: [{ kind: "action", actionId: "act-1", summary: "Model text", ...(outside ? { outside } : {}) }],
  })

  it("with a store entry, renders the real card with Approve and Discard", () => {
    const out = html(view({ thread: buildThread([user, withAction()]), actions: { "act-1": action } }))
    expect(out).toContain(">Approve</button>")
    expect(out).toContain(">Discard</button>")
    expect(out).toContain("Post the menu")
  })

  it("with no store entry, is a plain line with no buttons, never built from the turn", () => {
    const out = html(view({ thread: buildThread([user, withAction(true)]) }))
    expect(out).toContain("Drafted for a connected tool: Model text")
    expect(out).not.toContain("Approve")
    expect(out).toContain("This may have come from a message someone sent, not from you.")
    expect(out).not.toContain("Approvals")
  })
})

describe("job cards (AC27)", () => {
  it("an answer that arrived in this visit can be pressed; one replayed after a reopen is a plain line", () => {
    const thread = buildThread([user, withJob])
    expect(html(view({ thread, liveAnswers: ["a1"] }))).toContain('data-proposal-card="digest"')
    const replayed = html(view({ thread, liveAnswers: [] }))
    expect(replayed).not.toContain("data-proposal-card")
    expect(replayed).toContain("Suggested: Weekly digest")
  })

  it("a job card the app marked outside says so, live or replayed, and an ordinary one does not", () => {
    const outside: AssistantTurn = { ...withJob, cards: [{ ...withJob.cards[0], outside: true } as AssistantTurn["cards"][number]] }
    const thread = buildThread([user, outside])
    for (const liveAnswers of [["a1"], []]) {
      expect(html(view({ thread, liveAnswers }))).toContain("This may have come from a message someone sent, not from you.")
    }
    expect(html(view({ thread: buildThread([user, withJob]), liveAnswers: ["a1"] }))).not.toContain("came from a message")
  })
})

describe("failures (AC15, AC32)", () => {
  it("an answer that never finished says so and offers Try again, never a spinner", () => {
    const v = view({ thread: buildThread([user]) })
    const out = html(v)
    expect(out).toContain("Interrupted")
    expect(out).toContain("Try again")
    expect(out).not.toContain("Writing…")
  })

  it("out of usage with a time offers Send it at, and shows Cancel once queued", () => {
    const failed: AssistantTurn = {
      ...withJob, cards: [], text: "", status: "failed",
      failure: { kind: "out-of-usage", message: "You've used this session's Claude Code allowance. It resets at 3:00 pm.", resetAt: "2026-11-05T15:00:00Z", resetLabel: "3:00 pm" },
    }
    const thread = buildThread([user, failed])
    expect(html(view({ thread }))).toContain("Send it at 3:00 pm")
    const queued = html(view({ thread, queued: { u1: { companyId: "acme", chatId: "cccccccc-2222-4333-8444-555555555555", turnId: "u1", sendAt: "2026-11-05T15:00:00Z", label: "3:00 pm", queuedAt: "" } } }))
    expect(queued).toContain("It will go at 3:00 pm.")
    expect(queued).toContain("Cancel")
  })

  it("the raw error appears only under Show details", () => {
    const failed: AssistantTurn = { ...withJob, cards: [], text: "", status: "failed", failure: { kind: "other", message: "That didn't go through. Claude Code ran into a problem. Your message is still here.", detail: "TypeError: x is undefined" } }
    const out = html(view({ thread: buildThread([user, failed]) }))
    expect(out).toMatch(/<details[^>]*><summary>Show details<\/summary><pre>TypeError: x is undefined<\/pre><\/details>/)
  })
})

describe("keyboard and screen readers (AC39)", () => {
  it("the log has no live region; one polite announcer says each finished answer once", () => {
    const out = html(view({ thread: buildThread([user, withJob]), announcement: "Here you go." }))
    expect(out.match(/aria-live/g)).toHaveLength(1)
    expect(out).toMatch(/<div class="sr-only" aria-live="polite">Here you go\.<\/div>/)
    expect(out).not.toContain('role="log"')
    const writing = html(view({ thread: buildThread([user], "u1"), live: { turnId: "u1", text: "Half" } }))
    expect(writing).toMatch(/<span role="status" class="working-status"><span class="sr-only">Thinking<\/span><span class="working-words"[^>]*aria-hidden/)
  })

  it("a source chip is a button", () => {
    const out = renderToStaticMarkup(
      React.createElement(SourceChip, { companyId: "acme", chip: { path: "docs/decisions/2026-10-12-pricing.md", name: "Pricing decision", date: "2026-10-12" }, now: new Date("2026-11-05T12:00:00Z") })
    )
    expect(out).toMatch(/<button[^>]*type="button"[^>]*class="chat-chip"[^>]*>.*Pricing decision · 12 Oct<\/button>/)
  })
})

describe("styles (AC40)", () => {
  it("the v252 block uses tokens only, puts no glass on bubbles or cards, and stops motion under reduced motion", () => {
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")
    const block = css.slice(css.indexOf("/* v252: Home chat."))
    expect(block.length).toBeGreaterThan(100)
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(block).not.toContain("backdrop-filter")
    expect(block).toContain("prefers-reduced-motion: reduce")
    expect(block).toContain("max-width: 560px")
    // The part-2 selectors live in the same block, so the same rules hold for them.
    for (const sel of [".waiting-tray", ".chat-tools-line", ".save-card-settled", ".home-chat-name"]) expect(block, sel).toContain(sel)
  })
})

describe("the assistant's name (C6)", () => {
  it("speaks as the assistant, by its own name", () => {
    const out = html(view({ assistantName: "Ama" }))
    expect(out).toContain('placeholder="Message Ama…"')
    expect(out).toContain('aria-label="Chat with Ama"')
    expect(out).toContain("Ask Ama anything about Acme")
  })

  it("Switch AI is a link to the bot's own AI tab, not the company picker", () => {
    const failed: AssistantTurn = { ...withJob, cards: [], text: "", status: "failed", failure: { kind: "unsupported", message: "That AI can't answer here." } }
    const out = html(view({ thread: buildThread([user, failed]) }))
    expect(out).toContain('<a href="/c/acme/agents#ai">Switch AI</a>')
    expect(out).not.toContain("<summary>Switch AI")
  })

  it("a company with no edit rights gets no Switch AI link", () => {
    const failed: AssistantTurn = { ...withJob, cards: [], text: "", status: "failed", failure: { kind: "unsupported", message: "That AI can't answer here." } }
    expect(html(view({ thread: buildThread([user, failed]), aiHref: null }))).not.toContain("Switch AI")
  })

  it("?draft= arrives in the box and is never sent", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const out = renderToStaticMarkup(
      React.createElement(CompanyChat, {
        companyId: "acme", assistantName: "Assistant", chatId: "new", companyName: "Acme", greeting: "Hi.", canSave: true,
        aiHref: null, executorId: "claude-code", nowIso: "2026-11-05T12:00:00Z", initialTurns: [], proposals: [], queued: [], tips: [],
        initialDraft: "We moved to Kumasi.",
      })
    )
    expect(out).toMatch(/<textarea[^>]*>We moved to Kumasi\.<\/textarea>/)
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it("a stored draft wins over ?draft=", () => {
    expect(readFileSync(path.join(process.cwd(), "components/os/chat/company-chat.tsx"), "utf-8")).toMatch(/if \(saved\) setDraft\(saved\)/)
  })
})

describe("after an answer (C6 fix round 1)", () => {
  it("leaving mid-answer never navigates, so the person is not pulled back", () => {
    for (const isNew of [true, false]) for (const fromDraftLink of [true, false]) {
      expect(afterRun({ unmounted: true, isNew, fromDraftLink })).toBe("none")
    }
  })

  it("a new chat, or one opened from ?draft=, moves to its own address; an existing chat re-reads (Stop included)", () => {
    expect(afterRun({ unmounted: false, isNew: true, fromDraftLink: false })).toBe("replace")
    expect(afterRun({ unmounted: false, isNew: false, fromDraftLink: true })).toBe("replace")
    expect(afterRun({ unmounted: false, isNew: false, fromDraftLink: false })).toBe("refresh")
  })

  it("a new chat's first message that never reached the server goes back in the box", () => {
    expect(restoresDraft({ isNew: true, isRetry: false, stopped: false, unmounted: false })).toBe(true)
    expect(restoresDraft({ isNew: true, isRetry: true, stopped: false, unmounted: false })).toBe(false)
    expect(restoresDraft({ isNew: true, isRetry: false, stopped: true, unmounted: false })).toBe(false)
    expect(restoresDraft({ isNew: true, isRetry: false, stopped: false, unmounted: true })).toBe(false)
    expect(restoresDraft({ isNew: false, isRetry: false, stopped: false, unmounted: false })).toBe(false)
  })
})

// AC21: a new chat moving to its own address keeps an open Skills list open, and carries nothing else.
describe("keptQuery", () => {
  it("keeps ?skills=1 and drops everything else", () => {
    expect(keptQuery("?draft=x&skills=1")).toBe("?skills=1")
    expect(keptQuery("?waiting=1")).toBe("")
    expect(keptQuery("?skills=yes")).toBe("")
    expect(keptQuery("")).toBe("")
  })
})

describe("the opening line (Ruling 8)", () => {
  it("an empty chat with an opening line shows the bot asking it, in place of the greeting", () => {
    const out = html(view({ openingLine: "Hi! I don't know anything about Acme yet. What do you sell, and who to?" }))
    expect(out).toContain("What do you sell, and who to?")
    expect(out).not.toContain("Good morning.")
  })

  it("once the chat has turns, it's gone", () => {
    const out = html(view({ openingLine: "Hi! opening", thread: buildThread([user]) }))
    expect(out).not.toContain("Hi! opening")
  })
})

// AC27, then item 9 (2026-12-10): "Make a skill from this chat" is one of the chat's ⋯ menu items, once there is a
// conversation to make it from.
describe("Make a skill from this chat", () => {
  const thread = buildThread([user])
  const withHandler = () => ({ ...on(), makeSkill: vi.fn(), announce: vi.fn() })
  const controls = (v: ChatViewProps) => findAll(ChatView({ chatId: "cccccccc-2222-4333-8444-555555555555", ...v }), (el) => el.type === ChatControls)
  const offered = (v: ChatViewProps) => (controls(v)[0]?.props as { onMakeSkill?: () => void } | undefined)?.onMakeSkill

  it("is handed to the ⋯ menu for a conversation in a company that can hold it, and asks for the draft", () => {
    const handlers = withHandler()
    const make = offered(view({ thread, on: handlers }))
    expect(make).toBe(handlers.makeSkill)
    expect(findAll(ChatView(view({ thread, on: handlers })), (el) => el.type === "button" && (el.props as { children?: unknown }).children === "Make a skill from this chat")).toHaveLength(0)
  })

  it("is not offered in an empty chat, where nothing can be saved, or with no handler", () => {
    expect(offered(view({ on: withHandler() }))).toBeUndefined()
    expect(offered(view({ thread, canSave: false, on: withHandler() }))).toBeUndefined()
    expect(offered(view({ thread, on: { ...on(), announce: vi.fn() } }))).toBeUndefined()
  })

  it("the menu waits while an answer is being written", () => {
    expect((controls(view({ thread, on: withHandler(), live: { turnId: "u1", text: "" } }))[0].props as { busy: boolean }).busy).toBe(true)
  })
})

// Item 9: Skills is a button in the message box, beside the mic; it opens the list, and closes it once open.
describe("the Skills button", () => {
  type Tipped = React.ReactElement<{ text: string; children: React.ReactElement<Record<string, unknown>> }>
  const composer = (v: ChatViewProps) => findAll(ChatView(v), (el) => el.type === Composer)[0].props as { skills?: Tipped }
  it("sits in the message box as a link kept in place, named for what it does", () => {
    // The link sits inside its tooltip, which says what it does.
    const skills = composer(view({ skillsHref: "/c/acme/chat/x?skills=1" })).skills!
    expect(skills.props.text).toBe("Pick one of the company's skills for this message")
    expect(skills.props.children.props).toMatchObject({ href: "/c/acme/chat/x?skills=1", scroll: false, "aria-label": "Skills" })
    const open = composer(view({ skillsHref: "/c/acme/chat/x", skillsOpen: true })).skills!
    expect(open.props.text).toBe("Close the skills list")
    expect(open.props.children.props).toMatchObject({ href: "/c/acme/chat/x", "aria-label": "Close skills", "aria-current": "true" })
  })
  it("is absent without an address", () => {
    expect(composer(view({})).skills).toBeUndefined()
  })
  it("renders just before the mic", () => {
    const html = renderToStaticMarkup(
      React.createElement(Composer, {
        value: "", onChange: () => {}, onSend: () => {}, onStop: () => {}, busy: false, placeholder: "", label: "m",
        skills: React.createElement("a", { className: "composer-skills" }), dictation: React.createElement("i", { className: "mic" }),
      })
    )
    expect(html).toMatch(/class="composer-skills"><\/a><i class="mic"><\/i>/)
  })
})

describe("message cards (cards, reactions, pins, reply)", () => {
  const U = "bbbbbbbb-1111-4222-8333-444444444444"
  const U2 = "dddddddd-1111-4222-8333-444444444444"
  const A = "aaaaaaaa-1111-4222-8333-444444444444"
  const asked: ChatTurn = { v: 1, id: U, role: "user", text: "plan it", at: "2026-11-05T10:00:00Z" }
  const answer = (over: Partial<AssistantTurn> = {}): AssistantTurn => ({
    v: 1, id: A, role: "assistant", replyTo: U, status: "finished", text: "Just one.", sources: [], cards: [], executorId: "claude-code", at: "2026-11-05T10:00:05Z", ...over,
  })
  const cards = (out: string) => out.match(/<div class="chat-card">/g)?.length ?? 0

  it("an old answer (no breaks) renders as one card, with Copy all and the byline still under it", () => {
    const out = html(view({ thread: buildThread([asked, answer()]) }))
    expect(cards(out)).toBe(1)
    expect(out).toMatch(/<div class="chat-card">[\s\S]*Just one\.[\s\S]*<div class="chat-answer-actions">/)
  })

  it("a two-break answer renders three cards, in order", () => {
    const out = html(view({ thread: buildThread([asked, answer({ text: "One.\n\nTwo.\n\nThree.", breaks: [6, 12] })]) }))
    expect(cards(out)).toBe(3)
    expect(out.indexOf("One.")).toBeLessThan(out.indexOf("Two."))
    expect(out.indexOf("Two.")).toBeLessThan(out.indexOf("Three."))
  })

  it("the live answer renders a card per break, and the sentinel never reaches the screen", () => {
    const out = html(view({ thread: buildThread([asked], U), live: { turnId: U, text: "Looking.Found it." } }))
    expect(cards(out)).toBe(2)
    expect(out).not.toContain("")
  })

  it("reactions from the chat's marks show as chips under their card", () => {
    const meta = { v: 1 as const, reactions: { [`${A}#0`]: ["👍" as const] }, pins: [], reactedSince: [] }
    const out = html(view({ thread: buildThread([asked, answer()]), meta }))
    expect(out).toMatch(/<div class="chat-reactions"><button[^>]*aria-pressed="true"[^>]*>👍 1<\/button>/)
  })

  it("pins show the pinned strip above the conversation", () => {
    const meta = { v: 1 as const, reactions: {}, pins: [`${A}#0`], reactedSince: [] }
    const out = html(view({ thread: buildThread([asked, answer()]), meta }))
    expect(out).toContain("📌 1 pinned")
    expect(out.indexOf("pinned-strip")).toBeLessThan(out.indexOf("home-chat-log"))
    expect(html(view({ thread: buildThread([asked, answer()]) }))).not.toContain("pinned-strip")
  })

  it("Replying to: sits above the box with a × that clears it", () => {
    const v = view({ thread: buildThread([asked, answer()]), replyTo: { cardId: `${A}#0`, label: "Replying to: Just one." } })
    v.on.clearReply = vi.fn()
    const out = html(v)
    expect(out).toMatch(/<div class="chat-replying"><span>Replying to: Just one\.<\/span><button type="button" aria-label="Stop replying"/)
    expect(out.indexOf("chat-replying")).toBeLessThan(out.indexOf('class="composer"'))
    const x = findAll(ChatView(v), (el) => (el.props as { "aria-label"?: string })["aria-label"] === "Stop replying")[0]
    ;(x.props as { onClick: () => void }).onClick()
    expect(v.on.clearReply).toHaveBeenCalledOnce()
  })

  it("a message that replies to a card here says ↩ part n; one whose card isn't here says nothing", () => {
    const reply: ChatTurn = { v: 1, id: U2, role: "user", text: "why?", at: "2026-11-05T10:01:00Z", replyTo: `${A}#1` }
    const two = answer({ text: "One.\n\nTwo.", breaks: [6] })
    expect(html(view({ thread: buildThread([asked, two, reply]) }))).toContain('<span class="chat-reply-ref">↩ part 2</span>')
    expect(html(view({ thread: buildThread([asked, answer(), reply]) }))).not.toContain("chat-reply-ref")
  })

  it("the hover row shows on hover or focus within a card, and always on touch; hidden, it takes no clicks", () => {
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")
    expect(css.match(/\.chat-card-row \{[^}]*\}/)![0]).toMatch(/opacity: 0; pointer-events: none;/)
    expect(css).toMatch(/\.chat-card-wrap:hover > \.chat-card-row, \.chat-card-wrap:focus-within > \.chat-card-row[^{]*\{ opacity: 1; pointer-events: auto; \}/)
    expect(css).toMatch(/@media \(hover: none\) \{[^}]*\.chat-card-row \{[^}]*opacity: 1; pointer-events: auto;/)
    // The row is 34px tall and hangs 20px below its card; the space under each card keeps it off the next one.
    expect(css).toMatch(/\.chat-card-wrap \{[^}]*padding-bottom: 16px;/)
    expect(css.match(/\.chat-card-row \{[^}]*\}/)![0]).toMatch(/margin-top: -30px;/)
    expect(css).toMatch(/@media \(hover: none\) \{[^}]*\.chat-card-wrap \{ padding-bottom: 0; \}/)
    expect(css).toMatch(/\.chat-card \{ background: var\(--surface-2\); border-radius: var\(--r-panel\); padding: 12px 14px;/)
  })
})

describe("while the team works (2a)", () => {
  it("the box says the team is working, above it, with a Stop that stops that run", () => {
    const v = view({ teamWorking: "11111111-2222-4333-8444-555555555555" })
    v.on.stopTeam = vi.fn()
    const out = html(v)
    expect(out).toContain("The team is working")
    expect(out.indexOf("The team is working")).toBeLessThan(out.indexOf('class="composer"'))
    const stop = findAll(ChatView(v), (el) => el.type === "button" && (el.props as { children?: unknown }).children === "Stop")[0]
    ;(stop.props as { onClick: () => void }).onClick()
    expect(v.on.stopTeam).toHaveBeenCalledWith("11111111-2222-4333-8444-555555555555")
    expect(html(view())).not.toContain("The team is working")
  })
})
