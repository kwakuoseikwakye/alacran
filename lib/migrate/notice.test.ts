import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { noticeLines, readMigrationNotice } from "./notice"

let dir: string
let marker: string
let registry: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "notice-"))
  marker = path.join(dir, "migration-1.0.json")
  registry = path.join(dir, "companies.json")
  await writeFile(registry, JSON.stringify([{ id: "acme", name: "Acme Co", rootPath: "/x" }]))
})
afterEach(() => rm(dir, { recursive: true, force: true }))
const read = () => readMigrationNotice({ markerPath: marker, registryPath: registry })
const write = (m: unknown) => writeFile(marker, JSON.stringify(m))

describe("readMigrationNotice", () => {
  it("is null when the marker is missing or unparseable", async () => {
    expect(await read()).toBeNull()
    await writeFile(marker, "{nope")
    expect(await read()).toBeNull()
    await write({ ranAt: "x", outcomes: "bad" })
    expect(await read()).toBeNull()
  })

  it("is null when every outcome is not-under-old-folder and the guide is clean", async () => {
    await write({
      ranAt: "x",
      outcomes: [{ id: "acme", from: "/a", skipped: "not-under-old-folder" }],
      guide: { acme: "stripped", other: "absent", b: "busy" },
    })
    expect(await read()).toBeNull()
  })

  it("lists moved, stayed and guide issues with names (id as fallback)", async () => {
    await write({
      ranAt: "x",
      outcomes: [
        { id: "acme", from: "/a", to: "/b" },
        { id: "gone", from: "/a", skipped: "has-worktrees" },
        { id: "acme", from: "/a", skipped: "not-under-old-folder" },
      ],
      guide: { acme: "dirty", gone: "commit-failed" },
    })
    const n = await read()
    expect(n?.moved).toEqual([{ name: "Acme Co", to: "/b" }])
    expect(n?.stayed).toEqual([{ name: "One of your companies", reason: "it's used by other copies of the project" }])
    expect(n?.guideIssues.map((g) => g.name)).toEqual(["Acme Co", "One of your companies"])
    expect(noticeLines(n!)).toEqual([
      "We moved 1 company into Alacrán's private folder.",
      "One of your companies stayed where it was: it's used by other copies of the project.",
      "A few old Alacrán notes couldn't be tidied. They're harmless.",
    ])
  })
})

describe("noticeLines", () => {
  it("pluralises the headline, one line per stayed company, nothing moved", async () => {
    await write({
      ranAt: "x",
      outcomes: [
        { id: "acme", from: "/a", to: "/b" },
        { id: "acme", from: "/a", to: "/c" },
        { id: "acme", from: "/a", skipped: "run-in-progress" },
        { id: "acme", from: "/a", skipped: "git-timeout" },
      ],
    })
    const lines = noticeLines((await read())!)
    expect(lines[0]).toBe("We moved 2 companies into Alacrán's private folder.")
    expect(lines.slice(1)).toEqual([
      "Acme Co stayed where it was: it was busy, so we'll try again next time.",
      "Acme Co stayed where it was: we couldn't finish, but it still works where it is.",
    ])
    await write({ ranAt: "x", outcomes: [{ id: "acme", from: "/a", skipped: "different-disk" }] })
    expect(noticeLines((await read())!)[0]).toBe("Your companies stayed where they were.")
  })
})
