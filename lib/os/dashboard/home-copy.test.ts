import { describe, it, expect } from "vitest"
import { greetingFor } from "./home-copy"

describe("Home copy", () => {
  it("greets by the hour instead of always saying morning", () => {
    expect(greetingFor(8)).toBe("Good morning.")
    expect(greetingFor(12)).toBe("Good afternoon.")
    expect(greetingFor(23)).toBe("Good evening.")
    expect(greetingFor(2)).toBe("Good evening.")
  })

})
