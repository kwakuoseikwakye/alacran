import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { GateCard } from "./gate-card"
import type { ChatCard } from "@/lib/chat/thread"

type Card = Extract<ChatCard, { kind: "gate" }>
const card = (over: Partial<Card> = {}): Card => ({
  kind: "gate", id: "g1", row: "publication", title: "Email the new prices to Acme", draft: "Hi Ama,\nOur prices change on 1 January.", next: "I'll send it from your Gmail.", outcome: "pending", ...over,
})
const html = (c: Card) => renderToStaticMarkup(<GateCard card={c} onSettle={() => {}} />)
const text = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'")

describe("GateCard", () => {
  it('a header "Stop at the gate · <Row label>" and the title', () => {
    const out = html(card())
    expect(text(out)).toContain("Stop at the gate · Publication")
    expect(out).toContain("<h3>Email the new prices to Acme</h3>")
  })

  it('a collapsible "The draft", closed', () => {
    const out = html(card())
    expect(out).toMatch(/<details class="gate-card-draft"><summary>The draft<\/summary><div>Hi Ama,\nOur prices change on 1 January\.<\/div><\/details>/)
  })

  it('"If you approve: <next>", and the buttons "Not now" and "Approve"', () => {
    const out = html(card())
    expect(text(out)).toContain("If you approve: I'll send it from your Gmail.")
    expect(out).toMatch(/<button[^>]*>Not now<\/button><button[^>]*>Approve<\/button>/)
  })

  it("Approve and Not now settle with true and false", () => {
    const onSettle = vi.fn()
    const buttons: Array<React.ReactElement<{ onClick: () => void; children: string }>> = []
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (React.isValidElement(n)) {
        if (n.type === "button") buttons.push(n as never)
        walk((n.props as { children?: unknown }).children)
      }
    }
    walk(GateCard({ card: card(), onSettle }))
    buttons.find((b) => b.props.children === "Approve")!.props.onClick()
    buttons.find((b) => b.props.children === "Not now")!.props.onClick()
    expect(onSettle.mock.calls).toEqual([[true], [false]])
  })

  it.each([
    ["approved", "Approved"],
    ["not-now", "Not now"],
  ] as const)("settled %s reads %s, and the buttons disappear", (outcome, word) => {
    const out = html(card({ outcome }))
    expect(text(out)).toContain(`${word} · Email the new prices to Acme`)
    expect(out).not.toContain("<button")
    expect(out).not.toContain("The draft")
  })

  it("every row has its label", () => {
    for (const [row, label] of [["money", "Money"], ["contracts", "Contracts"], ["irreversible", "Irreversible operations"], ["credentials", "Credentials"]] as const) {
      expect(text(html(card({ row })))).toContain(`Stop at the gate · ${label}`)
    }
  })
})
