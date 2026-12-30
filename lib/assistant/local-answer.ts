import { WAITING_QUESTION } from "@/lib/chat/thread"

/** What waits for the person, as one chat sees it. */
export type Waiting = {
  /** The tray above the chat (`countWaitingApprovals`); null when it can't be counted. */
  tray: number | null
  /** Approve cards still open in this chat. */
  cards: number
  /** Other chats of the company with the red dot. */
  chats: number
}

/**
 * The one message the app answers itself, with no AI: the question an empty chat suggests. Only that exact sentence.
 * Until 2026-12-30 any short message with a word like "approve", "pending" or "money" in it was answered here from the
 * company's records, so "yes, I approve" got "Nothing is waiting for your OK." and never reached the AI. Words don't
 * say whether a message is a question, so nothing here guesses from them. Null: the AI's to answer.
 */
export async function answerLocally(question: string, waiting: () => Promise<Waiting>): Promise<string | null> {
  if (question.trim() !== WAITING_QUESTION) return null
  const { tray, cards, chats } = await waiting()
  if (tray === null) return null
  const lines = [
    tray > 0 ? `${tray} change${tray === 1 ? " is" : "s are"} waiting for your OK at the top of this chat.` : "",
    cards > 0 ? `${cards} card${cards === 1 ? " in this chat is" : "s in this chat are"} waiting for your OK.` : "",
    chats > 0 ? `${chats} other chat${chats === 1 ? " needs you. Look for the red dot beside its name." : "s need you. Look for the red dot beside their names."}` : "",
  ].filter(Boolean)
  return lines.join("\n\n") || "Nothing is waiting for your OK."
}
