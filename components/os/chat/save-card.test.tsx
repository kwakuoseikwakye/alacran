import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock("@/lib/memory-core/actions", () => ({ keepMemoryProposal: vi.fn(), discardMemoryProposal: vi.fn() }))

import { SaveCard, cardMode } from "./save-card"
import type { ProposalView } from "@/lib/memory-core/proposals"

const proposal = (over: Partial<ProposalView> = {}): ProposalView => ({
  id: "p1",
  status: "pending",
  changes: [{ field: "company_summary.domain", label: "What the business does", was: "<<TODO>>", wasText: "Not filled in yet", now: "We bake wedding cakes" }],
  because: "you said so",
  outside: false,
  createdAt: "2026-11-05T10:00:00Z",
  ...over,
})

const render = (p: ProposalView) => renderToStaticMarkup(React.createElement(SaveCard, { companyId: "acme", proposal: p }))

describe("SaveCard (AC28)", () => {
  it("asks plainly, strikes through what the file says now, shows what it would say and why, with Keep, Change and Discard", () => {
    const out = render(proposal())
    expect(out).toContain("Save to your company file?")
    expect(out).toContain("<dt>What the business does</dt>")
    expect(out).toContain("<s>Not filled in yet</s>")
    expect(out).not.toContain("&lt;&lt;TODO")
    expect(out).toContain("We bake wedding cakes")
    expect(out).toContain("Because: you said so")
    for (const label of ["Keep", "Change", "Discard"]) expect(out).toMatch(new RegExp(`<button[^>]*type="button"[^>]*>${label}</button>`))
  })

  it("shows its real state once decided, with nothing left to press", () => {
    const kept = render(proposal({ status: "kept" }))
    expect(kept).toContain("Saved to your company file")
    expect(kept).not.toContain(">Keep<")
    expect(render(proposal({ status: "discarded" }))).toContain("Not saved")
  })

  it("presents words as the person's only when a verified quote is set (AC29)", () => {
    expect(render(proposal())).not.toContain("You said")
    expect(render(proposal({ quote: "we bake wedding cakes" }))).toContain("You said: “we bake wedding cakes”")
  })

  it("says plainly when it came from a message someone sent (AC30)", () => {
    expect(render(proposal({ outside: true }))).toContain("This may have come from a message someone sent, not from you.")
    expect(render(proposal())).not.toContain("message someone sent")
  })
})

// AC16: a settled card stays in the chat as a one-line record.
describe("SaveCard once settled", () => {
  it("is one line: what happened and what it was about, no list and no buttons", () => {
    const out = render(proposal({ status: "kept" }))
    expect(out).toMatch(/class="save-card save-card-settled"/)
    expect(out).toContain("Saved to your company file · What the business does")
    expect(out).not.toContain("<dl")
    expect(out).not.toContain("<button")
  })

  it("keeps the outside marker", () => {
    expect(render(proposal({ status: "discarded", outside: true }))).toContain("From a message someone sent.")
    expect(render(proposal({ status: "discarded" }))).not.toContain("message someone sent")
  })
})

describe("cardMode (AC18)", () => {
  it("an open editor stays open across a refresh while the fact still waits, and closes only on a decision", () => {
    expect(cardMode("editing", "pending")).toBe("editing")
    expect(cardMode("view", "pending")).toBe("view")
    expect(cardMode("editing", "kept")).toBe("decided")
    expect(cardMode("editing", "discarded")).toBe("decided")
  })
})
