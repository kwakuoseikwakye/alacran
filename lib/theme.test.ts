import { describe, it, expect } from "vitest"
import { THEME_INIT_SCRIPT } from "./theme"

describe("lib/theme", () => {
  it("tells the Mac shell dark, whatever macOS is set to, and is harmless outside it", () => {
    const told: string[] = []
    new Function("window", THEME_INIT_SCRIPT)({ alacran: { appearance: { set: (c: string) => told.push(c) } } })
    expect(told).toEqual(["dark"])
    expect(() => new Function("window", THEME_INIT_SCRIPT)({})).not.toThrow()
  })
})
