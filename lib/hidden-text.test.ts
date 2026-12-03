import { describe, it, expect } from "vitest"
import { hidesText } from "./hidden-text"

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
  ])("refuses %s", (_name, s) => expect(hidesText(s)).toBe(true))

  it.each([
    ["tab and newline", "a\tb\nc\r\n"],
    ["Persian with a ZWNJ", "می‌خواهم"],
    ["Devanagari with a ZWJ", "क्‍ष"],
    ["an emoji ZWJ sequence", "👩‍💻"],
    ["an emoji with VS16", "⚠️"],
    ["a keycap", "1️⃣"],
    ["Hebrew with an RLM", "שלום‏ abc"],
  ])("lets through %s", (_name, s) => expect(hidesText(s)).toBe(false))
})
