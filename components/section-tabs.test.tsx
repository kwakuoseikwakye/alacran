import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SectionTabs } from "./section-tabs"
;(globalThis as { React?: typeof React }).React = React

describe("SectionTabs group headings", () => {
  it("shows a heading once per run of the same group", () => {
    const html = renderToStaticMarkup(
      <SectionTabs className="x" items={[
        { id: "a", label: "A", group: "You" },
        { id: "b", label: "B", group: "You" },
        { id: "c", label: "C", group: "App" },
      ]} />
    )
    expect(html.match(/section-tabs-group/g)).toHaveLength(2)
    expect(html.indexOf(">You<")).toBeLessThan(html.indexOf(">A<"))
    expect(html.indexOf(">App<")).toBeGreaterThan(html.indexOf(">B<"))
  })
  it("renders no heading for tabs without a group", () => {
    const html = renderToStaticMarkup(<SectionTabs className="x" items={[{ id: "a", label: "A" }]} />)
    expect(html).not.toContain("section-tabs-group")
  })
})
