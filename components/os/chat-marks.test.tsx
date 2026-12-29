import { describe, it, expect } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { chatsLabel, companyLine, SignalMark } from "./chat-marks"

describe("the marks beside a chat's name", () => {
  it("say what they mean in words too: three dots and a red dot are only shapes", () => {
    const working = renderToStaticMarkup(<SignalMark signal="working" />)
    expect(working).toContain("(working)")
    expect(working.match(/<i>/g)).toHaveLength(3)
    expect(renderToStaticMarkup(<SignalMark signal="asking" />)).toContain("(asking you something)")
  })
  it("a chat that is doing neither has none", () => {
    expect(renderToStaticMarkup(<SignalMark signal={undefined} />)).toBe("")
  })
})

describe("a company's chats in one line", () => {
  const signals = { a: "working", b: "asking", c: "working" } as const
  it("the one Chat row in the icon rail says both", () => {
    expect(chatsLabel(signals)).toBe("1 chat needs you, 2 chats working")
    expect(chatsLabel({ a: "working" })).toBe("1 chat working")
    expect(chatsLabel({})).toBe("")
  })
  it("the company card says the one thing that matters most", () => {
    expect(companyLine(signals, 4)).toEqual({ signal: "asking", words: "1 chat needs you" })
    expect(companyLine({ a: "asking", b: "asking" }, 0)).toEqual({ signal: "asking", words: "2 chats need you" })
    expect(companyLine({ a: "working" }, 4)).toEqual({ signal: "asking", words: "4 waiting for your OK" })
    expect(companyLine({ a: "working" }, 0)).toEqual({ signal: "working", words: "1 chat working" })
    expect(companyLine({}, 0)).toBeNull()
  })
})
