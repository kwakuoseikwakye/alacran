import { describe, it, expect, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement("a", { href }, children) }))

import { DictationButton, DictationButtonView, appendDictation, nextDraft, pressDictation, type Session } from "./dictation-button"
import { dictationMessage } from "@/lib/voice/dictation-messages"
import { Composer } from "@/components/os/composer"
import type { DesktopDictation } from "@/lib/desktop-dictation"

const FN = "Dictation isn't available here. Press Fn twice to use your Mac's own dictation."

describe("what the box holds while dictating (Review Focus 3)", () => {
  it("adds after what was typed, with one space", () => {
    expect(appendDictation("Hi there", "how are you")).toBe("Hi there how are you")
  })
  it("no extra space into an empty box or after whitespace", () => {
    expect(appendDictation("", "hello")).toBe("hello")
    expect(appendDictation("Hi ", "hello")).toBe("Hi hello")
    expect(appendDictation("Hi\n", "hello")).toBe("Hi\nhello")
  })
  it("each cumulative transcript replaces the dictated tail rather than piling up", () => {
    const base = "Note:"
    let box = base
    for (const t of ["buy", "buy milk", "buy milk today"]) box = appendDictation(base, t)
    expect(box).toBe("Note: buy milk today")
  })
  it("an empty transcript leaves the typed text alone", () => {
    expect(appendDictation("Typed", "")).toBe("Typed")
  })
})

describe("typing while dictating (M1)", () => {
  const session = (base: string): Session => ({ base, written: base, heard: "", offset: 0, generation: 0, pending: false })
  it("keeps what was typed mid-dictation and carries on after it", () => {
    const s = session("Hi")
    expect(nextDraft(s, "Hi", "buy")).toBe("Hi buy")
    expect(nextDraft(s, "Hi buy", "buy milk")).toBe("Hi buy milk")
    // The person types; the next transcript is still cumulative.
    expect(nextDraft(s, "Hi buy milk, and", "buy milk and eggs")).toBe("Hi buy milk, and and eggs")
    expect(nextDraft(s, "Hi buy milk, and and eggs", "buy milk and eggs today")).toBe("Hi buy milk, and and eggs today")
  })
  it("an edit, then the recognizer revises an earlier word: the revised word comes whole", () => {
    const s = session("")
    nextDraft(s, "", "buy milk now")
    // The person edits the box mid-dictation.
    expect(nextDraft(s, "Buy milk now!", "buy milk know please")).toBe("Buy milk now! know please")
  })
  it("a word that grows after an edit is not split", () => {
    const s = session("")
    nextDraft(s, "", "buy milk now")
    expect(nextDraft(s, "Buy milk now.", "buy milk nowhere")).toBe("Buy milk now. nowhere")
    expect(nextDraft(s, "Buy milk now. nowhere", "buy milk nowhere else")).toBe("Buy milk now. nowhere else")
  })
  it("nothing typed: the dictated tail is simply replaced", () => {
    const s = session("")
    nextDraft(s, "", "one")
    expect(nextDraft(s, "one", "one two")).toBe("one two")
  })
})

describe("the recognizer starts over after a pause (words vanishing)", () => {
  const session = (base: string): Session => ({ base, written: base, heard: "", offset: 0, generation: 0, pending: false })
  it("keeps everything said before the pause and adds the new words after it", () => {
    const s = session("")
    let box = ""
    for (const t of ["hello", "hello my name", "hello my name is Nana"]) box = nextDraft(s, box, t)
    // The transcript silently restarts with only the words since the pause.
    box = nextDraft(s, box, "and")
    expect(box).toBe("hello my name is Nana and")
    box = nextDraft(s, box, "and I live in Tokyo")
    expect(box).toBe("hello my name is Nana and I live in Tokyo")
  })
  it("a restart whose first word happens to match is still a restart", () => {
    const s = session("")
    let box = nextDraft(s, "", "I went home early")
    box = nextDraft(s, box, "I")
    expect(box).toBe("I went home early I")
  })
  it("a revision that rewords what was heard is not a restart", () => {
    const s = session("")
    const box = nextDraft(s, "", "buy milk now")
    expect(nextDraft(s, box, "by milk now please")).toBe("by milk now please")
  })
})

