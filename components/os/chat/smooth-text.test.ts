import { describe, expect, it } from "vitest"
import { nextReveal } from "./smooth-text"

describe("nextReveal", () => {
  it("shows one whole word at a time when close behind", () => {
    const text = "Hello there friend"
    expect(nextReveal(text, 0)).toBe(5)
    expect(nextReveal(text, 5)).toBe(11)
    expect(nextReveal(text, 11)).toBe(text.length)
  })

  it("never cuts a word, and shows a trailing partial word as it arrived", () => {
    expect(nextReveal("Hel", 0)).toBe(3)
    expect(nextReveal("one   ", 3)).toBe(6)
  })

  it("is done when caught up, or past the end", () => {
    expect(nextReveal("abc", 3)).toBe(3)
    expect(nextReveal("abc", 9)).toBe(3)
  })

  it("moves several words at once when far behind", () => {
    const text = "word ".repeat(200)
    expect(nextReveal(text, 0)).toBeGreaterThan(5 * 4)
  })
})
