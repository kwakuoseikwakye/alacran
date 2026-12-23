import { beforeEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"

const files: Record<string, { content: string; readOnly?: string }> = {}
vi.mock("@/lib/file-ops", () => ({
  listFolder: async () => ({ entries: [] }),
  readTextFile: async (path: string) =>
    files[path] ? { ok: true, content: files[path].content, base: "b", rel: path.replace("/c/", ""), readOnly: files[path].readOnly } : { ok: false, message: "This file holds keys, so it doesn't open here." },
  saveTextFile: async () => ({ ok: true, message: "Saved", base: "b2" }),
}))
globalThis.React = React
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {} }) }))

import { FileTabs, statusOf } from "./file-tabs"
import { editTab, openTab, resetOpenFiles, showTab, type OpenFile } from "./open-files"

const html = () => renderToStaticMarkup(<FileTabs companyRoot="/c" chatId="chat-1" chatName="Launch plan" />)

beforeEach(() => {
  resetOpenFiles()
  for (const key of Object.keys(files)) delete files[key]
  files["/c/notes/plan.md"] = { content: "# Plan\n" }
})

describe("FileTabs", () => {
  it("shows nothing until a file is opened", () => {
    expect(html()).toBe("")
  })

  it("an opened file is a tab beside the chat's, with its text in an editor and Save off until something changes", async () => {
    await openTab("/c", "/c/notes/plan.md", "plan.md")
    const out = html()
    expect(out).toContain("Launch plan")
    expect(out).toContain('aria-label="Close plan.md"')
    expect(out).toMatch(/<textarea[^>]*aria-label="Contents of notes\/plan.md"[^>]*># Plan\n<\/textarea>/)
    expect(out).toMatch(/<button[^>]*file-editor-save[^>]*disabled=""[^>]*>Save<\/button>/)
    expect(out).toContain("Mention in chat")
    // The editor in the page is what hides the chat under it.
    expect(out).toContain('class="file-editor"')
    expect(out).toMatch(/data-current=""[^>]*><button[^>]*aria-current="page"[^>]*title="notes\/plan.md"/)
  })

  it("typed text marks the tab as unsaved and turns Save on", async () => {
    await openTab("/c", "/c/notes/plan.md", "plan.md")
    editTab("/c", "/c/notes/plan.md", "# Plan, edited\n")
    const out = html()
    expect(out).toContain('aria-label="unsaved changes"')
    expect(out).toContain("Unsaved changes")
    expect(out).not.toMatch(/file-editor-save[^>]*disabled/)
  })

  it("back on the chat's tab the file stays open as a tab and no editor shows", async () => {
    await openTab("/c", "/c/notes/plan.md", "plan.md")
    showTab("/c", null)
    const out = html()
    expect(out).toContain("plan.md")
    expect(out).not.toContain("<textarea")
    expect(out).not.toContain("file-editor")
  })

  it("a file that can't be saved here says why when it opens, with no Save and a read-only editor", async () => {
    files["/c/.agents/skills/loose.md"] = { content: "x", readOnly: "Only files inside one of this company's skills can be changed here." }
    await openTab("/c", "/c/.agents/skills/loose.md", "loose.md")
    const out = html()
    expect(out).toContain("Only files inside one of this company&#x27;s skills can be changed here.")
    expect(out).toMatch(/<textarea[^>]*readOnly=""/)
    expect(out).not.toContain("file-editor-save")
  })

  it("a file that can't be opened is a tab that says why", async () => {
    await openTab("/c", "/c/.env", ".env")
    const out = html()
    expect(out).toContain("This file holds keys, so it doesn&#x27;t open here.")
    expect(out).not.toContain("<textarea")
  })

  it("the bar's status follows the file", () => {
    const file: OpenFile = { path: "/c/a", name: "a", rel: "a", status: "ready", text: "x", saved: "x", base: "b" }
    expect(statusOf(file)).toBe("")
    expect(statusOf({ ...file, text: "y" })).toBe("Unsaved changes")
    expect(statusOf({ ...file, text: "y", saving: true })).toBe("Saving…")
    expect(statusOf({ ...file, justSaved: true })).toBe("Saved")
  })
})
