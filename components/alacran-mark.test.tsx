import { describe, it, expect, vi } from "vitest"
import fs from "node:fs"
import path from "node:path"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React
vi.mock("@/components/alacran-logo.png", () => ({ default: { src: "/logo.png", width: 600, height: 626 } }))

import { AlacranMark } from "./alacran-mark"

const read = (file: string) => fs.readFileSync(path.join(__dirname, "..", file))
const launch = read("scripts/launch.html").toString("utf8")
/** A PNG's own width and height, from its header. */
const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)]

describe("the Alacrán mark", () => {
  it("is the scorpion artwork, sized by width so it is never squashed", () => {
    const html = renderToStaticMarkup(<AlacranMark className="w-10" />)
    expect(html).toContain('src="/logo.png"')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain("h-auto")
    // Its own size wins over the default one.
    expect(html).toContain("w-10")
    expect(html).not.toMatch(/\bw-6\b/)
  })

  // scripts/generate-logo.py writes both in one run: two different scorpions must never ship.
  it("is the same file in the app and on the website", () => {
    expect(read("components/alacran-logo.png").equals(read("landing/logo.png"))).toBe(true)
  })
})

// The launch screen is opened from disk before the server exists. It must stay one file that loads nothing:
// a font, an image or a script fetched from anywhere would be a request on every launch.
describe("the launch screen", () => {
  it("has no script and loads nothing from anywhere", () => {
    expect(launch).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"`)
    expect(launch).not.toMatch(/<script|<link|<img|<iframe|@import|https?:\/\//i)
    // The one picture it has is inside the page.
    expect(launch.match(/url\([^)]{0,23}/g)).toEqual(['url("data:image/png;base64,'])
  })

  it("shows the mark in the artwork's own shape", () => {
    const png = Buffer.from(launch.match(/base64,([^"]+)"/)![1], "base64")
    const [width, height] = size(png)
    const [fullWidth, fullHeight] = size(read("landing/logo.png"))
    expect(height / width).toBeCloseTo(fullHeight / fullWidth, 2)
    // Drawn 132px wide, so this is sharp on a Retina screen; much more would only slow the first paint.
    expect(width).toBeGreaterThanOrEqual(264)
    expect(png.length).toBeLessThan(24_000)
  })

  it("stops moving under reduced motion", () => {
    // Both kinds of drawn-on layer too: the ember is a ::before and the glint an ::after.
    expect(launch).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after \{ animation: none !important/)
  })
})
