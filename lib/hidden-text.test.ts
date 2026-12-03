import { describe, it, expect } from "vitest"
import { HIDDEN, hidesText } from "./hidden-text"

describe("hidesText", () => {
  it.each([
    ["a tag character", "a\u{E0041}b"],
    ["a right-to-left override", "a‮b"],
    ["a left-to-right isolate", "a⁦b"],
    ["a zero-width space", "a​b"],
    ["a word joiner", "a⁠b"],
    ["a BOM mid-text", "a﻿b"],
    ["a soft hyphen", "a­b"],
    ["an escape", "a\u001Bb"],
    ["a C1 control", "a\u0085b"],
    ["a line separator", "a b"],
    ["VS1", "a︀b"],
    ["VS17", "a\u{E0100}b"],
    ["a Hangul filler", "aㅤb"],
    ["a run of three zero-width joiners", "a\u200d\u200c\u200db"],
    ["a run of three direction marks", "a\u200e\u200f\u200eb"],
  ])("refuses %s", (_name, s) => expect(hidesText(s)).toBe(true))

  it.each([
    ["tab and newline", "a\tb\nc\r\n"],
    ["Persian with a ZWNJ", "می‌خواهم"],
    ["Devanagari with a ZWJ", "क्‍ष"],
    ["an emoji ZWJ sequence", "👩‍💻"],
    ["an emoji with VS16", "⚠️"],
    ["a keycap", "1️⃣"],
    ["Hebrew with an RLM", "שלום‏ abc"],
    ["a flame heart", "❤\ufe0f\u200d🔥"],
    ["a rainbow flag", "🏳\ufe0f\u200d🌈"],
    ["an eye in a speech bubble", "👁\ufe0f\u200d🗨\ufe0f"],
  ])("lets through %s", (_name, s) => expect(hidesText(s)).toBe(false))
})

// The two rules must not drift: the strict one (names, drafts) refuses every character the prose one refuses.
describe("HIDDEN", () => {
  it("refuses every code point hidesText refuses", () => {
    const missed: string[] = []
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const ch = String.fromCodePoint(cp)
      if (hidesText(ch) && !HIDDEN.test(ch)) missed.push(cp.toString(16))
    }
    expect(missed).toEqual([])
  })

  it.each([["a ZWNJ", "p\u200cdf"], ["an RLM", "\u200fpdf"], ["VS16", "pdf\ufe0f"]])("refuses %s, which hidesText lets through in prose", (_name, s) => {
    expect(HIDDEN.test(s)).toBe(true)
    expect(hidesText(s)).toBe(false)
  })
})
