import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { parseDocument } from "yaml"
import { createTwoFilesPatch } from "diff"
import { findSources } from "@/lib/os/memory-health/checks"
import { COMPANY_FILE, OTHER_FACTS_KEY, applyFactChanges, fieldLabel, readFacts, starterCompanyFile } from "./company-file"
import { isUnfilled } from "./unfilled"

// The real bundled shapes, never a synthetic fixture: a synthetic one cannot catch template drift.
const STARTER = readFileSync(path.join(process.cwd(), "templates/company-starter/docs/templates/ontology-starter.yaml"), "utf-8")
const SALES = readFileSync(path.join(process.cwd(), "templates/packs/sales/definitions/ontology/company.yaml"), "utf-8")
const TAG = "chat, 2026-11-05"

const facts = (raw: string) => {
  const r = readFacts(raw)
  if (!r.ok) throw new Error("unparseable")
  return Object.fromEntries(r.facts.map((f) => [f.field, f.value]))
}

/** Every line but `except` is byte-identical. */
function onlyLineChanged(before: string, after: string, except: number) {
  const a = before.split("\n")
  const b = after.split("\n")
  expect(b).toHaveLength(a.length)
  a.forEach((line, i) => {
    if (i !== except) expect(b[i], `line ${i + 1}`).toBe(line)
  })
}

describe("readFacts", () => {
  it("returns every scalar with its field path and full value, skipping metadata", () => {
    const f = facts(SALES)
    expect(f["customer.segments.0.job_to_be_done"]).toBe(
      "Modernize operational tooling with predictable procurement and secure vendor compliance"
    )
    expect(f["org.roles.2.id"]).toBe("bdr-outreach")
    expect(f["product.bottleneck"]).toBe("Enterprise legal compliance approval and security questionnaire turnaround")
    expect(Object.keys(f).some((k) => k.startsWith("meta"))).toBe(false)
  })

  it("refuses an unparseable file and a file that is not a map", () => {
    expect(readFacts("a: [unclosed").ok).toBe(false)
    expect(readFacts("- just a list").ok).toBe(false)
  })
})

