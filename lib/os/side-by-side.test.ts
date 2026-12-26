import { describe, expect, it } from "vitest"
import { addPane, MAX_PANES, MENTION_MESSAGE, mentionFrom, paneChatFrom, PANE_MESSAGE, startLayout } from "./side-by-side"

const id = (n: number) => `${String(n).padStart(8, "0")}-2222-4333-8444-555555555555`
let made = 0
const newId = () => id(900 + ++made)

describe("startLayout: what opens", () => {
  it("the chats that were open last time, in order, junk dropped, never more than fit", () => {
    expect(startLayout(JSON.stringify([id(1), "../etc", id(2), id(1), 7]), id(9), newId)).toEqual([id(1), id(2)])
    expect(startLayout(JSON.stringify([1, 2, 3, 4, 5, 6].map(id)), null, newId)).toHaveLength(MAX_PANES)
  })
  it("the first time: the newest chat beside a new one", () => {
    const first = startLayout(null, id(9), newId)
    expect(first).toEqual([id(9), expect.stringMatching(/^\d{8}-2222/)])
    expect(startLayout("not json", null, newId)).toHaveLength(1)
  })
  it("an emptied layout stays empty", () => {
    expect(startLayout("[]", id(9), newId)).toEqual([])
  })
})

describe("addPane", () => {
  const pane = (n: number) => ({ key: id(n), chatId: id(n) })
  it("adds at the end, and a chat already open is never opened twice", () => {
    expect(addPane([pane(1)], id(2))).toEqual({ panes: [pane(1), pane(2)], full: false })
    // Pane 1 has since moved on to chat 5 (a deleted chat opens a new one in its place).
    const moved = [{ key: id(1), chatId: id(5) }]
    expect(addPane(moved, id(5))).toEqual({ panes: moved, full: false })
  })
  it("a chat that was closed and re-added while its old address is still a key gets a key of its own", () => {
    const moved = [{ key: id(1), chatId: id(5) }]
    const { panes } = addPane(moved, id(1))
    expect(panes[1].chatId).toBe(id(1))
    expect(new Set(panes.map((p) => p.key)).size).toBe(2)
  })
  it("says so when four are open, and closes nothing", () => {
    const four = [1, 2, 3, 4].map(pane)
    expect(addPane(four, id(5))).toEqual({ panes: four, full: true })
  })
})

describe("paneChatFrom: what a pane says it is showing", () => {
  const ok = { origin: "http://127.0.0.1:3000", data: { type: PANE_MESSAGE, chatId: id(3) } }
  it("only a chat id, only from this app", () => {
    expect(paneChatFrom(ok, "http://127.0.0.1:3000")).toBe(id(3))
    expect(paneChatFrom({ ...ok, origin: "https://evil.test" }, "http://127.0.0.1:3000")).toBeNull()
    expect(paneChatFrom({ ...ok, data: { type: PANE_MESSAGE, chatId: "new" } }, "http://127.0.0.1:3000")).toBeNull()
    expect(paneChatFrom({ ...ok, data: null }, "http://127.0.0.1:3000")).toBeNull()
  })
})

describe("mentionFrom: a file the page around a pane asks its chat to mention", () => {
  const ok = { origin: "http://127.0.0.1:3000", data: { type: MENTION_MESSAGE, rel: "notes/plan.md" } }
  it("only a path, only from this app", () => {
    expect(mentionFrom(ok, "http://127.0.0.1:3000")).toBe("notes/plan.md")
    expect(mentionFrom({ ...ok, origin: "https://evil.test" }, "http://127.0.0.1:3000")).toBeNull()
    expect(mentionFrom({ ...ok, data: { type: PANE_MESSAGE, rel: "notes/plan.md" } }, "http://127.0.0.1:3000")).toBeNull()
    expect(mentionFrom({ ...ok, data: { type: MENTION_MESSAGE, rel: 7 } }, "http://127.0.0.1:3000")).toBeNull()
    expect(mentionFrom({ ...ok, data: null }, "http://127.0.0.1:3000")).toBeNull()
  })
})
