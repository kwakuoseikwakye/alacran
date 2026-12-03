import { describe, it, expect } from "vitest"
import { actionView, actionViews, trayFor } from "./waiting"
import type { ChatTurn } from "@/lib/chat/thread"
import type { ProposalView } from "@/lib/memory-core/proposals"
import type { ToolAction } from "@/lib/tools/actions-store"

const HERE = "aaaaaaaa-1111-4222-8333-444444444444"
const THERE = "bbbbbbbb-1111-4222-8333-444444444444"
const action = (id: string, chatId: string, status: ToolAction["status"] = "pending"): ToolAction => ({
  id, chatId, toolId: "mcp:figma", name: "post", arguments: { a: 1 }, summary: `do ${id}`, createdAt: "", status,
})
const fact = (id: string, chatId?: string, status: ProposalView["status"] = "pending"): ProposalView => ({
  id, status, changes: [{ field: "f", label: "Price", was: "", wasText: "", now: "x" }], because: "", outside: false, createdAt: "", ...(chatId ? { chatId } : {}),
})
const answer = (cards: Extract<ChatTurn, { role: "assistant" }>["cards"]): ChatTurn => ({
  v: 1, id: "t", role: "assistant", replyTo: "u", status: "finished", text: "", sources: [], cards, executorId: "claude-code", at: "",
})
const none = { reviews: [], facts: [], actions: [] }

describe("trayFor", () => {
  it("keeps an action already in the loaded turns inline", () => {
    const t = trayFor({ ...none, actions: [action("a1", HERE)] }, HERE, [answer([{ kind: "action", actionId: "a1", summary: "x" }])])
    expect(t.actions).toEqual([])
    expect(t.elsewhere).toEqual([])
    expect(t.count).toBe(1)
  })

  it("keeps a fact with no chat id inline when its card is in the loaded turns, never in the tray too", () => {
    const f = fact("p1")
    const t = trayFor({ ...none, facts: [f] }, HERE, [answer([{ kind: "fact", proposal: f }])])
    expect(t.facts).toEqual([])
    expect(t.count).toBe(1)
  })

  it("links an action from another chat", () => {
    const t = trayFor({ ...none, actions: [action("a1", THERE)] }, HERE, [])
    expect(t.elsewhere).toEqual([{ chatId: THERE, summary: "do a1" }])
    expect(t.actions).toEqual([])
  })

  it("puts this chat's action in the tray when its card isn't in the loaded turns", () => {
    expect(trayFor({ ...none, actions: [action("a1", HERE)] }, HERE, []).actions.map((a) => a.id)).toEqual(["a1"])
  })

  it("puts a chat id that isn't a chat id's shape in the tray, never in a link", () => {
    const t = trayFor({ ...none, actions: [action("a1", "../x")] }, HERE, [])
    expect(t.actions.map((a) => a.id)).toEqual(["a1"])
    expect(t.elsewhere).toEqual([])
  })

  it("puts a fact with no chat in the tray", () => {
    expect(trayFor({ ...none, facts: [fact("f1")] }, HERE, []).facts.map((f) => f.id)).toEqual(["f1"])
  })

  it("links a fact from another chat, and keeps one shown in this chat inline", () => {
    const proposal = fact("f2", HERE)
    const t = trayFor({ ...none, facts: [fact("f1", THERE), proposal] }, HERE, [answer([{ kind: "fact", proposal }])])
    expect(t.elsewhere).toEqual([{ chatId: THERE, summary: "Save to your company file: Price" }])
    expect(t.facts).toEqual([])
  })

  it("always puts reviews in the tray", () => {
    const reviews = [{ agentId: "acme", commandId: "digest" }]
    expect(trayFor({ ...none, reviews }, HERE, []).reviews).toEqual(reviews)
  })

  it("counts reviews, pending facts and pending actions wherever they show", () => {
    const t = trayFor(
      { reviews: [{ agentId: "acme", commandId: "digest" }], facts: [fact("f1"), fact("f2", THERE)], actions: [action("a1", HERE), action("a2", THERE)] },
      HERE,
      [answer([{ kind: "action", actionId: "a1", summary: "x" }])]
    )
    expect(t.count).toBe(5)
  })

  it("leaves out anything already decided", () => {
    const t = trayFor({ ...none, facts: [fact("f1", undefined, "kept"), fact("f2", undefined, "discarded")], actions: [action("a1", HERE, "done"), action("a2", HERE, "discarded")] }, HERE, [])
    expect(t).toEqual({ reviews: [], facts: [], actions: [], elsewhere: [], count: 0 })
  })
})

describe("actionView", () => {
  it("builds the card from the store, with the tool's label", () => {
    const view = actionView(action("a1", HERE), "Ama", [{ id: "mcp:figma", kind: "mcp", name: "figma", label: "Figma", readTools: [], inChat: "custom" }])
    expect(view).toMatchObject({ id: "a1", assistantName: "Ama", toolLabel: "Figma", toolName: "post", status: "pending" })
    expect(actionView(action("a2", HERE), "Ama", []).toolLabel).toBe("mcp:figma")
  })
})

// AC27: a drafted skill's card shows every file in full, SKILL.md first, from the store.
describe("actionView of a drafted skill", () => {
  it("returns the files in full, SKILL.md first then by path, and names where it goes", () => {
    const a: ToolAction = {
      id: "s1", chatId: "c", toolId: "alacran:skill", name: "invoices", summary: "New skill: invoices", createdAt: "", status: "pending", outside: true,
      arguments: { description: "When.", files: { "z.md": "zed\n", "refs/a.md": "ay\n", "SKILL.md": "---\nname: invoices\n---\n\n# Full text\n" } },
    }
    const view = actionView(a, "Ama", [])
    expect(view.files).toEqual([
      { path: "invoices/SKILL.md", text: "---\nname: invoices\n---\n\n# Full text\n" },
      { path: "invoices/refs/a.md", text: "ay\n" },
      { path: "invoices/z.md", text: "zed\n" },
    ])
    expect(view).toMatchObject({ toolLabel: "your skills", toolName: "invoices", outside: true, summary: "New skill: invoices" })
  })
})

// Code review, round 1: only the cards this page shows are sent, and a decided draft carries no file text.
describe("actionViews", () => {
  const skill = (id: string, chatId: string, status: ToolAction["status"] = "pending"): ToolAction => ({
    ...action(id, chatId, status), toolId: "alacran:skill", name: id, arguments: { description: "When.", files: { "SKILL.md": "x".repeat(1000) } },
  })
  it("builds the tray's cards and this chat's inline cards, and nothing from other chats or the decided history", () => {
    const stored = [skill("tray", HERE), skill("inline", HERE), skill("there", THERE), skill("old", HERE, "done"), skill("inlineDone", HERE, "done")]
    const turns = [answer([{ kind: "action", actionId: "inline", summary: "x" }, { kind: "action", actionId: "inlineDone", summary: "x" }])]
    const views = actionViews(stored, trayFor({ ...none, actions: stored }, HERE, turns), turns, "Ama", [])
    expect(Object.keys(views).sort()).toEqual(["inline", "inlineDone", "tray"])
    expect(views.tray.files).toHaveLength(1)
    expect(views.inline.files).toHaveLength(1)
    expect(views.inlineDone.files).toEqual([])
  })

  it("keeps a running draft's files: its card still shows them", () => {
    expect(actionView(skill("r", HERE, "running"), "Ama", []).files).toHaveLength(1)
  })
})
