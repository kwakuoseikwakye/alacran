import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

const { markChatRead } = vi.hoisted(() => ({ markChatRead: vi.fn(async () => ({ ok: true })) }))
vi.mock("@/lib/bots/actions", () => ({ markChatRead }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }))

import { ClearUnread } from "./clear-unread"
import { UnreadDot } from "@/components/os/sidebar"

describe("unread", () => {
  it("rendering the chat page's component on the server clears nothing (only the mounted effect does)", () => {
    renderToStaticMarkup(<ClearUnread companyId="acme" botSlug="sales" chatId="c1" />)
    expect(markChatRead).not.toHaveBeenCalled()
  })
  it("the dot has a text label, not colour alone", () => {
    expect(renderToStaticMarkup(<UnreadDot />)).toContain("(unread)")
  })
})
