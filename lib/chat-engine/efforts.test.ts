import { describe, expect, it } from "vitest"
import type { ModelOption } from "./catalog"
import { groupEfforts, splitEffort, variantId } from "./efforts"

const row = (id: string, label: string, efforts: string[] = []): ModelOption => ({ id, label, efforts, suggested: true, supportsAuto: true })
// What codex-acp and `agy acp` reported on 2026-12-21, in their order.
const CODEX = ["low", "medium", "high", "xhigh", "max"].flatMap((e) => [row(`gpt-6-luna[${e}]`, `6 Luna (${e})`)])
const AGY = [
  row("gemini-helium-high", "Gemini Helium (High)"),
  row("gemini-helium-xhigh", "Gemini Helium (XHigh)"),
  row("gemini-helium-medium", "Gemini Helium (Medium)"),
  row("gemini-helium-low", "Gemini Helium (Low)"),
  row("gemini-4-hydrogen-high", "Gemini Hydrogen (High)"),
  row("gemini-4-hydrogen-low", "Gemini Hydrogen (Low)"),
]

describe("splitEffort", () => {
  it("reads Codex's bracket and Antigravity's dash, and never splits a version number or a non-level word", () => {
    expect(splitEffort("gpt-6-luna[xhigh]")).toEqual({ model: "gpt-6-luna", effort: "xhigh" })
    expect(splitEffort("gemini-helium-XHigh")).toEqual({ model: "gemini-helium", effort: "xhigh" })
    expect(splitEffort("claude-sonnet-4-6")).toBeNull()
    expect(splitEffort("gemini-4-flash")).toBeNull()
    expect(splitEffort("opus")).toBeNull()
  })
})

describe("groupEfforts", () => {
  it("folds each family into one model whose levels are its efforts, in the picker's order, as Claude Code reports them", () => {
    expect(groupEfforts(CODEX)).toEqual([row("gpt-6-luna", "6 Luna", ["low", "medium", "high", "xhigh", "max"])])
    expect(groupEfforts(AGY)).toEqual([row("gemini-helium", "Gemini Helium", ["low", "medium", "high", "xhigh"]), row("gemini-4-hydrogen", "Gemini Hydrogen", ["low", "high"])])
  })

  it("leaves a lone level, a family whose plain id is listed too, and Claude Code's own rows as they were", () => {
    const lone = [row("x-max", "X Max"), row("y", "Y")]
    expect(groupEfforts(lone)).toEqual(lone)
    const plain = [row("m", "M"), row("m[low]", "M (low)"), row("m[high]", "M (high)")]
    expect(groupEfforts(plain)).toEqual(plain)
    const claude = [row("opus", "Opus 5.5", ["low", "high"]), row("opus-low", "Opus low", ["low"])]
    expect(groupEfforts(claude)).toEqual(claude)
  })
})

describe("variantId", () => {
  const ids = CODEX.map((m) => m.id)
  it("hands the agent the reported variant for a model and level, High when no level was saved", () => {
    expect(variantId(ids, "gpt-6-luna", "low")).toBe("gpt-6-luna[low]")
    expect(variantId(ids, "gpt-6-luna", undefined)).toBe("gpt-6-luna[high]")
    expect(variantId(ids, "gpt-6-luna", "minimal")).toBe("gpt-6-luna[low]")
  })

  it("passes through an id the agent reported as is (a choice saved before grouping), and an unknown one for the agent to refuse", () => {
    expect(variantId(ids, "gpt-6-luna[max]", "low")).toBe("gpt-6-luna[max]")
    expect(variantId(ids, "gone", "low")).toBe("gone")
    expect(variantId([], "gemini-4-neon-low", undefined)).toBe("gemini-4-neon-low")
  })
})
