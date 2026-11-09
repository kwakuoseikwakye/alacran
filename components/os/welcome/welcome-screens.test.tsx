import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }) }))
const dialog = vi.hoisted(() => ({ props: null as null | { companyId: string; open: boolean; onCreated?: () => unknown } }))
vi.mock("@/components/os/bots/new-bot-dialog", () => ({
  NewBotDialog: (p: typeof dialog.props) => {
    dialog.props = p
    return null
  },
}))
const dismissFirstRunGuide = vi.fn(async (_id: string) => ({ ok: true }))
vi.mock("@/lib/os/first-run-actions", () => ({ dismissFirstRunGuide: (id: string) => dismissFirstRunGuide(id) }))
vi.mock("@/lib/bots/actions", () => ({ updateBot: vi.fn() }))

import { BotScreen } from "./welcome-screens"

describe("welcome screen 3", () => {
  it("offers a template instead; a bot made there retires the first-run guide (Ruling 5)", async () => {
    const html = renderToStaticMarkup(React.createElement(BotScreen, { companyId: "acme", companyName: "Acme", botSlug: "assistant", initialName: "Assistant" }))
    expect(html).toContain("Or start from a template instead")
    expect(dialog.props).toMatchObject({ companyId: "acme", open: false })
    await dialog.props!.onCreated!()
    expect(dismissFirstRunGuide).toHaveBeenCalledWith("acme")
  })
})