describe("applyFactChanges (AC5)", () => {
  it("changes only the target line of the real sales pack file, long lines and comments included", () => {
    const target = SALES.split("\n").findIndex((l) => l.includes("bottleneck: Enterprise"))
    const r = applyFactChanges(SALES, [{ field: "product.bottleneck", value: "Hiring a second baker" }], TAG)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    onlyLineChanged(SALES, r.text, target)
    expect(r.text.split("\n")[target]).toBe(`  bottleneck: "Hiring a second baker" # source: ${TAG}`)
    // A line over 80 characters elsewhere is untouched (a naive re-serialise re-folds it).
    expect(r.text).toContain("      job_to_be_done: Modernize operational tooling with predictable procurement and secure vendor compliance\n")
  })

  it("changes only the target line of the real starter shape, comments kept", () => {
    const target = STARTER.split("\n").findIndex((l) => l.includes("job_to_be_done:"))
    const r = applyFactChanges(STARTER, [{ field: "customer.segments.0.job_to_be_done", value: "Cakes for weddings" }], TAG)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    onlyLineChanged(STARTER, r.text, target)
    expect(r.text).toContain("      # The job they're hiring you for — in their words, not your feature list.\n")
    expect(facts(r.text)["customer.segments.0.job_to_be_done"]).toBe("Cakes for weddings")
  })

  it("a naive Document round trip would fail the same identity check", () => {
    const doc = parseDocument(SALES)
    doc.setIn(["product", "bottleneck"], "Hiring a second baker")
    const naive = doc.toString()
    const changed = SALES.split("\n").filter((line, i) => naive.split("\n")[i] !== line)
    expect(changed.length).toBeGreaterThan(1)
  })

  it.each(["Price: 120 # pp", '"quoted"', "- dash", "C:\\x", "it's {braced} & [listed]"])("stores %s literally and the file still parses", (value) => {
    const r = applyFactChanges(SALES, [{ field: "product.offerings.0.pricing", value }], TAG)
    expect(r.ok).toBe(true)
    if (r.ok) expect(facts(r.text)["product.offerings.0.pricing"]).toBe(value)
  })

  it("ends the changed line with a # source: comment that findSources counts", () => {
    const r = applyFactChanges(SALES, [{ field: "product.bottleneck", value: "Hiring" }], TAG)
    if (!r.ok) throw new Error("refused")
    const patch = createTwoFilesPatch("a/" + COMPANY_FILE, "b/" + COMPANY_FILE, SALES, r.text, undefined, undefined, { context: 0 })
    const log = `\x1e${"a".repeat(40)}\x1fSave to company file: What's holding the business back\x1f\x1f${patch}`
    expect(findSources(log)).toEqual({ state: "tracked", sourced: 1, unsourced: 0 })
  })

  it("keeps a CRLF file's line endings", () => {
    const crlf = "company_summary:\r\n  domain: old # was\r\n  name: Acme\r\n"
    const r = applyFactChanges(crlf, [{ field: "company_summary.domain", value: "new" }], TAG)
    expect(r.ok && r.text).toBe(`company_summary:\r\n  domain: "new" # source: ${TAG}\r\n  name: Acme\r\n`)
  })

  it("fills an empty value without gluing it to the colon", () => {
    const r = applyFactChanges("a:\nb: x\n", [{ field: "a", value: "y" }], TAG)
    expect(r.ok && r.text).toBe(`a: "y" # source: ${TAG}\nb: x\n`)
  })

  it("refuses a block scalar, a flow list item and a value spread over lines rather than guessing", () => {
    expect(applyFactChanges("a: |\n  block\n", [{ field: "a", value: "x" }], TAG)).toEqual({ ok: false, reason: "unsafe" })
    expect(applyFactChanges("a: [x, y]\n", [{ field: "a.0", value: "z" }], TAG)).toEqual({ ok: false, reason: "unsafe" })
    expect(applyFactChanges("a: one\n  two\n", [{ field: "a", value: "z" }], TAG)).toEqual({ ok: false, reason: "unsafe" })
    expect(applyFactChanges("a: one\n", [{ field: "missing", value: "z" }], TAG)).toEqual({ ok: false, reason: "unsafe" })
  })

  it("appends a fact with no field to other_facts, creating the list at the end of the file", () => {
    const r = applyFactChanges(SALES, [{ field: OTHER_FACTS_KEY, value: "We close on Sundays" }], TAG)
    if (!r.ok) throw new Error("refused")
    expect(r.text.startsWith(SALES)).toBe(true)
    expect(r.text.slice(SALES.length)).toBe(`other_facts:\n  - "We close on Sundays" # source: ${TAG}\n`)
    const next = applyFactChanges(r.text, [{ field: OTHER_FACTS_KEY, value: "Cash only" }], TAG)
    if (!next.ok) throw new Error("refused")
    expect(next.text.endsWith(`  - "We close on Sundays" # source: ${TAG}\n  - "Cash only" # source: ${TAG}\n`)).toBe(true)
    expect(facts(next.text)["other_facts.1"]).toBe("Cash only")
  })

  it("appends to a file with no final newline without touching its last line", () => {
    const r = applyFactChanges("a: b", [{ field: OTHER_FACTS_KEY, value: "x" }], TAG)
    expect(r.ok && r.text).toBe(`a: b\nother_facts:\n  - "x" # source: ${TAG}\n`)
  })
})

describe("starterCompanyFile (AC9)", () => {
  it("is the wizard's shape with only the business name filled", () => {
    const f = facts(starterCompanyFile("Acme Bakes", STARTER, "2026-11-05"))
    expect(f["company_summary.name"]).toBe("Acme Bakes")
    const filled = Object.entries(f).filter(([, v]) => !isUnfilled(v)).map(([k]) => k)
    expect(filled).toEqual(["company_summary.name"])
    expect(Object.keys(f)).toEqual(expect.arrayContaining(["company_summary.domain", "customer.segments.0.job_to_be_done", "product.bottleneck"]))
  })
})

describe("fieldLabel", () => {
  it("names wizard fields plainly and falls back to words for the rest", () => {
    expect(fieldLabel("company_summary.domain")).toBe("What the business does")
    expect(fieldLabel("customer.segments.0.job_to_be_done")).toBe("Customers · group 1 · job to be done")
    expect(fieldLabel(OTHER_FACTS_KEY)).toBe("Other things to know about the business")
    expect(fieldLabel("other_facts.3")).toBe("Other things to know about the business")
  })
})

describe("isUnfilled", () => {
  it("treats empty and every <<TODO>> form as the same unfilled value", () => {
    for (const v of [null, undefined, "", "  ", "<<TODO>>", "<<TODO: short-slug>>"]) expect(isUnfilled(v)).toBe(true)
    expect(isUnfilled("Acme")).toBe(false)
    expect(isUnfilled("<<TODO>> but more")).toBe(false)
  })
})
