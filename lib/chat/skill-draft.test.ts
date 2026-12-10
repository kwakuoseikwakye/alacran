import { describe, it, expect } from "vitest"
import { chatHadOutsideText, MAX_DRAFT_BYTES, parseSkillDraft, skillFrontmatter, storedSkillDraft } from "./skill-draft"
import type { AssistantTurn, ChatCard, ChatTurn } from "./thread"

const block = (o: object) => JSON.stringify(o)
const good = { name: "Weekly invoices", description: "When a bill is due.", files: { "SKILL.md": "# Invoices\n\nSend nothing; draft it.\n", "refs/terms.md": "Net 30.\n" } }

// AC27: the draft is checked when it arrives, before anything is kept.
describe("parseSkillDraft", () => {
  it("accepts a valid block, fenced or not", () => {
    expect(parseSkillDraft(block(good))).toEqual({ title: "Weekly invoices", description: "When a bill is due.", files: good.files })
    expect(parseSkillDraft("```json\n" + block(good) + "\n```")).not.toBeNull()
  })

  it("drops the model's own frontmatter from SKILL.md: the app writes name and description", () => {
    const withFm = { ...good, files: { "SKILL.md": "---\nname: x\nallowed-tools: Bash\n---\n# Invoices\n" } }
    expect(parseSkillDraft(block(withFm))?.files["SKILL.md"]).toBe("# Invoices\n")
  })

  it("returns null for anything off", () => {
    const files = (f: Record<string, string>) => block({ ...good, files: f })
    const bad = [
      "not json",
      block({ ...good, name: " " }),
      block({ ...good, name: undefined }),
      block({ ...good, description: "" }),
      block({ ...good, description: "x".repeat(161) }),
      block({ ...good, description: "two\nlines" }),
      files({ "README.md": "x" }),
      files({ "SKILL.md": "x", "x.txt": "x" }),
      files({ "SKILL.md": "x", "../x.md": "x" }),
      files({ "SKILL.md": "x", "/x.md": "x" }),
      files({ "SKILL.md": "x", "a/b/c.md": "x" }),
      files({ "SKILL.md": "x", ".x.md": "x" }),
      files({ "SKILL.md": "x", "sub/SKILL.md": "x" }),
      files({ "SKILL.md": "x", "skill.md": "x" }),
      files({ "SKILL.md": "x", "a.md": "x", "A.md": "y" }),
      files({ "SKILL.md": "x", "a.md": "x", "a.md/b.md": "y" }),
      files(Object.fromEntries(["SKILL.md", "1.md", "2.md", "3.md", "4.md", "5.md", "6.md"].map((k) => [k, "x"]))),
      files({ "SKILL.md": "x".repeat(MAX_DRAFT_BYTES + 1) }),
      files({ "SKILL.md": "é".repeat(MAX_DRAFT_BYTES / 2 + 1) }),
      files({ "SKILL.md": "a\u0000b" }),
      files({ "SKILL.md": "pay ‮evil" }),
      files({ "SKILL.md": "hid​den" }),
      files({ "SKILL.md": "---\nname: x\n---\n  \n" }),
      block({ ...good, description: "When​ due." }),
      // One per class the card could not show (code and security review, round 1). Tag characters are astral.
      ...[
        "\u{E0041}\u{E006C}\u{E0077}", // tag characters: invisible ASCII ("Alw")
        "\u2060", "\u2062", // word joiner, invisible operator
        "\u00ad", // soft hyphen
        "\u061c", // Arabic letter mark (bidi)
        "\u2028", "\u2029", // line and paragraph separators
        "\u0085", // C1 control
        "\ufe0f", "\u{E0100}", // variation selectors
        "\u115f", "\u1160", "\u3164", "\uffa0", // Hangul fillers
        "\ue000", // private use
        "\ud800", // lone surrogate
      ].flatMap((c) => [files({ "SKILL.md": `a${c}b` }), files({ "SKILL.md": "x", "refs/a.md": `a${c}b` }), block({ ...good, description: `When${c} due.` })]),
    ]
    for (const b of bad) expect(parseSkillDraft(b), b).toBeNull()
  })

  it("keeps tabs, newlines and carriage returns, and six files exactly", () => {
    const six = Object.fromEntries(["SKILL.md", "1.md", "2.md", "3.md", "4.md", "refs/5.md"].map((k) => [k, "a\tb\r\nc\n"]))
    expect(parseSkillDraft(block({ ...good, files: six }))).not.toBeNull()
  })

  it("keeps ordinary visible text in any script", () => {
    const text = "# Café — 日本語, عربى, 한국어 ✓ ✔ “quoted”\n"
    expect(parseSkillDraft(block({ ...good, description: "When the café's bill is due.", files: { "SKILL.md": text } }))).not.toBeNull()
  })
})

describe("storedSkillDraft", () => {
  const files = { "SKILL.md": `${skillFrontmatter("invoices", "When a bill is due.")}\n# Invoices\n`, "refs/terms.md": "Net 30.\n" }
  it("accepts the record exactly as composed", () => {
    expect(storedSkillDraft("invoices", { description: "When a bill is due.", files })).toEqual({ description: "When a bill is due.", files })
  })

  it("refuses a name that climbs, a tampered file, frontmatter that isn't the app's, and a credential", () => {
    expect(storedSkillDraft("../x", { description: "When a bill is due.", files })).toBeNull()
    expect(storedSkillDraft("invoices", { description: "When a bill is due.", files: { ...files, "../x.md": "x" } })).toBeNull()
    expect(storedSkillDraft("invoices", { description: "When a bill is due.", files: { ...files, "SKILL.md": "---\nname: invoices\nallowed-tools: Bash\n---\n" } })).toBeNull()
    expect(storedSkillDraft("other", { description: "When a bill is due.", files })).toBeNull()
    expect(storedSkillDraft("invoices", { description: "When a bill is due.", files: { ...files, "k.md": `key sk-ant-${"a".repeat(40)}` } })).toBeNull()
    // The same invisible-character rule on Approve: a stored record edited after the draft was shown.
    expect(storedSkillDraft("invoices", { description: "When a bill is due.", files: { ...files, "refs/terms.md": "Net 30.\u{E0041}\n" } })).toBeNull()
  })
})

describe("chatHadOutsideText", () => {
  const answer = (over: Partial<AssistantTurn> = {}, cards: ChatCard[] = []): ChatTurn => ({
    v: 1, id: "a", role: "assistant", replyTo: "u", status: "finished", text: "", sources: [], cards, executorId: "claude-code", at: "", ...over,
  })
  const user: ChatTurn = { v: 1, id: "u", role: "user", text: "hi", at: "" }
  it("is true for a tainted turn and for any card the app marked outside", () => {
    expect(chatHadOutsideText([user, answer({ tainted: true })])).toBe(true)
    expect(chatHadOutsideText([answer({}, [{ kind: "action", actionId: "x", summary: "s", outside: true }])])).toBe(true)
    expect(chatHadOutsideText([answer({}, [{ kind: "job", proposal: { companyId: "a", commandId: "digest", label: "d", fields: {} }, outside: true }])])).toBe(true)
    const proposal = { id: "p", status: "pending", changes: [], because: "", outside: true, createdAt: "" } as never
    expect(chatHadOutsideText([answer({}, [{ kind: "fact", proposal }])])).toBe(true)
  })

  it("is false otherwise", () => {
    expect(chatHadOutsideText([])).toBe(false)
    expect(chatHadOutsideText([user, answer({}, [{ kind: "note", text: "x" }, { kind: "action", actionId: "x", summary: "s" }])])).toBe(false)
  })
})
