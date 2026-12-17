import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/lib/chat/meta-actions", () => ({ getChatSetup: vi.fn(), saveChatSetup: vi.fn() }))

import { CHAT_ICON_IDS } from "@/lib/chat/profile"
import { draftKey } from "@/lib/chat/thread"
import { afterSetup, ChatSetupFields, focusFrom, focusValue } from "./chat-setup"

const options = { departments: [{ id: "funnel", name: "Value Pipeline" }], skills: [{ id: "pricing", name: "pricing" }] }
const fields = (over = {}) =>
  renderToStaticMarkup(
    React.createElement(ChatSetupFields, { value: { title: "Sales helper", icon: "megaphone", focus: { kind: "skill", id: "pricing" }, instruction: "Be brief.", ...over }, options, disabled: false, onChange: () => {} })
  )

describe("the set-up form", () => {
  it("shows what is saved, every icon by name, and the company's departments and skills", () => {
    const html = fields()
    expect(html).toContain('value="Sales helper"')
    expect(html).toContain("Be brief.")
    // One radio per icon plus "No icon", each with words for a screen reader.
    expect(html.match(/type="radio"/g)).toHaveLength(CHAT_ICON_IDS.length + 1)
    expect(html).toMatch(/aria-label="Megaphone"[^>]*checked=""|checked=""[^>]*aria-label="Megaphone"/)
    expect(html).toContain('<optgroup label="Departments"')
    expect(html).toMatch(/value="skill:pricing"[^>]*selected=""/)
  })
  it("a focus the company no longer has reads as Anything, so a save doesn't get refused", () => {
    expect(focusValue({ kind: "skill", id: "gone" }, options)).toBe("")
    expect(focusFrom("")).toBeNull()
    expect(focusFrom("department:funnel")).toEqual({ kind: "department", id: "funnel" })
  })
})

describe("after a save", () => {
  let local: Map<string, string>
  let went: string[]
  beforeEach(() => {
    local = new Map([[draftKey({ companyId: "acme", chatId: "new" }), "half typed"]])
    went = []
    vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) })
    vi.stubGlobal("window", { location: { replace: (to: string) => void went.push(to) } })
  })
  afterEach(() => vi.unstubAllGlobals())
  it("a new chat opens at its own address and keeps what was typed", () => {
    const refresh = vi.fn()
    afterSetup("acme", "new", "c1", refresh)
    expect(went).toEqual(["/c/acme/chat/c1"])
    expect([...local]).toEqual([[draftKey({ companyId: "acme", chatId: "c1" }), "half typed"]])
    expect(refresh).not.toHaveBeenCalled()
  })
  it("a chat already there only refreshes", () => {
    const refresh = vi.fn()
    afterSetup("acme", "c1", "c1", refresh)
    expect(refresh).toHaveBeenCalled()
    expect(went).toEqual([])
  })
})
