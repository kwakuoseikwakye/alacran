import { describe, it, expect } from "vitest"
import { withAttached } from "./attach-button"

describe("withAttached", () => {
  it("adds one line per file after what is in the box", () => {
    expect(withAttached("", ["state/uploads/a.png"])).toBe("Attached: state/uploads/a.png")
    expect(withAttached("What is in this picture?  \n", ["state/uploads/a.png", "state/uploads/b.pdf"])).toBe(
      "What is in this picture?\nAttached: state/uploads/a.png\nAttached: state/uploads/b.pdf"
    )
  })
})
