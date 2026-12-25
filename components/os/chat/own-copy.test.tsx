import { describe, it, expect, vi } from "vitest"
import React from "react"
import { readFileSync } from "node:fs"
import path from "node:path"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }))

import { OwnCopyBarView, OwnCopyButton, type OwnCopyBarViewProps } from "./own-copy"

const html = (over: Partial<OwnCopyBarViewProps> = {}) =>
  renderToStaticMarkup(<OwnCopyBarView companyName="Acme" view={null} diffs={{}} notice="" busy={false} onOpen={() => {}} onKeep={() => {}} onDiscard={() => {}} {...over} />)
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ")
const buttons = (s: string) => [...s.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])

describe("the bar of a chat that works in its own copy", () => {
  it("with changes: how many, that the company is untouched until Keep, each file, Keep and Discard", () => {
    const out = html({ view: { ok: true, files: [{ status: "M", path: "notes.md" }, { status: "A", path: "new.md" }], ignored: ["state/"] } })
    expect(text(out)).toContain("2 files changed")
    expect(text(out)).toContain("Acme stays as it is until you press Keep")
    expect(text(out)).toContain("notes.md")
    expect(text(out)).toContain("New: new.md")
    expect(text(out)).toContain("state/")
    expect(buttons(out)).toEqual(["Keep", "Discard…"])
  })
  it("with none: nothing to keep, and a way back that needs no warning", () => {
    const out = html({ view: { ok: true, files: [], ignored: [] } })
    expect(text(out)).toContain("Nothing changed in it yet")
    expect(buttons(out)).toEqual(["Stop using a copy"])
  })
  it("a copy that can't be read says so and can still be left", () => {
    const out = html({ view: { ok: false, message: "Couldn't read this chat's own copy." } })
    expect(text(out)).toContain("Couldn't read this chat's own copy.")
    expect(buttons(out)).toEqual(["Stop using a copy"])
  })
  it("while it is being read there is nothing to press", () => expect(buttons(html())).toEqual([]))
})

describe("starting one", () => {
  it("is an advanced control: nothing before advanced mode is known", () => expect(renderToStaticMarkup(<OwnCopyButton companyId="acme" companyName="Acme" chatId="new" has={false} />)).toBe(""))
  it("the bar shows whenever a chat has a copy, in both modes", () => {
    const page = readFileSync(path.join(process.cwd(), "app/c/[companyId]/chat/[chatId]/page.tsx"), "utf8")
    expect(page).toContain("<OwnCopyBar")
    expect(readFileSync(path.join(process.cwd(), "components/os/chat/own-copy.tsx"), "utf8").match(/useAdvancedMode\(\)/g)).toHaveLength(1)
  })
})
