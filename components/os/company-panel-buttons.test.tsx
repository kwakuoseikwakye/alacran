import { readFileSync } from "node:fs"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

globalThis.React = React
const at = vi.hoisted(() => ({ pathname: "", search: "", advanced: true }))
vi.mock("next/navigation", () => ({ usePathname: () => at.pathname, useSearchParams: () => new URLSearchParams(at.search) }))
vi.mock("next/link", () => ({ default: ({ scroll: _scroll, ...props }: { scroll?: boolean }) => <a {...props} /> }))
vi.mock("@/components/advanced-only", () => ({ AdvancedOnly: ({ children }: { children: React.ReactNode }) => (at.advanced ? children : null) }))

import { CompanyPanelButtons } from "./company-panel-buttons"

const CHAT = "/c/acme/chat/00000000-0000-4000-8000-000000000001"
const html = (pathname: string, search = "", advanced = true) => {
  Object.assign(at, { pathname, search, advanced })
  return renderToStaticMarkup(<CompanyPanelButtons />)
}
const link = (out: string, label: string) => out.match(new RegExp(`<a[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? ""

// Owner, 2026-12-25: "features dont belong to the chat alone such as the skills and … file dir", then "move them".
describe("Files and Skills in the toolbar", () => {
  it.each([CHAT, "/c/acme/chat/new", "/c/acme/side-by-side"])("%s has one of each, opening beside what is on screen", (path) => {
    expect(link(html(path), "Files")).toContain(`href="${path}?files=1"`)
    expect(link(html(path), "Skills")).toContain(`href="${path}?skills=1"`)
  })

  it("the button of the open one closes it, and the other switches to its own", () => {
    const out = html(CHAT, "files=1&waiting=1")
    expect(link(out, "Files")).toContain(`href="${CHAT}"`)
    expect(link(out, "Files")).toContain('aria-current="true"')
    expect(link(out, "Skills")).toContain(`href="${CHAT}?skills=1"`)
    expect(link(out, "Skills")).not.toContain("aria-current")
  })

  it("Files is an advanced-mode thing; Skills is not", () => {
    expect(link(html(CHAT, "", false), "Files")).toBe("")
    expect(link(html(CHAT, "", false), "Skills")).not.toBe("")
  })

  it("no other page has them", () => {
    for (const path of ["/", "/c/acme", "/c/acme/chat", "/c/acme/records", "/system/connectors"]) expect(html(path), path).toBe("")
  })

  // A frame of Side by side is the chat page without its toolbar: a file opened there covered the chat, with no way back.
  it("a chat in a pane shows neither, since it has no toolbar", () => {
    expect(readFileSync("app/globals.css", "utf8")).toMatch(/:root\[data-pane\][^{}]*\.app-toolbar[^{}]*\{[^}]*display: none/)
  })
})
