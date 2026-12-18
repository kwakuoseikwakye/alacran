import React from "react"
import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { PureMarkdown } from "./pure-markdown"
import { ChatCompanyContext } from "./chat/chat-media"
;(globalThis as { React?: typeof React }).React = React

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

describe("links in an answer", () => {
  it("makes a written link and a bare web address clickable, opening outside the app", () => {
    const out = html("See [the docs](https://example.com/a?b=1) or https://example.org/x.")
    expect(out).toContain('<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">the docs</a>')
    expect(out).toContain('<a href="https://example.org/x" target="_blank" rel="noopener noreferrer">https://example.org/x</a>')
    expect(out).toContain("<span>.</span>")
  })
  it("never links anything but a web or mail address, so a script link stays text", () => {
    const out = html("[click](javascript:alert(1)) and [mail](mailto:a@b.co)")
    expect(out).not.toContain('href="javascript')
    expect(out).toContain("[click](javascript:alert(1))")
    expect(out).toContain('<a href="mailto:a@b.co"')
  })
  it("keeps bold and code working beside a link", () => {
    const out = html("**Bold** [x](https://a.co) `code`")
    expect(out).toContain("<strong>Bold</strong>")
    expect(out).toContain("<code>code</code>")
    expect(out).toContain('href="https://a.co"')
  })
})

describe("nested lists in an answer", () => {
  it("puts an indented item inside the item above it", () => {
    const out = html("- Fruit\n  - Apple\n  - Pear\n- Veg")
    expect(out).toBe('<div class="chat-md"><ul><li><span>Fruit</span><ul><li><span>Apple</span></li><li><span>Pear</span></li></ul></li><li><span>Veg</span></li></ul></div>')
  })
  it("nests a bullet list under a numbered step, three levels deep", () => {
    const out = html("1. Step\n   - a\n     - deep\n2. Next")
    expect(out).toBe('<div class="chat-md"><ol start="1"><li><span>Step</span><ul><li><span>a</span><ul><li><span>deep</span></li></ul></li></ul></li><li><span>Next</span></li></ol></div>')
  })
})

describe("pictures and videos in an answer", () => {
  const inChat = (src: string) =>
    renderToStaticMarkup(
      <ChatCompanyContext.Provider value="co">
        <PureMarkdown src={src} variant="reading" />
      </ChatCompanyContext.Provider>
    )

  it("shows a picture from inside the company, from the company's own picture address", () => {
    const out = inChat("Here it is: ![the logo](state/uploads/logo.png)")
    expect(out).toContain('src="/api/chat/co/picture?path=state%2Fuploads%2Flogo.png"')
    expect(out).toContain('alt="the logo"')
  })

  it("keeps a company picture as its path outside a chat", () => {
    expect(html("![x](state/uploads/logo.png)")).toContain("<code>state/uploads/logo.png</code>")
  })

  it("never loads web media until a click: a button naming the site, and no src at all", () => {
    for (const src of ["![cat](https://example.com/cat.png)", "See https://youtu.be/dQw4w9WgXcQ", "[the clip](https://cdn.example.com/v.mp4)"]) {
      const out = inChat(src)
      expect(out, src).toMatch(/<button[^>]*class="chat-media-ask"[^>]*>(Show picture|Play video) from (example\.com|youtu\.be|cdn\.example\.com)<\/button>/)
      expect(out, src).not.toMatch(/<(img|video|iframe)\b/)
    }
  })

  it("keeps a link to a video as a link, with the button beside it", () => {
    const out = inChat("[the clip](https://cdn.example.com/v.mp4)")
    expect(out).toContain('<a href="https://cdn.example.com/v.mp4" target="_blank" rel="noopener noreferrer">the clip</a>')
  })

  it("leaves a picture that is neither the company's nor the web's as text", () => {
    expect(inChat("![x](/etc/passwd.png)")).toContain("![x](/etc/passwd.png)")
    expect(inChat("![x](javascript:alert(1))")).not.toMatch(/<(img|a)\b/)
  })
})
