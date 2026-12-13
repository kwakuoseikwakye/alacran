import { describe, it, expect } from "vitest"
import { sentAt } from "./sent-at"

const now = new Date(2026, 11, 13, 18, 0)
const at = (...p: [number, number, number, number, number]) => new Date(...p).toISOString()

describe("sentAt", () => {
  it("shows the time for today, the date and time before, and the year once it isn't this one", () => {
    expect(sentAt(at(2026, 11, 13, 9, 41), now, "en-US")).toBe("9:41 AM")
    expect(sentAt(at(2026, 11, 12, 21, 5), now, "en-US")).toBe("Dec 12, 9:05 PM")
    expect(sentAt(at(2025, 0, 2, 7, 0), now, "en-US")).toBe("Jan 2, 2025, 7:00 AM")
  })
  it("is empty for a stamp that doesn't parse", () => expect(sentAt("nope", now, "en-US")).toBe(""))
})
