import { describe, it, expect } from "vitest"
import { rowSummary } from "./company-credential-row"

describe("rowSummary", () => {
  it("says it comes from this computer so an inherited key is never silent", () => {
    expect(rowSummary("machine")).toBe("Using the one on this computer")
  })

  it("says so when the company has its own", () => {
    expect(rowSummary("company")).toBe("This company has its own")
  })

  it("says so when nothing is set anywhere", () => {
    expect(rowSummary("unset")).toBe("Not connected yet")
  })
})
