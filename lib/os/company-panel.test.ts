import { describe, expect, it } from "vitest"
import { openPanel, panelQuery } from "./company-panel"

const q = (s: string) => new URLSearchParams(s)

describe("the company's drawer, from one chat to the next", () => {
  it("an open Files or Skills is what the next address takes over, and nothing else", () => {
    expect(panelQuery(q("?draft=x&skills=1"))).toBe("?skills=1")
    expect(panelQuery(q("?files=1&waiting=1"))).toBe("?files=1")
    expect(panelQuery(q("?waiting=1"))).toBe("")
    expect(panelQuery(q("?skills=yes"))).toBe("")
    expect(panelQuery(q(""))).toBe("")
  })

  it("only one is open at a time: Skills wins", () => {
    expect(openPanel(q("files=1&skills=1"))).toBe("skills")
    expect(panelQuery(q("files=1&skills=1"))).toBe("?skills=1")
  })
})
