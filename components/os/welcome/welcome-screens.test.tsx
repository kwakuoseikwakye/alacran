import { describe, it, expect } from "vitest"
import * as screens from "./welcome-screens"

// One assistant: the first run has no bot to name and no bot template gallery.
describe("welcome screens", () => {
  it("are the agents and company screens only", () => {
    expect(Object.keys(screens).sort()).toEqual(["AgentsScreen", "CompanyScreen"])
  })
})
