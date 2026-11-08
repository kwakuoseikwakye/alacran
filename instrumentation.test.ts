import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// 1.0 removed the unattended session-note writer: the startup ticker must not
// resume conversations (it spent the user's AI usage) or touch the data files
// that writer used. Those files stay on disk, untouched.
describe("instrumentation", () => {
  const src = readFileSync("instrumentation.ts", "utf8")
  it("does not run or reference the background session-note writer", () => {
    for (const s of ["catchUpSessionNotes", "auto-session-note", "session-notes.json", "session-note-status", "noted-conversations"]) {
      expect(src).not.toContain(s)
    }
  })
  it("keeps the other tick jobs", () => {
    for (const s of ["runDueSchedulesImpl", "runDueChatSends", "syncAllSharedKnowledge"]) expect(src).toContain(s)
  })
})
