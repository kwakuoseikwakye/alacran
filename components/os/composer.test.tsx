import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React
import { applyPick, Composer, COMPOSER_MAX_H, composerHeight, composerKeyAction, rankMatches, triggerAt } from "./composer"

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

  it("draws the agent picker in the box, after the words and before the level pill", () => {
    const html = renderToStaticMarkup(React.createElement(Composer, props({ picker: React.createElement("i", null, "PICK"), level: React.createElement("b", null, "LEVEL") })))
    expect(html).toMatch(/<textarea[^>]*><\/textarea><span class="composer-picker"><i>PICK<\/i><\/span><b>LEVEL<\/b>/)
    expect(renderToStaticMarkup(React.createElement(Composer, props()))).not.toContain("composer-picker")
  })

  it("grows with what you type, up to a cap", () => {
    expect(composerHeight(32)).toBe(32)
    expect(composerHeight(90)).toBe(90)
    expect(composerHeight(900)).toBe(COMPOSER_MAX_H)
  })

  it("keeps its grown height in the chat column, so its last lines never draw below it", () => {
    // Shrinkable (the flex default), a grown box was squeezed by the log above it
    // and its newest lines fell outside its border. Its cap also follows short windows.
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8")
    expect(css).toMatch(/\.home-chat > \.composer \{ flex: none; \}/)
    expect(css).toContain(`max-height: min(${COMPOSER_MAX_H}px, 30dvh)`)
  })

  it("keeps an empty box one line, so a narrow one never shows its scrollbar", () => {
    // A wrapped placeholder counts toward the box's height: at phone width, beside the approvals pill, the
    // empty box overflowed and drew its scrollbar.
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8")
    expect(css).toMatch(/\.composer textarea::placeholder \{[^}]*white-space: nowrap/)
  })

  it("puts the team toggle just before the Skills button", () => {
    const html = renderToStaticMarkup(
      React.createElement(Composer, props({ level: React.createElement("i", { id: "level" }), team: React.createElement("i", { id: "team" }), skills: React.createElement("i", { id: "skills" }) }))
    )
    expect(html.indexOf('id="level"')).toBeLessThan(html.indexOf('id="team"'))
    expect(html.indexOf('id="team"')).toBeLessThan(html.indexOf('id="skills"'))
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

describe("@ and / in the box", () => {
  it("opens / only at the very start, and @ at the start of any word", () => {
    expect(triggerAt("/dig", 4)).toEqual({ kind: "command", start: 0, query: "dig" })
    expect(triggerAt("/", 1)).toEqual({ kind: "command", start: 0, query: "" })
    expect(triggerAt("see /dig", 8)).toBeNull()
    expect(triggerAt("/digest now", 11)).toBeNull()
    expect(triggerAt("compare @no", 11)).toEqual({ kind: "file", start: 8, query: "no" })
    expect(triggerAt("(@no", 4)).toEqual({ kind: "file", start: 1, query: "no" })
    expect(triggerAt("ama@exa", 7)).toBeNull()
    // The caret decides: an @ word earlier in the text is not being typed.
    expect(triggerAt("@notes/a.md and more", 20)).toBeNull()
  })

  it("ranks names (or a file's own name) that start with what was typed first", () => {
    const files = ["docs/plan.md", "notes/plan.md", "planning/x.md", "notes/explanation.md"]
    expect(rankMatches(files, "plan", (f) => f)).toEqual(["docs/plan.md", "notes/plan.md", "planning/x.md", "notes/explanation.md"])
    expect(rankMatches(files, "", (f) => f, 2)).toEqual(["docs/plan.md", "notes/plan.md"])
    expect(rankMatches(files, "zzz", (f) => f)).toEqual([])
  })

  it("puts the pick where the trigger was, with one space after it", () => {
    expect(applyPick("/dig", { kind: "command", start: 0, query: "dig" }, 4, "/digest")).toEqual({ value: "/digest ", caret: 8 })
    expect(applyPick("compare @no with x", { kind: "file", start: 8, query: "no" }, 11, "@notes/plan.md")).toEqual({ value: "compare @notes/plan.md with x", caret: 23 })
    // Picking mid-word replaces the whole word, not just the part before the caret.
    expect(applyPick("@noXYZ", { kind: "file", start: 0, query: "no" }, 3, "@notes.md")).toEqual({ value: "@notes.md ", caret: 10 })
  })

  it("says the box suggests when it does, and nothing otherwise", () => {
    expect(renderToStaticMarkup(React.createElement(Composer, props({ suggest: async () => ({ files: [], commands: [] }) })))).toContain('aria-autocomplete="list"')
    expect(renderToStaticMarkup(React.createElement(Composer, props()))).not.toContain("aria-autocomplete")
  })
})
