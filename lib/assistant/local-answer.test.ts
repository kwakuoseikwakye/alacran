import { describe, expect, it, vi } from "vitest"
import { chatStarters } from "@/lib/chat/thread"
import { gateApprovalMessage } from "@/lib/chat-engine/gate"
import { answerLocally, type Waiting } from "./local-answer"

const ASK = "What's waiting for my OK?"
const waiting = (over: Partial<Waiting> = {}) => vi.fn(async (): Promise<Waiting> => ({ tray: 0, cards: 0, chats: 0, ...over }))

describe("answerLocally", () => {
  // Owner, 2026-12-30: "yes i approve" was answered "Nothing is waiting for your OK." and never reached the AI.
  it.each([
    "approve",
    "yes i approve. dont use the dev team.",
    "approved, go ahead",
    "stop waiting and continue",
    "merge the pending pull requests",
    "move the money page to the top",
    "I decided to keep the old logo",
    "what's my pipeline?",
    "How much cash do we have?",
    `${ASK} And approve the first one.`,
    "",
  ])("leaves %j to the AI", async (text) => {
    const count = waiting()
    expect(await answerLocally(text, count)).toBeNull()
    expect(count).not.toHaveBeenCalled()
  })

  it("leaves what the Approve button sends to the AI, however short the card's title", async () => {
    for (const title of ["Pay", "Push to GitHub", "Merge the pending fix"]) expect(await answerLocally(gateApprovalMessage({ title }), waiting())).toBeNull()
  })

  it("answers the empty chat's own suggestion, exactly as the chat offers it", async () => {
    expect(await answerLocally(` ${chatStarters(1, [])[0]} `, waiting({ tray: 2 }))).toBe("2 changes are waiting for your OK at the top of this chat.")
    expect(await answerLocally(ASK, waiting({ tray: 1 }))).toBe("1 change is waiting for your OK at the top of this chat.")
  })

  it("counts Approve cards in this chat and other chats that need the person", async () => {
    expect(await answerLocally(ASK, waiting({ cards: 1 }))).toBe("1 card in this chat is waiting for your OK.")
    expect(await answerLocally(ASK, waiting({ chats: 1 }))).toBe("1 other chat needs you. Look for the red dot beside its name.")
    expect(await answerLocally(ASK, waiting({ tray: 1, cards: 2, chats: 3 }))).toBe(
      "1 change is waiting for your OK at the top of this chat.\n\n2 cards in this chat are waiting for your OK.\n\n3 other chats need you. Look for the red dot beside their names."
    )
  })

  it("says nothing is waiting only when nothing is, and leaves it to the AI when that can't be told", async () => {
    expect(await answerLocally(ASK, waiting())).toBe("Nothing is waiting for your OK.")
    expect(await answerLocally(ASK, waiting({ tray: null, cards: 1 }))).toBeNull()
  })
})
