import { describe, it, expect, vi } from "vitest"

vi.mock("./file-ops-impl", () => {
  const boom = async () => {
    throw new Error("disk on fire")
  }
  return { createEntryImpl: boom, moveEntryImpl: boom, deleteEntryImpl: boom, listFolderImpl: boom }
})
vi.mock("./save-skill-content-impl", () => ({
  saveSkillContentImpl: async () => {
    throw new Error("disk on fire")
  },
}))

import { createEntry, deleteEntry, listFolder, moveEntry } from "./file-ops"
import { saveSkillContent } from "./save-skill-content"

// AC23: a surprise reaches the person as a sentence, never as Next's redacted digest.
describe("the file and skill server actions never throw", () => {
  it("each file action turns a throw into a sentence", async () => {
    expect(await createEntry("/co", "x.md", "file")).toEqual({ ok: false, message: "disk on fire" })
    expect(await moveEntry("/co/x.md", "y.md")).toEqual({ ok: false, message: "disk on fire" })
    expect(await deleteEntry("/co/x.md")).toEqual({ ok: false, message: "disk on fire" })
    expect(await listFolder("/co")).toEqual({ error: "disk on fire" })
  })

  it("saving a skill turns a throw into a sentence", async () => {
    expect(await saveSkillContent("/co/x.md", "new")).toEqual({ saved: false, message: "disk on fire" })
  })
})
