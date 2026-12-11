// No DOM environment is installed (no jsdom / Testing Library), so the timing is tested as the pure pieces it is made of and the
// markup by static render; the intervals themselves are two setIntervals with cleanups, checked in the browser.
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import type { Step } from "@/lib/chat-engine/types"
import { announcedFor, elapsedSeconds, mmss, phraseIndex, showTimer, THINKING_PHRASES, WorkingLine, wordsFor } from "./working-line"

globalThis.React = React
const step = (o: Partial<Step> = {}): Step => ({ id: "1", kind: "read", title: "Read notes.md", target: "notes.md", status: "running", startedAt: "2026-01-01T00:00:00Z", ...o })
const html = (activity: Parameters<typeof wordsFor>[0], steps: Step[] = []) =>
  renderToStaticMarkup(<WorkingLine activity={activity} steps={steps} startedAt="2026-01-01T00:00:00Z" glyph="A" color="#fff" />)

describe("wordsFor", () => {
  it("says what the running step is doing", () => {
    expect(wordsFor("step", [step({ id: "a", status: "done" }), step({ id: "b", kind: "command", title: "Ran git clone", target: "git clone https://x/y/repo.git" })], 0)).toBe("Cloning repo…")
    expect(wordsFor("step", [step()], 0)).toBe("Reading notes.md…")
  })
  it("falls back to Writing when no step is running", () => {
    expect(wordsFor("step", [step({ status: "done" })], 0)).toBe("Writing…")
    expect(wordsFor("writing", [], 0)).toBe("Writing…")
  })
  it("thinking walks the phrases and wraps", () => {
    expect(wordsFor("thinking", [], 0)).toBe(`${THINKING_PHRASES[0]}…`)
    expect(wordsFor("thinking", [], 1)).not.toBe(wordsFor("thinking", [], 0))
    expect(wordsFor("thinking", [], THINKING_PHRASES.length)).toBe(wordsFor("thinking", [], 0))
  })
  it("waiting says so", () => expect(wordsFor("waiting", [], 0)).toBe("Waiting for you"))
})

describe("time logic", () => {
  it("phraseIndex advances every 3s, wraps, and holds on reduced motion", () => {
    expect(phraseIndex(0, false)).toBe(0)
    expect(phraseIndex(3, false)).toBe(1)
    expect(phraseIndex(18, false)).toBe(0)
    expect(phraseIndex(99, true)).toBe(0)
  })
  it("elapsedSeconds is empty-safe and floors", () => {
    expect(elapsedSeconds("", 0)).toBe(0)
    expect(elapsedSeconds("nope", 5000)).toBe(0)
    expect(elapsedSeconds("2026-01-01T00:00:00Z", Date.parse("2026-01-01T00:01:05.900Z"))).toBe(65)
    expect(elapsedSeconds("2026-01-01T00:00:10Z", Date.parse("2026-01-01T00:00:00Z"))).toBe(0)
  })
  it("the timer shows from 3s", () => {
    expect(showTimer(2)).toBe(false)
    expect(showTimer(3)).toBe(true)
  })
})

describe("timer format", () => {
  it("m:ss", () => {
    expect(mmss(3)).toBe("0:03")
    expect(mmss(65)).toBe("1:05")
  })
})

describe("WorkingLine markup", () => {
  it("shows no timer at first, shimmers, and holds the first phrase (reduced motion starts still)", () => {
    const out = html("thinking")
    expect(out).toContain(`${THINKING_PHRASES[0]}…`)
    expect(out).toContain("data-shimmer")
    expect(out).not.toContain("working-time")
  })
  it("waiting has no shimmer", () => expect(html("waiting")).not.toContain("data-shimmer"))
  it("the status region carries what it is doing in a visually hidden span; the words are aria-hidden", () => {
    const out = html("step", [step()])
    expect(out).toMatch(/role="status"[^>]*><span class="sr-only">Reading notes.md<\/span><span class="working-words"[^>]*aria-hidden/)
  })
  it("offers the chevron only when there are steps, closed", () => {
    expect(html("thinking")).not.toContain("working-chevron")
    const out = html("step", [step()])
    expect(out).toContain('aria-expanded="false"')
    expect(out).not.toContain("chat-step\"")
  })
})

describe("announcedFor", () => {
  it("announces the running step, so each new step is read out", () => {
    expect(announcedFor("step", [step({ id: "a", status: "done" }), step({ id: "b" })])).toBe("Reading notes.md")
  })
  it("otherwise the kind word, with no rotating phrase in it", () => {
    expect(announcedFor("step", [step({ status: "done" })])).toBe("Working")
    expect(announcedFor("thinking", [])).toBe("Thinking")
    expect(announcedFor("waiting", [step()])).toBe("Waiting for you")
  })
  it("is what the status region carries", () => expect(html("step", [step()])).toContain('<span class="sr-only">Reading notes.md</span>'))
})

describe("waiting stills the badge", () => {
  it("the line carries its activity", () => expect(html("waiting")).toContain('data-activity="waiting"'))
  it("the badge stops pulsing while waiting", () => {
    const css = readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")
    expect(css).toMatch(/\.working-line\[data-activity="waiting"\] \.working-badge \{ animation: none; \}/)
  })
})


describe("wordsFor with a subagent", () => {
  const agent = step({ id: "a", kind: "agent", title: "Ran a subagent: X", doing: "Running a subagent: X" } as Partial<Step>)
  const kid = step({ id: "k", parent: "a" })
  it("names the subagent and what it's doing", () => {
    expect(wordsFor("step", [agent, kid], 0)).toBe("Running a subagent: X — Reading notes.md…")
    expect(announcedFor("step", [agent, kid])).toBe("Running a subagent: X — Reading notes.md")
  })
  it("with only the subagent running", () => {
    expect(wordsFor("step", [agent], 0)).toBe("Running a subagent: X…")
  })
})