describe("why it stopped (Review Focus 2)", () => {
  it("ordinary endings say nothing", () => {
    expect(dictationMessage("completed", "en-US")).toBeNull()
    expect(dictationMessage("cancelled", "en-US")).toBeNull()
  })
  it("a denied permission names it and points at Preferences › Help & about", () => {
    expect(dictationMessage("mic-denied", "en-US")).toBe("Alacrán can't use the microphone. Reset it in Preferences › Help & about.")
    expect(dictationMessage("speech-denied", "en-US")).toBe("Alacrán can't use speech recognition. Reset it in Preferences › Help & about.")
  })
  it("a failed session says try again", () => {
    for (const r of ["audio-failed", "recognition-failed"]) expect(dictationMessage(r, "en-US")).toBe("Dictation stopped. Try again.")
  })
  it("no bridge, a failed helper, and anything unknown fall back to the Mac's own dictation", () => {
    for (const r of ["unsupported", "helper-failed", "something-new"]) {
      expect(dictationMessage(r, "en-US")).toBe(FN)
    }
  })
  it("a language with no on-device model is named and points at Keyboard › Dictation, never Fn (I2)", () => {
    for (const r of ["on-device-unavailable", "recognizer-unavailable"]) {
      expect(dictationMessage(r, "fr-FR")).toBe(
        "French dictation isn't set up on this Mac yet. Add it in System Settings › Keyboard › Dictation, then try again."
      )
      expect(dictationMessage(r, "es-ES")).toMatch(/^Spanish dictation/)
      expect(dictationMessage(r, "en-US")).not.toContain("Fn")
    }
  })
})

describe("a press (Review Focus 1)", () => {
  it("an old Mac shell without the bridge gets the Fn explanation, not a crash", async () => {
    const result = await pressDictation(null, "en-US")
    expect(result).toEqual({ ok: false, reason: "unsupported" })
    expect(dictationMessage(result.ok ? "" : result.reason, "en-US")).toBe(FN)
  })
  it("hands the locale to the shell and passes its answer back", async () => {
    const start = vi.fn(async () => ({ ok: false as const, reason: "mic-denied" }))
    const bridge = { start } as unknown as DesktopDictation
    expect(await pressDictation(bridge, "ja-JP")).toEqual({ ok: false, reason: "mic-denied" })
    expect(start).toHaveBeenCalledWith({ locale: "ja-JP" })
  })
  it("a shell that throws reads as helper-failed", async () => {
    const bridge = { start: vi.fn(async () => { throw new Error("ipc") }) } as unknown as DesktopDictation
    expect(await pressDictation(bridge, "en-US")).toEqual({ ok: false, reason: "helper-failed" })
  })
})

describe("the button", () => {
  const view = (listening: boolean, message: string | null) =>
    renderToStaticMarkup(React.createElement(DictationButtonView, { listening, message, onClick: () => {} }))

  it("idle: a real button labelled Dictate, not pressed", () => {
    const out = view(false, null)
    expect(out).toMatch(/<button type="button"[^>]*aria-pressed="false"[^>]*aria-label="Dictate"/)
    expect(out).not.toContain("dictation-dot")
  })
  it("listening: Stop dictating, pressed, with the dot", () => {
    const out = view(true, null)
    expect(out).toMatch(/aria-pressed="true"[^>]*aria-label="Stop dictating"/)
    expect(out).toContain('class="dictation-dot"')
  })
  it("messages land in a polite live region, and a denial links to the reset", () => {
    const out = view(false, dictationMessage("mic-denied", "en-US"))
    expect(out).toContain('aria-live="polite"')
    expect(out).toContain('<a href="/system/settings#about">Preferences › Help &amp; about</a>')
    expect(out).toContain("Alacrán can&#x27;t use the microphone. Reset it in ")
  })
  it("is not rendered without a shell (the server render, a browser, Linux)", () => {
    expect(renderToStaticMarkup(React.createElement(DictationButton, { value: "", onChange: () => {}, locale: "en-US" }))).toBe("")
  })
  it("sits before Send in the composer", () => {
    const out = renderToStaticMarkup(
      React.createElement(Composer, {
        value: "hi", onChange: () => {}, onSend: () => {}, onStop: () => {}, busy: false, placeholder: "", label: "Message",
        dictation: React.createElement("i", { id: "mic" }),
      })
    )
    expect(out.indexOf('id="mic"')).toBeGreaterThan(out.indexOf("<textarea"))
    expect(out.indexOf('id="mic"')).toBeLessThan(out.indexOf('aria-label="Send"'))
  })
  it("the pulsing dot stops under reduced motion", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf-8")
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.dictation-dot \{ animation: none !important; \}/)
  })
})

describe("no audio leaves the Mac (Global Constraint)", () => {
  it("nothing in app/, components/ or lib/ uses the browser's speech recognition", () => {
    const hits: string[] = []
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const f = path.join(d, e.name)
        if (e.isDirectory()) walk(f)
        // This file is the one place the names appear: as the pattern above.
        else if (/\.(tsx?|jsx?)$/.test(e.name) && f !== __filename) {
          if (/\bSpeechRecognition\b|webkitSpeechRecognition/.test(fs.readFileSync(f, "utf-8"))) hits.push(f)
        }
      }
    }
    for (const d of ["app", "components", "lib"]) walk(path.join(process.cwd(), d))
    expect(hits).toEqual([])
  })
})
