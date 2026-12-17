import React from "react"
import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { PureMarkdown } from "./pure-markdown"

const html = (src: string) => renderToStaticMarkup(<PureMarkdown src={src} variant="reading" />)

describe("tables in an answer", () => {
  it("draws a table with headings, cells and their emphasis, and keeps the words around it", () => {
    const out = html("Orders:\n| Cafe | Last week |\n| --- | ---: |\n| **Nakazaki** | 0 |\n| Tenma | 27 |\nThat's all.")
    expect(out).toContain("<p><span>Orders:</span></p>")
    expect(out).toMatch(/<thead><tr><th[^>]*><span>Cafe<\/span><\/th><th[^>]*><span>Last week<\/span><\/th><\/tr><\/thead>/)
    expect(out).toContain("<strong>Nakazaki</strong>")
    expect(out.match(/<tr>/g)).toHaveLength(3)
    expect(out).toContain("<p><span>That&#x27;s all.</span></p>")
    expect(out).not.toContain("|")
    expect(out).not.toContain("---")
  })
  it("lines up a column the way its dashes say, so numbers sit on the right", () => {
    const out = html("| A | B |\n|:--|--:|\n| x | 1 |")
    expect(out).toContain('<td style="text-align:right"><span>1</span></td>')
  })
  it("fills a short row, drops what runs past the headings, and reads an escaped or coded pipe as text", () => {
    const out = html("| A | B |\n|---|---|\n| one |\n| a \\| b | `x|y` | extra |")
    expect(out.match(/<td/g)).toHaveLength(4)
    expect(out).toContain("a | b")
    expect(out).toContain("<code>x|y</code>")
    expect(out).not.toContain("extra")
  })
  it("leaves a sentence with a pipe, a half-written table and code alone", () => {
    expect(html("Pick tea | coffee")).toContain("<span>Pick tea | coffee</span>")
    expect(html("| A | B |")).not.toContain("<table")
    expect(html("```\n| A |\n|---|\n```")).not.toContain("<table")
    expect(html("Total\n---")).not.toContain("<table")
  })
  it("never lets a cell become markup", () => {
    expect(html("| A |\n|---|\n| <img src=x> |")).toContain("&lt;img src=x&gt;")
  })
})
