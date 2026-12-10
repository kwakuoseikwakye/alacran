import { describe, it, expect } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React
import { Composer, COMPOSER_MAX_H, composerHeight, composerKeyAction } from "./composer"

const props = (over: Partial<React.ComponentProps<typeof Composer>> = {}) => ({
  value: "",
  onChange: () => {},
  onSend: () => {},
  onStop: () => {},
  busy: false,
  placeholder: "Message Acme…",
  label: "Message Acme",
  ...over,
})

describe("Composer", () => {
  it("is one growing text box and a send button that waits for words", () => {
    const html = renderToStaticMarkup(React.createElement(Composer, props()))
    expect(html).toContain("<textarea")
    expect(html).toContain('placeholder="Message Acme…"')
    expect(html).toContain('aria-label="Message Acme"')
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled/)
  })

  it("grows with what you type, up to a cap", () => {
    expect(composerHeight(32)).toBe(32)
    expect(composerHeight(90)).toBe(90)
    expect(composerHeight(900)).toBe(COMPOSER_MAX_H)
  })

  it("is Stop while an answer is being written (AC24)", () => {
    const html = renderToStaticMarkup(React.createElement(Composer, props({ busy: true, value: "next question" })))
    expect(html).toContain('aria-label="Stop the answer"')
    expect(html).not.toContain('type="submit"')
  })
})

describe("composerKeyAction (AC24, AC39)", () => {
  const key = (k: string, over: Partial<{ shiftKey: boolean; isComposing: boolean; keyCode: number }> = {}) => ({ key: k, shiftKey: false, isComposing: false, keyCode: 13, ...over })

  it("Enter sends, Shift+Enter is a new line, and an input-method Enter is not a send", () => {
    expect(composerKeyAction(key("Enter"), false)).toBe("send")
    expect(composerKeyAction(key("Enter", { shiftKey: true }), false)).toBeNull()
    expect(composerKeyAction(key("Enter", { isComposing: true }), false)).toBeNull()
    expect(composerKeyAction(key("Enter", { keyCode: 229 }), false)).toBeNull()
  })

  it("Escape stops an answer being written; nothing sends while one is", () => {
    expect(composerKeyAction(key("Escape", { keyCode: 27 }), true)).toBe("stop")
    expect(composerKeyAction(key("Escape", { keyCode: 27 }), false)).toBeNull()
    expect(composerKeyAction(key("Enter"), true)).toBeNull()
    expect(composerKeyAction(key("a", { keyCode: 65 }), false)).toBeNull()
  })
})
