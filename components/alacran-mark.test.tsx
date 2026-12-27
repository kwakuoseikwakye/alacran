import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { AlacranMark } from "./alacran-mark"
import { MARK_BEADS, MARK_BOX, MARK_CLAWS, MARK_FANG } from "./alacran-mark-shapes"
globalThis.React = React

const launch = fs.readFileSync(path.join(__dirname, "..", "scripts", "launch.html"), "utf8")

describe("the Alacrán mark", () => {
  it("is a square of real vector that takes the brand colour from the token", () => {
    const svg = renderToStaticMarkup(<AlacranMark className="w-10" />)
    expect(svg).toContain(`viewBox="0 0 ${MARK_BOX} ${MARK_BOX}"`)
    expect(svg).toContain('fill="var(--brand)"')
    expect(svg).toContain('aria-hidden="true"')
    expect(svg.match(/<circle/g)).toHaveLength(MARK_BEADS.length)
    expect(svg.match(/<path/g)).toHaveLength(MARK_CLAWS.length + 1)
    // Its own size wins over the default one.
    expect(svg).toContain("w-10")
    expect(svg).not.toMatch(/\bw-6\b/)
  })

  // scripts/generate-logo.py writes the app's shapes and the launch screen's in one run. A mark edited by
  // hand in either place, or a run that reached only one, shows two different scorpions a second apart.
  it("is the same drawing on the launch screen", () => {
    for (const [cx, cy, r] of MARK_BEADS) expect(launch).toContain(`cx="${cx}" cy="${cy}" r="${r}"`)
    for (const d of [...MARK_CLAWS, MARK_FANG]) expect(launch).toContain(`d="${d}"`)
    expect(launch.match(/<circle/g)).toHaveLength(MARK_BEADS.length)
  })
})

// The launch screen is opened from disk before the server exists. It must stay one file that loads nothing:
// a font, an image or a script fetched from anywhere would be a request on every launch.
describe("the launch screen", () => {
  it("has no script and loads nothing from anywhere", () => {
    expect(launch).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
    expect(launch).not.toMatch(/<script|<link|<img|<iframe|@import|url\(|https?:\/\//i)
  })

  it("stops moving under reduced motion", () => {
    expect(launch).toMatch(/@media \(prefers-reduced-motion: reduce\)[^}]*\{[^}]*animation: none/)
  })
})
