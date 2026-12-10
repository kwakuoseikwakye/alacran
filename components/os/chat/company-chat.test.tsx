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
    expect(renderToStaticMarkup(attach)).toContain('aria-label="Add a document to what Alacrán knows"')
    expect(composer(view({ canSave: false })).attach).toBeUndefined()
  })

  it("puts the person's turns in a bubble and the answers without one", () => {
    const out = html(view({ thread: buildThread([user, withJob]) }))
    expect(out).toContain('<div class="chat-user"><p>run the digest</p></div>')
    expect(out).toMatch(/<div class="chat-answer" data-status="finished">/)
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
    expect(writing).toMatch(/<span aria-hidden="true"><span class="thinking" role="status"/)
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

// AC27: "Make a skill from this chat" sits under the message bar once there is a conversation to make it from.
describe("Make a skill from this chat", () => {
  const thread = buildThread([user])
  const withHandler = () => ({ ...on(), makeSkill: vi.fn() })
  const button = (v: ChatViewProps) => findAll(ChatView(v), (el) => el.type === "button" && (el.props as { children?: unknown }).children === "Make a skill from this chat")

  it("shows for a conversation in a company that can hold it, and asks for the draft on click", () => {
    const handlers = withHandler()
    const found = button(view({ thread, on: handlers }))
    expect(found).toHaveLength(1)
    ;(found[0].props as { onClick: () => void }).onClick()
    expect(handlers.makeSkill).toHaveBeenCalledTimes(1)
    expect(handlers.send).not.toHaveBeenCalled()
    expect(handlers.draft).not.toHaveBeenCalled()
    expect((found[0].props as { title?: string }).title).toBe("Ask the assistant to draft a reusable skill from this conversation. Nothing is saved until you approve it.")
  })

  it("is absent in an empty chat, where nothing can be saved, and with no handler", () => {
    expect(button(view({ on: withHandler() }))).toHaveLength(0)
    expect(button(view({ thread, canSave: false, on: withHandler() }))).toHaveLength(0)
    expect(button(view({ thread }))).toHaveLength(0)
  })

  it("is disabled while an answer is being written", () => {
    expect((button(view({ thread, on: withHandler(), live: { turnId: "u1", text: "" } }))[0].props as { disabled: boolean }).disabled).toBe(true)
    expect((button(view({ thread, on: withHandler() }))[0].props as { disabled: boolean }).disabled).toBe(false)
  })
})
