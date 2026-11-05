import { describe, it, expect, vi } from "vitest"

vi.mock("./send-later", () => ({
  queueChatSend: async () => {
    throw new Error("EACCES /secret/data/send-later.json")
  },
  cancelChatSend: async () => {
    throw new Error("boom")
  },
}))

import { cancelChatLater, sendChatLater } from "./send-later-actions"

describe("send-later actions (AC36)", () => {
  it("a throw becomes { ok: false, message } in plain words, never a bare rethrow", async () => {
    const queued = await sendChatLater("acme", "11111111-2222-4333-8444-555555555555")
    expect(queued.ok).toBe(false)
    expect(queued.message).not.toContain("/secret")
    expect(await cancelChatLater("acme", "x")).toMatchObject({ ok: false })
    expect(await sendChatLater(1 as unknown as string, "x")).toMatchObject({ ok: false })
  })
})
