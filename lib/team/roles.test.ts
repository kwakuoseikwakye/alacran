import { describe, expect, it } from "vitest"
import { FENCE_CLOSE_PREFIX, FENCE_OPEN_PREFIX } from "@/lib/company-commands/prefetch/untrusted-fence"
import { buildRoleMessage, DEFAULT_INSTRUCTIONS, OUTPUT_FORMAT, readRoleInstructions } from "./roles"

describe("readRoleInstructions", () => {
  it("uses the company skill body", async () => {
    const r = await readRoleInstructions("/c", "check", async () => "---\nname: team-checker\n---\nBe strict.\n")
    expect(r).toBe("Be strict.")
  })
  it("falls back when missing or empty", async () => {
    expect(await readRoleInstructions("/c", "plan", async () => { throw new Error("ENOENT") })).toBe(DEFAULT_INSTRUCTIONS.plan)
    expect(await readRoleInstructions("/c", "plan", async () => "---\nname: x\n---\n  \n")).toBe(DEFAULT_INSTRUCTIONS.plan)
  })
})

describe("buildRoleMessage", () => {
  const nonce = "abcd1234abcd1234"
  const base = { nonce, request: "REQ-TEXT", checklist: [{ id: 1, text: "LINE-ONE" }] }
  const outside = (m: string) => m.slice(0, m.indexOf(FENCE_OPEN_PREFIX)) + m.slice(m.lastIndexOf(FENCE_CLOSE_PREFIX + nonce) + 1)
  it("check message keeps the output format with an override, and fences the checklist and diff", () => {
    const m = buildRoleMessage({ ...base, role: "check", instructions: "custom", unmet: [{ id: 1, met: false, evidence: "EVID" }], changed: { paths: ["a.ts"], diff: "DIFF-BODY" } })
    expect(m).toContain(OUTPUT_FORMAT.check)
    expect(m).not.toContain("REQ-TEXT")
    for (const s of ["LINE-ONE", "DIFF-BODY"]) { expect(m).toContain(s); expect(outside(m)).not.toContain(s) }
  })
  it("plan message fences the request", () => {
    const m = buildRoleMessage({ ...base, role: "plan", instructions: "x" })
    expect(m).toContain(OUTPUT_FORMAT.plan)
    expect(outside(m)).not.toContain("REQ-TEXT")
    expect(m).toContain("REQ-TEXT")
  })
  it("build message has no verdict instructions and fences evidence", () => {
    const m = buildRoleMessage({ ...base, role: "build", instructions: "x", unmet: [{ id: 1, met: false, evidence: "EVID" }] })
    expect(m).not.toContain("<verdict>")
    expect(outside(m)).not.toContain("EVID")
    expect(m).toContain("EVID")
  })
})
