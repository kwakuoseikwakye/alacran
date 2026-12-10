import { describe, expect, it } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React
import { BrainDump } from "./brain-dump"

// The server render, a browser, Linux: no mic, so the hint must not offer speaking (L4).
describe("the brain dump's hint", () => {
  it("says nothing about speaking where there is no mic", () => {
    expect(renderToStaticMarkup(<BrainDump compact />)).toContain("Type or drop files")
    const full = renderToStaticMarkup(<BrainDump />)
    expect(full).toContain("type or drop documents")
    expect(full).not.toMatch(/speak/i)
  })
})
