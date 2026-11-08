import { describe, it, expect } from "vitest"
import path from "node:path"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolveDataDirFrom, legacyDataDirs, migrateDataDir, migrationSources, LEGACY_COPIED_STAMP } from "./data-dir"

const CWD = "/Applications/Alacrán.app/Contents/Resources/app"
const HOME = "/Users/someone"

describe("resolveDataDirFrom", () => {
  it("uses ~/.alacran in production on macOS, NOT the app bundle", () => {
    const dir = resolveDataDirFrom({ NODE_ENV: "production" }, CWD, HOME, "darwin")
    expect(dir).toBe(path.join(HOME, ".alacran"))
    expect(dir.startsWith(CWD)).toBe(false)
  })

  it("uses ~/.alacran in production on Linux, ignoring XDG", () => {
    expect(
      resolveDataDirFrom({ NODE_ENV: "production", XDG_DATA_HOME: "/x" }, CWD, HOME, "linux")
    ).toBe(path.join(HOME, ".alacran"))
  })

  it("lists the pre-1.0 data dirs as legacy", () => {
    expect(legacyDataDirs({}, HOME, "darwin")).toEqual([
      path.join(HOME, "Library", "Application Support", "Alacrán"),
    ])
    expect(legacyDataDirs({ XDG_DATA_HOME: "/x" }, HOME, "linux")).toEqual([
      path.join("/x", "Alacrán"),
    ])
    expect(legacyDataDirs({ XDG_DATA_HOME: "  " }, HOME, "linux")).toEqual([
      path.join(HOME, ".local", "share", "Alacrán"),
    ])
  })

  it("keeps writing into the repo's .data during development", () => {
    const dir = resolveDataDirFrom({ NODE_ENV: "development" }, "/repo", HOME)
    expect(dir).toBe(path.join("/repo", ".data"))
  })

  it("treats a missing NODE_ENV as non-production", () => {
    expect(resolveDataDirFrom({}, "/repo", HOME)).toBe(path.join("/repo", ".data"))
  })

  it("lets an explicit ALACRAN_DATA_DIR override win everywhere", () => {
    const env = { ALACRAN_DATA_DIR: "/custom/spot", NODE_ENV: "production" }
    expect(resolveDataDirFrom(env, CWD, HOME)).toBe("/custom/spot")
  })

  it("ignores a blank or whitespace-only override", () => {
    const env = { ALACRAN_DATA_DIR: "   ", NODE_ENV: "production" }
    expect(resolveDataDirFrom(env, CWD, HOME, "darwin")).toBe(path.join(HOME, ".alacran"))
  })
})

describe("migrateDataDir", () => {
  const mk = () => mkdtempSync(path.join(tmpdir(), "alacran-mig-"))

  it("never overwrites a file already in ~/.alacran (Review Focus 4)", () => {
    const oldDir = mk()
    const newDir = mk()
    writeFileSync(path.join(oldDir, "companies.json"), "old")
    writeFileSync(path.join(newDir, "companies.json"), "new")
    migrateDataDir([oldDir], newDir)
    expect(readFileSync(path.join(newDir, "companies.json"), "utf8")).toBe("new")
  })

  it("copies files only present in the old dir, leaving the old dir intact", () => {
    const oldDir = mk()
    const newDir = path.join(mk(), "fresh")
    mkdirSync(path.join(oldDir, "sub"))
    writeFileSync(path.join(oldDir, "a.json"), "a")
    writeFileSync(path.join(oldDir, "sub", "b.json"), "b")
    migrateDataDir([oldDir], newDir)
    expect(readFileSync(path.join(newDir, "a.json"), "utf8")).toBe("a")
    expect(readFileSync(path.join(newDir, "sub", "b.json"), "utf8")).toBe("b")
    expect(existsSync(path.join(oldDir, "a.json"))).toBe(true)
  })

  it("skips missing sources and never throws", () => {
    const newDir = mk()
    expect(() => migrateDataDir([path.join(newDir, "nope")], newDir)).not.toThrow()
    const boom = { exists: () => true, cp: () => { throw new Error("x") } }
    expect(() => migrateDataDir(["/a", "/b"], "/c", boom)).not.toThrow()
  })

  it("copies at most once: a file deleted from ~/.alacran after the copy stays deleted", () => {
    const oldDir = mk()
    const newDir = path.join(mk(), "fresh")
    writeFileSync(path.join(oldDir, "cmd.run.json"), "stale")
    migrateDataDir([oldDir], newDir)
    expect(existsSync(path.join(newDir, LEGACY_COPIED_STAMP))).toBe(true)
    rmSync(path.join(newDir, "cmd.run.json"))
    migrateDataDir([oldDir], newDir)
    expect(existsSync(path.join(newDir, "cmd.run.json"))).toBe(false)
  })

  it("does not stamp a pass where a copy failed, so the next launch retries", () => {
    const newDir = mk()
    const boom = { exists: () => true, cp: () => { throw new Error("x") } }
    migrateDataDir(["/a"], newDir, boom)
    expect(existsSync(path.join(newDir, LEGACY_COPIED_STAMP))).toBe(false)
  })

  it("prefers the app-support copy over the stale in-bundle .data", () => {
    const home = mk()
    const bundle = mk()
    const appSupport = legacyDataDirs({}, home, "darwin")[0]
    mkdirSync(appSupport, { recursive: true })
    writeFileSync(path.join(appSupport, "companies.json"), "appsupport")
    writeFileSync(path.join(bundle, "companies.json"), "bundle")
    const target = path.join(home, ".alacran")
    migrateDataDir(migrationSources(bundle, {}, home, "darwin"), target)
    expect(readFileSync(path.join(target, "companies.json"), "utf8")).toBe("appsupport")
  })
})
