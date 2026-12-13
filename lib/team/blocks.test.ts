import { describe, expect, it } from "vitest"
import { allMet, parseChecklist, parseVerdict } from "./blocks"

const cl = (items: unknown[]) => `<checklist>${JSON.stringify({ items })}</checklist>`
const list = [{ id: 1, text: "a" }, { id: 2, text: "b" }, { id: 3, text: "c" }]
const line = (id: number, met = true) => ({ id, met, evidence: "e" })
const vd = (lines: unknown[], tests?: unknown) => `<verdict>${JSON.stringify({ lines, tests })}</verdict>`

describe("parseChecklist", () => {
  it("parses ids 1..n and trims", () => {
    expect(parseChecklist(`x ${cl([" a ", "b", "", "c"])}`)).toEqual(list)
  })
  it("takes the last block", () => {
    expect(parseChecklist(cl(["old"]) + "\n" + cl(["new", "two"]))).toEqual([{ id: 1, text: "new" }, { id: 2, text: "two" }])
  })
  it("returns null for bad input", () => {
    expect(parseChecklist("<checklist>{nope</checklist>")).toBeNull()
    expect(parseChecklist("none")).toBeNull()
    expect(parseChecklist(cl([]))).toBeNull()
    expect(parseChecklist(cl(Array(21).fill("x")))).toBeNull()
    expect(parseChecklist(cl(["x".repeat(301)]))).toBeNull()
  })
})

describe("parseVerdict", () => {
  it("accepts every id exactly once", () => {
    expect(parseVerdict(vd([line(1), line(2), line(3, false)]), list)?.lines).toHaveLength(3)
  })
  it("rejects missing, extra and duplicate ids", () => {
    expect(parseVerdict(vd([line(1), line(3)]), list)).toBeNull()
    expect(parseVerdict(vd([line(1), line(2), line(3), line(4)]), list)).toBeNull()
    expect(parseVerdict(vd([line(1), line(1), line(2), line(3)]), list)).toBeNull()
  })
})

describe("parseVerdict strictness", () => {
  const ok = [line(1), line(2), line(3)]
  it("rejects malformed tests", () => {
    expect(parseVerdict(vd(ok, { ran: true, passed: "false", summary: "" }), list)).toBeNull()
    expect(parseVerdict(vd(ok, { ran: true, passed: false }), list)).toBeNull()
    expect(parseVerdict(vd(ok, null), list)).toBeNull()
  })
  it("rejects bad id, met or evidence", () => {
    expect(parseVerdict(vd([{ id: "1", met: true, evidence: "e" }, line(2), line(3)]), list)).toBeNull()
    expect(parseVerdict(vd([{ id: 1, met: "true", evidence: "e" }, line(2), line(3)]), list)).toBeNull()
    expect(parseVerdict(vd([{ id: 1, met: true }, line(2), line(3)]), list)).toBeNull()
  })
  it("accepts well-formed tests", () => {
    expect(parseVerdict(vd(ok, { ran: true, passed: true, summary: "ok" }), list)?.tests?.passed).toBe(true)
  })
})

describe("allMet", () => {
  it("is false when tests failed", () => {
    expect(allMet({ lines: [line(1)], tests: { ran: true, passed: false, summary: "" } })).toBe(false)
    expect(allMet({ lines: [line(1)] })).toBe(true)
    expect(allMet({ lines: [line(1), line(2, false)] })).toBe(false)
  })
})
