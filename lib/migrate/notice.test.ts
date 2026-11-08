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
    expect(n?.stayed).toEqual([{ name: "gone", reason: "it's used by other copies of the project" }])
    expect(n?.guideIssues.map((g) => g.name)).toEqual(["Acme Co", "gone"])
    expect(noticeLines(n!)).toEqual([
      "We moved 1 company into Alacrán's private folder.",
      "1 stayed where it was: gone — it's used by other copies of the project.",
      "We couldn't tidy one of Alacrán's old notes in Acme Co; it's harmless.",
      "We couldn't tidy one of Alacrán's old notes in gone; it's harmless.",
    ])
  })
})
