import { describe, it, expect } from "vitest"
import { SPEAKABLE_MAX, SPEAKABLE_MORE, speakableText } from "./speakable-text"

describe("speakableText", () => {
  it("replaces code blocks and inline code with (code)", () => {
    const out = speakableText("Run this:\n\n```bash\nnpm install\nrm -rf x\n```\n\nThen `npm test` again.")
    expect(out).toContain("(code)")
    expect(out).not.toMatch(/npm|rm -rf|`/)
    expect(out).toContain("Then (code) again.")
  })

  it("reads a link as its label", () => {
    expect(speakableText("See [the docs](https://example.com/x) for more.")).toBe("See the docs for more.")
  })

  it("reads a bare URL as (link)", () => {
    expect(speakableText("Go to https://example.com/a?b=1 now, or <https://x.y>. See https://a.b/c.")).toBe("Go to (link) now, or (link). See (link).")
  })

  it("removes markdown marks", () => {
    const out = speakableText("# Plan\n\n- **Bold** step\n- _soft_ step\n\n> quoted ~~old~~")
    expect(out).toBe("Plan\n\nBold step\nsoft step\n\nquoted old")
  })

  it("leaves snake_case words alone", () => {
    expect(speakableText("Use model_id here.")).toBe("Use model_id here.")
  })

  it("caps a long reply with the closing line", () => {
    const out = speakableText("word ".repeat(2000))
    expect(out.length).toBeLessThanOrEqual(SPEAKABLE_MAX)
    expect(out.endsWith(SPEAKABLE_MORE)).toBe(true)
    expect(out).not.toContain("  ")
  })

  it("a short reply is not capped", () => {
    expect(speakableText("Hello there.")).toBe("Hello there.")
  })
})
