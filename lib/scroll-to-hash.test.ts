import { describe, expect, it, vi } from "vitest"
import { scrollToHash } from "./scroll-to-hash"

const setup = (hash: string, reduce = false) => {
  const scrollIntoView = vi.fn()
  const getElementById = vi.fn((id: string) => (id === "voice" ? { scrollIntoView } : null))
  const win = { location: { hash }, matchMedia: () => ({ matches: reduce }) }
  return { scrollIntoView, getElementById, ok: () => scrollToHash(win, { getElementById }) }
}

describe("scrollToHash", () => {
  it("scrolls the named section to the top, smoothly", () => {
    const s = setup("#voice")
    expect(s.ok()).toBe(true)
    expect(s.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "smooth" })
  })
  it("jumps instead under reduced motion", () => {
    const s = setup("#voice", true)
    s.ok()
    expect(s.scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "auto" })
  })
  it("does nothing with no hash, an unknown id, or a malformed one", () => {
    for (const hash of ["", "#", "#nope", "#%E0%A4%A"]) {
      const s = setup(hash)
      expect(s.ok()).toBe(false)
      expect(s.scrollIntoView).not.toHaveBeenCalled()
    }
  })
})
