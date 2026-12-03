import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"

/**
 * One assistant per company (decision 2026-12-02): bots are gone from the code, the templates and every screen.
 * Built by concatenation so this file never matches itself.
 */
const ROOT = process.cwd()
const IMPORT = "@/lib/" + "bots"
const SOURCE = /\.(ts|tsx)$/

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) walk(f, out)
    else out.push(f)
  }
  return out
}
const sources = () => [...["app", "components", "lib"].flatMap((d) => walk(path.join(ROOT, d))), path.join(ROOT, "instrumentation.ts")].filter((f) => SOURCE.test(f))
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/")

describe("one assistant (AC1, AC4)", () => {
  it("lib/bots does not exist", () => {
    expect(fs.existsSync(path.join(ROOT, "lib", "bots"))).toBe(false)
  })

  it("no file under app, components, lib or instrumentation.ts imports the bots module, tests included", () => {
    expect(sources().filter((f) => fs.readFileSync(f, "utf8").includes(IMPORT)).map(rel)).toEqual([])
  })

  it("no folder under templates is named bots", () => {
    const dirs: string[] = []
    const find = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (!e.isDirectory()) continue
        if (e.name === "bots") dirs.push(rel(path.join(d, e.name)))
        find(path.join(d, e.name))
      }
    }
    find(path.join(ROOT, "templates"))
    expect(dirs).toEqual([])
  })

  it("nothing on screen offers a bot list, New bot, a bot template gallery, bot settings or a bot address", () => {
    const offers = /\/bots\b|New bot|Bot settings|bot templates?/i
    const hits = sources()
      .filter((f) => !/\.test\.tsx?$/.test(f))
      .flatMap((f) => fs.readFileSync(f, "utf8").split("\n").map((line, i) => [`${rel(f)}:${i + 1}`, line] as const))
      .filter(([, line]) => offers.test(line))
      .map(([at]) => at)
    expect(hits).toEqual([])
  })
})
