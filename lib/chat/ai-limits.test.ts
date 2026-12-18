import { describe, it, expect, vi, afterEach } from "vitest"
import { readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

vi.mock("node:child_process", () => ({ spawn: vi.fn(), exec: vi.fn(), execFile: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), spawnSync: vi.fn() }))

import * as childProcess from "node:child_process"
import { limitWindow, percentLeft, windowsFromEvents, type LimitWindow } from "./ai-limits"
import { readAiLimits, recordAiLimits } from "./chat-ai-store"

const AT = new Date("2026-12-10T10:00:00Z")
const IN_TWO_HOURS = Math.floor(AT.getTime() / 1000) + 7200
// Shaped like OpenMausBot's captures of Claude Code 2.1.295's own `rate_limit_event`.
const event = (info: Record<string, unknown>) => ({ type: "rate_limit_event", rate_limit_info: info, uuid: "x", session_id: "y" })

afterEach(() => vi.restoreAllMocks())

// AC10: each reported window, in known words only.
describe("reading the CLI's rate-limit events", () => {
  it("a warning with utilization keeps its figure, its status and its reset", () => {
    const [w] = windowsFromEvents([event({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.86, resetsAt: IN_TWO_HOURS, overageStatus: "rejected", isUsingOverage: false })], AT)
    expect(w).toEqual({ type: "five_hour", at: AT.toISOString(), status: "allowed_warning", utilization: 0.86, resetsAt: new Date(IN_TWO_HOURS * 1000).toISOString() })
  })

  it("a plain allowed status with no utilization keeps only the status", () => {
    expect(windowsFromEvents([event({ status: "allowed", rateLimitType: "seven_day" })], AT)).toEqual([{ type: "seven_day", at: AT.toISOString(), status: "allowed" }])
  })

  it("unknown window types, statuses, fields and out-of-range figures are ignored, never guessed", () => {
    const got = windowsFromEvents(
      [
        event({ status: "allowed", rateLimitType: "overage" }),
        event({ status: "maybe", rateLimitType: "seven_day_opus", utilization: 85 }),
        event({ status: "rejected", rateLimitType: "seven_day_sonnet", utilization: "0.5", resetsAt: "tomorrow", extra: { a: 1 } }),
        { type: "result.usage", usage: { input_tokens: 4 } },
        { type: "rate_limit_event" },
        null,
      ],
      AT
    )
    expect(got).toEqual([{ type: "seven_day_sonnet", at: AT.toISOString(), status: "rejected" }])
  })

  it("the same window reported twice in one answer keeps the last", () => {
    const got = windowsFromEvents([event({ status: "allowed", rateLimitType: "five_hour" }), event({ status: "rejected", rateLimitType: "five_hour" })], AT)
    expect(got).toEqual([{ type: "five_hour", at: AT.toISOString(), status: "rejected" }])
  })

  it("a stored window is revalidated the same way", () => {
    expect(limitWindow({ type: "five_hour", at: "nonsense", status: "allowed" })).toBeNull()
    expect(limitWindow({ type: "five_hour", at: AT.toISOString(), utilization: 1.5 })).toBeNull()
    expect(limitWindow({ type: "five_hour", at: AT.toISOString(), status: "allowed", resetsAt: "never" })).toEqual({ type: "five_hour", at: AT.toISOString(), status: "allowed" })
  })
})

// Owner's real chat, 2026-12-18: Claude Code now reports each window's figure under `unifiedWindows` only.
describe("windowsFromEvents reads unifiedWindows", () => {
  it("takes each window's utilization from there", () => {
    const e = event({ status: "allowed", resetsAt: IN_TWO_HOURS, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 0.08, resetsAt: IN_TWO_HOURS, status: "allowed" }, seven_day: { utilization: 0.26, resetsAt: IN_TWO_HOURS + 3600, status: "allowed" } } })
    expect(windowsFromEvents([e], AT).map((w) => [w.type, w.utilization])).toEqual([
      ["five_hour", 0.08],
      ["seven_day", 0.26],
    ])
  })
})

// AC11: the chip's "N% left".
describe("percentLeft", () => {
  const later = new Date(AT.getTime() + 3600_000).toISOString()
  const w = (over: Partial<LimitWindow>): LimitWindow => ({ type: "five_hour", at: AT.toISOString(), ...over })

  it("is the most-used window's remainder", () => {
    expect(percentLeft([w({ utilization: 0.24, resetsAt: later }), w({ type: "seven_day", utilization: 0.61, resetsAt: later })], AT)).toBe(39)
  })

  it("ignores a window whose reset has passed or is unknown, and is null when no figure is known", () => {
    expect(percentLeft([w({ utilization: 0.9, resetsAt: AT.toISOString() }), w({ type: "seven_day", utilization: 0.2, resetsAt: later })], AT)).toBe(80)
    expect(percentLeft([w({ utilization: 0.9 })], AT)).toBeNull()
    expect(percentLeft([w({ status: "allowed", resetsAt: later })], AT)).toBeNull()
    expect(percentLeft([], AT)).toBeNull()
  })
})

// AC14: nothing leaves the machine and nothing asks the Keychain.
describe("the usage reading makes no network request and runs nothing", () => {
  it("parse, record and read call neither fetch nor a subprocess", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const dir = await mkdtemp(path.join(os.tmpdir(), "alacran-limits-"))
    try {
      const windows = windowsFromEvents([event({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.5, resetsAt: IN_TWO_HOURS })], AT)
      await recordAiLimits("claude-code", windows, { dataDir: dir })
      expect(await readAiLimits("claude-code", { dataDir: dir })).toEqual(windows)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    for (const fn of Object.values(childProcess)) if (vi.isMockFunction(fn)) expect(fn).not.toHaveBeenCalled()
  })

  it("neither module's source names a fetch, a subprocess, a network module or the Keychain", () => {
    for (const file of ["ai-limits.ts", "chat-ai-store.ts"]) {
      const src = readFileSync(path.join(__dirname, file), "utf-8")
      for (const banned of ["fetch(", "child_process", "node:http", "node:https", '"security"', "find-generic-password", "Keychain"]) {
        expect(src, `${file} contains ${banned}`).not.toContain(banned)
      }
    }
  })
})
