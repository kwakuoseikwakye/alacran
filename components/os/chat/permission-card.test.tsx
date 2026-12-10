import { describe, it, expect, vi } from "vitest"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
globalThis.React = React

import { PermissionCard } from "./permission-card"
import type { ChatCard } from "@/lib/chat/thread"

type Card = Extract<ChatCard, { kind: "permission" }>
const card = (over: Partial<Card> = {}): Card => ({ kind: "permission", requestId: "r1", stepId: "t1", verb: "edit", target: "notes/plan.md", outcome: "pending", ...over })
const PROTECTED = ["secrets/", ".alacran/memory/", "notes/company/messages/"]
const html = (c: Card) => renderToStaticMarkup(<PermissionCard card={c} protectedPaths={PROTECTED} onAnswer={() => {}} />)
const text = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'")

describe("PermissionCard", () => {
  it('pending reads "Your assistant wants to <verb> <target>", with Deny and Allow', () => {
    const out = html(card())
    expect(text(out)).toContain("Your assistant wants to edit notes/plan.md")
    expect(out).toMatch(/<button[^>]*>Deny<\/button>/)
    expect(out).toMatch(/<button[^>]*>Allow<\/button>/)
  })

  it("shows the change an edit asks to make, so Allow covers what was shown", () => {
    const out = renderToStaticMarkup(<PermissionCard card={card()} protectedPaths={PROTECTED} diff={{ before: "old line", after: "new line" }} onAnswer={() => {}} />)
    expect(out).toContain("old line")
    expect(out).toContain("new line")
    expect(html(card())).not.toContain("<pre")
  })

  it("Allow and Deny answer with true and false", () => {
    const onAnswer = vi.fn()
    const tree = PermissionCard({ card: card(), protectedPaths: PROTECTED, onAnswer }) as React.ReactElement<{ children: React.ReactNode }>
    const buttons: Array<React.ReactElement<{ onClick: () => void; children: string }>> = []
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (React.isValidElement(n)) {
        if (n.type === "button") buttons.push(n as never)
        walk((n.props as { children?: unknown }).children)
      }
    }
    walk(tree)
    buttons.find((b) => b.props.children === "Allow")!.props.onClick()
    buttons.find((b) => b.props.children === "Deny")!.props.onClick()
    expect(onAnswer.mock.calls).toEqual([[true], [false]])
  })

  it.each([
    ["allowed", "Allowed"],
    ["denied", "Denied"],
    ["expired", "Expired"],
  ] as const)("settled %s is one line, and buttons disappear once a card is settled", (outcome, word) => {
    const out = html(card({ outcome }))
    expect(text(out)).toContain(word)
    expect(out).not.toContain("<button")
    expect(out.match(/<p>/g)).toHaveLength(1)
  })

  it('a command naming a protected path highlights it and says "This names a protected file."', () => {
    const out = html(card({ verb: "run", target: "cat secrets/stripe.key" }))
    expect(out).toContain("<mark>secrets/</mark>")
    expect(text(out)).toContain("This names a protected file.")
    const plain = html(card({ verb: "run", target: "git status" }))
    expect(plain).not.toContain("<mark>")
    expect(plain).not.toContain("protected file")
  })

  it("only a command is checked: a file step's target is shown as it is", () => {
    expect(html(card({ verb: "edit", target: "notes/company/messages/x.md" }))).not.toContain("protected file")
  })
})
