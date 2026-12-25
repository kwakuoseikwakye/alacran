import { readFileSync } from "node:fs"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

globalThis.React = React
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", () => ({ default: ({ scroll: _scroll, ...props }: { scroll?: boolean }) => <a {...props} /> }))
vi.mock("@/lib/file-ops", () => ({ listFolder: vi.fn(), readTextFile: vi.fn(), saveTextFile: vi.fn() }))
const advanced = vi.hoisted(() => ({ on: true }))
vi.mock("@/components/advanced-only", () => ({ AdvancedOnly: ({ children }: { children: React.ReactNode }) => (advanced.on ? children : null) }))

import { SideBySide } from "./side-by-side"

const html = (panel: "files" | "skills" | null) => renderToStaticMarkup(<SideBySide companyId="acme" companyRoot="/c/acme" chats={[]} panel={panel} />)
const link = (out: string, word: string) => out.match(new RegExp(`<a[^>]*>(?:(?!</a>).)*${word}</a>`))?.[0] ?? ""

describe("Side by side: the company's files and skills, once for every chat", () => {
  it("has one Files and one Skills button of its own, which open beside the chats", () => {
    advanced.on = true
    expect(link(html(null), "Files")).toContain('href="/c/acme/side-by-side?files=1"')
    expect(link(html(null), "Skills")).toContain('href="/c/acme/side-by-side?skills=1"')
  })

  it("the button of the open one closes it, and the other switches to its own", () => {
    const out = html("files")
    expect(link(out, "Files")).toMatch(/href="\/c\/acme\/side-by-side"[^>]*aria-current="true"/)
    expect(link(out, "Skills")).toContain('href="/c/acme/side-by-side?skills=1"')
  })

  it("Files is an advanced-mode thing here too", () => {
    advanced.on = false
    expect(link(html(null), "Files")).toBe("")
    expect(link(html(null), "Skills")).not.toBe("")
  })

  it("a chat in a pane shows neither button: a file opened there covered the chat, with no way back to it", () => {
    expect(readFileSync("app/globals.css", "utf8")).toContain(":root[data-pane] .composer .composer-skills { display: none; }")
  })
})
