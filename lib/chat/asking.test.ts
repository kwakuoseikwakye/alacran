import { describe, it, expect } from "vitest"
import type { AssistantTurn, ChatCard } from "./thread"
import { askingOf, endsInQuestion } from "./asking"

const answer = (over: Partial<AssistantTurn> = {}): AssistantTurn => ({ v: 1, id: "a1", role: "assistant", replyTo: "u1", status: "finished", text: "Done.", sources: [], cards: [], executorId: "claude-code", at: "t", ...over })
const gate = (outcome: "pending" | "approved" | "not-now"): ChatCard => ({ kind: "gate", id: "g", row: "publication", title: "Email Ama", draft: "Hi", next: "Send", outcome })

describe("endsInQuestion", () => {
  it.each([
    ["Drafted it.\n\nWant me to send it?", true],
    ["Which one do you prefer?\n\n- The blue one\n- The red one", true],
    ["Which one?\n1. Blue\n2. Red", true],
    ["Shall I go ahead? It takes about a minute.", true],
    ["**Should I publish it?**", true],
    ["(Is that right?)", true],
    ["公開してもよいですか？", true],
    ["هل أرسلها؟", true],
    ["Why did sales drop? Two big orders moved to January.\n\nI saved this in your notes.", false],
    ["All done.", false],
    ["", false],
    ["See https://example.com/list?page=2 for the rest.", false],
    ["Here is the query:\n\n```sql\nselect * from t where id = ?\n```", false],
  ])("%j is %s", (text, expected) => {
    expect(endsInQuestion(text)).toBe(expected)
  })
})

describe("askingOf", () => {
  it("a card waiting for Approve is an approval, whatever the words say", () => {
    expect(askingOf(answer({ cards: [gate("pending")] }))).toBe("approval")
    expect(askingOf(answer({ text: "Shall I?", cards: [gate("pending")] }))).toBe("approval")
  })
  it("a settled card is not", () => {
    expect(askingOf(answer({ cards: [gate("approved"), gate("not-now")] }))).toBeNull()
  })
  it("a finished answer that ends in a question is a question", () => {
    expect(askingOf(answer({ text: "Want me to send it?" }))).toBe("question")
    expect(askingOf(answer())).toBeNull()
  })
  it("an answer that was stopped or failed asks nothing", () => {
    expect(askingOf(answer({ status: "stopped", text: "Want me to" }))).toBeNull()
    expect(askingOf(answer({ status: "failed", text: "Want me to send it?" }))).toBeNull()
  })
})
