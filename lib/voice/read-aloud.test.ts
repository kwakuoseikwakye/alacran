import { describe, it, expect } from "vitest"
import { effectiveReadAloud } from "./read-aloud"

describe("effectiveReadAloud", () => {
  it.each([
    [undefined, true, true],
    [undefined, false, false],
    [true, false, true],
    [false, true, false],
  ])("bot %s, preferences %s -> %s", (own, prefs, want) => {
    expect(effectiveReadAloud({ voice: { readAloud: own } }, { readAloud: prefs })).toBe(want)
  })
})
