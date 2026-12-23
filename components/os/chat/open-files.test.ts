import { beforeEach, describe, expect, it, vi } from "vitest"

const disk = new Map<string, string>()
const fingerprint = (text: string) => `h:${text}`
const saves: string[] = []
vi.mock("@/lib/file-ops", () => ({
  readTextFile: async (path: string) =>
    disk.has(path) ? { ok: true, content: disk.get(path)!, base: fingerprint(disk.get(path)!), rel: `notes/${path.split("/").pop()}` } : { ok: false, message: "That file isn't inside a company Alacrán manages." },
  saveTextFile: async (path: string, content: string, base: string) => {
    if (fingerprint(disk.get(path) ?? "") !== base) return { ok: false, message: "This file changed since you opened it, so nothing was saved.", changed: true }
    disk.set(path, content)
    saves.push(content)
    return { ok: true, message: "Saved", base: fingerprint(content) }
  },
}))

import { closeTab, editTab, GONE, isDirty, loadTab, openFilesOf, openTab, refreshTab, resetOpenFiles, saveTab, showTab } from "./open-files"

const ROOT = "/c"
const A = "/c/notes/a.md"
const B = "/c/notes/b.md"
const tab = (path: string) => openFilesOf(ROOT).files.find((f) => f.path === path)!

beforeEach(() => {
  resetOpenFiles()
  disk.clear()
  saves.length = 0
  disk.set(A, "one")
  disk.set(B, "bee")
})

describe("files open as tabs above the chat", () => {
  it("opens a file as a tab, shows it, and reads its text", async () => {
    await openTab(ROOT, A, "a.md")
    expect(openFilesOf(ROOT).active).toBe(A)
    expect(tab(A)).toMatchObject({ status: "ready", text: "one", rel: "notes/a.md" })
    expect(isDirty(tab(A))).toBe(false)
  })

  it("opening a file that is already open shows it and keeps what was typed", async () => {
    await openTab(ROOT, A, "a.md")
    editTab(ROOT, A, "one, edited")
    showTab(ROOT, null)
    await openTab(ROOT, A, "a.md")
    expect(openFilesOf(ROOT).files).toHaveLength(1)
    expect(openFilesOf(ROOT).active).toBe(A)
    expect(tab(A).text).toBe("one, edited")
  })

  it("saves what was typed, and the tab is clean again", async () => {
    await openTab(ROOT, A, "a.md")
    editTab(ROOT, A, "two")
    expect(isDirty(tab(A))).toBe(true)
    await saveTab(ROOT, A)
    expect(disk.get(A)).toBe("two")
    expect(tab(A)).toMatchObject({ saved: "two", justSaved: true, saving: false })
    expect(isDirty(tab(A))).toBe(false)
    // Nothing changed, so a second save sends nothing.
    await saveTab(ROOT, A)
    expect(saves).toEqual(["two"])
  })

  it("a save refused because the file changed keeps the typed text and marks the tab", async () => {
    await openTab(ROOT, A, "a.md")
    editTab(ROOT, A, "mine")
    disk.set(A, "the assistant's")
    await saveTab(ROOT, A)
    expect(disk.get(A)).toBe("the assistant's")
    expect(tab(A)).toMatchObject({ text: "mine", stale: true, problem: expect.stringContaining("changed since you opened it") })
    // Loading the new version is the person's choice, and then a save goes through.
    await loadTab(ROOT, A)
    expect(tab(A)).toMatchObject({ text: "the assistant's", stale: false, problem: undefined })
  })

  it("a clean tab follows the file on disk; a tab with unsaved text is left alone and marked", async () => {
    await openTab(ROOT, A, "a.md")
    disk.set(A, "written by the assistant")
    await refreshTab(ROOT, A)
    expect(tab(A)).toMatchObject({ text: "written by the assistant", saved: "written by the assistant" })

    editTab(ROOT, A, "my draft")
    disk.set(A, "changed again")
    await refreshTab(ROOT, A)
    expect(tab(A)).toMatchObject({ text: "my draft", stale: true })
  })

  it("a file deleted while open keeps its text and says so", async () => {
    await openTab(ROOT, A, "a.md")
    disk.delete(A)
    await refreshTab(ROOT, A)
    expect(tab(A)).toMatchObject({ text: "one", problem: GONE })
  })

  it("a file that can't be opened is a tab that says why", async () => {
    await openTab(ROOT, "/elsewhere/x.md", "x.md")
    expect(tab("/elsewhere/x.md")).toMatchObject({ status: "failed", problem: expect.stringContaining("isn't inside a company") })
  })

  it("closing the shown tab shows the one beside it, then the chat", async () => {
    await openTab(ROOT, A, "a.md")
    await openTab(ROOT, B, "b.md")
    closeTab(ROOT, B)
    expect(openFilesOf(ROOT).active).toBe(A)
    closeTab(ROOT, A)
    expect(openFilesOf(ROOT)).toEqual({ files: [], active: null })
  })

  it("each company has its own tabs", async () => {
    await openTab(ROOT, A, "a.md")
    expect(openFilesOf("/other").files).toEqual([])
  })
})
