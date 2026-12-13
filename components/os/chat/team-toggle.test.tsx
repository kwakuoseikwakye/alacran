import { describe, it, expect } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { TEAM_LABEL, TeamToggle } from "./team-toggle"

describe("TeamToggle", () => {
  it("aria-pressed follows on, and its accessible name is TEAM_LABEL", () => {
    expect(TEAM_LABEL).toBe("Build with a team")
    const off = renderToStaticMarkup(<TeamToggle on={false} onChange={() => {}} />)
    const on = renderToStaticMarkup(<TeamToggle on onChange={() => {}} />)
    expect(off).toContain('aria-pressed="false"')
    expect(on).toContain('aria-pressed="true"')
    expect(on).toContain(`aria-label="${TEAM_LABEL}"`)
  })
})
