import { describe, it, expect, beforeEach } from "vitest"
import { EventEmitter } from "node:events"
import { readFileSync } from "node:fs"
import path from "node:path"
import { _resetCatalogCache, CATALOG_TTL_MS, catalogFromInitialize, claudeCatalog } from "./catalog"

const FIXTURE = JSON.parse(readFileSync(path.join(__dirname, "fixtures/claude-initialize.json"), "utf8"))

class FakeChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  written: string[] = []
  killed = 0
  stdin = { write: (s: string) => void this.written.push(s), end: () => {}, on: () => {} }
  kill() {
    this.killed++
    return true
  }
}

/** A fake claude that answers initialize with the fixture (or never answers). */
function fakeSpawn(answer: boolean) {
  const children: FakeChild[] = []
  const spawn = (() => {
    const child = new FakeChild()
    children.push(child)
    if (answer) setImmediate(() => child.stdout.emit("data", Buffer.from(`{"type":"system"}\n${JSON.stringify(FIXTURE)}\n`)))
    return child as never
  }) as never
  return { spawn, children }
}

beforeEach(() => _resetCatalogCache())

describe("catalogFromInitialize", () => {
  it("parses the fixture: default skipped, overflow not suggested, efforts and labels copied", () => {
    const out = catalogFromInitialize(FIXTURE)
    expect(out.version).toBe("2.1.341")
    expect(out.models.map((m) => m.id)).toEqual(["opus", "sonnet", "claude-haiku-4-5-20251001"])
    expect(out.models[0]).toEqual({ id: "opus", label: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], suggested: true, supportsAuto: true })
    expect(out.models[2]).toMatchObject({ label: "Haiku 4.5", suggested: false, efforts: [], supportsAuto: false })
  })

  it("missing fields give empty efforts and supportsAuto false, never throw", () => {
    expect(catalogFromInitialize({ models: [{ value: "x" }, null, { displayName: "no id" }] })).toEqual({
      version: null,
      models: [{ id: "x", label: "x", efforts: [], suggested: true, supportsAuto: false }],
    })
    expect(catalogFromInitialize(null)).toEqual({ version: null, models: [] })
    expect(catalogFromInitialize("garbage")).toEqual({ version: null, models: [] })
  })
})

describe("claudeCatalog", () => {
  it("the probe sends initialize and nothing else", async () => {
    const { spawn, children } = fakeSpawn(true)
    const catalog = await claudeCatalog({ spawn })
    expect(catalog).toMatchObject({ agentId: "claude-code", label: "Claude Code", version: "2.1.341" })
    expect(children[0].written).toHaveLength(1)
    expect(JSON.parse(children[0].written[0])).toEqual({ type: "control_request", request_id: "catalog", request: { subtype: "initialize" } })
    expect(children[0].written.join("")).not.toContain('"type":"user"')
    expect(children[0].killed).toBe(1)
  })

  it("a timeout resolves null and the next call spawns again", async () => {
    const silent = fakeSpawn(false)
    expect(await claudeCatalog({ spawn: silent.spawn, timeoutMs: 5 })).toBeNull()
    const answering = fakeSpawn(true)
    expect(await claudeCatalog({ spawn: answering.spawn })).not.toBeNull()
    expect(answering.children).toHaveLength(1)
  })

  it("a missing binary resolves null", async () => {
    const spawn = (() => {
      const child = new FakeChild()
      setImmediate(() => child.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" })))
      return child as never
    }) as never
    expect(await claudeCatalog({ spawn })).toBeNull()
  })

  it("a success is reused within the TTL, and probed again after it", async () => {
    const { spawn, children } = fakeSpawn(true)
    let now = 1_000
    await claudeCatalog({ spawn, nowMs: () => now })
    now += CATALOG_TTL_MS - 1
    await claudeCatalog({ spawn, nowMs: () => now })
    expect(children).toHaveLength(1)
    now += 2
    await claudeCatalog({ spawn, nowMs: () => now })
    expect(children).toHaveLength(2)
  })

  it("two callers at once share one probe", async () => {
    const { spawn, children } = fakeSpawn(true)
    await Promise.all([claudeCatalog({ spawn }), claudeCatalog({ spawn })])
    expect(children).toHaveLength(1)
  })
})
