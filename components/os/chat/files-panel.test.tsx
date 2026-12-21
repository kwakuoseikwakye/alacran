import { describe, it, expect } from "vitest"
import { relativeTo, withMention } from "./files-panel"

describe("the Files panel's mention", () => {
  it("is the path inside the company folder", () => {
    expect(relativeTo("/real/acme", "/real/acme/notes/plan.md")).toBe("notes/plan.md")
    expect(relativeTo("/real/acme", "/real/acme-old/x.md")).toBe("/real/acme-old/x.md")
  })

  it("adds @path to what is typed, with one space before it and one after", () => {
    expect(withMention("", "notes/plan.md")).toBe("@notes/plan.md ")
    expect(withMention("read", "notes/plan.md")).toBe("read @notes/plan.md ")
    expect(withMention("read ", "notes/plan.md")).toBe("read @notes/plan.md ")
    expect(withMention("read\n", "a.md")).toBe("read\n@a.md ")
  })
})
