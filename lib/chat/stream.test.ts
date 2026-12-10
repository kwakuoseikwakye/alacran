import { describe, it, expect } from "vitest"
import { createClaudeStreamParser, stripAnsi } from "./stream"
import { parseChatAnswer, visibleAnswerText } from "@/lib/assistant/action-envelope"

const line = (o: object) => JSON.stringify(o) + "\n"
const delta = (text: string) => line({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } })
const blockStart = () => line({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } } })

describe("createClaudeStreamParser", () => {
  it("collects the answer from partial text deltas as they arrive, across awkward chunk boundaries", () => {
    const p = createClaudeStreamParser()
    const raw = line({ type: "system", subtype: "init" }) + blockStart() + delta("Hello") + delta(", world")
    const seen: string[] = []
    for (let i = 0; i < raw.length; i += 7) {
      p.push(raw.slice(i, i + 7))
      seen.push(p.text())
    }
    p.end()
    expect(p.text()).toBe("Hello, world")
    expect(seen.filter(Boolean).length).toBeGreaterThan(1)
  })

  it("puts a blank line between two text blocks (text, a tool call, more text)", () => {
    const p = createClaudeStreamParser()
    p.push(blockStart() + delta("Let me look."))
    p.push(line({ type: "stream_event", event: { type: "message_start" } }) + blockStart() + delta("Here it is."))
    p.end()
    expect(p.text()).toBe("Let me look.\n\nHere it is.")
  })

  it("ignores lines that are not JSON, and falls back to whole assistant messages only when no delta came", () => {
    const p = createClaudeStreamParser()
    p.push("warning: something\n" + line({ type: "assistant", message: { content: [{ type: "text", text: "Whole answer" }, { type: "tool_use" }] } }))
    p.end()
    expect(p.text()).toBe("Whole answer")
    const q = createClaudeStreamParser()
    q.push(blockStart() + delta("Streamed") + line({ type: "assistant", message: { content: [{ type: "text", text: "Streamed" }] } }))
    q.end()
    expect(q.text()).toBe("Streamed")
  })

  it("keeps the result and every usage or rate-limit event, for the usage meter", () => {
    const p = createClaudeStreamParser()
    p.push(line({ type: "rate_limit_event", rate_limit_info: { resetsAt: 1 } }))
    p.push(line({ type: "result", subtype: "success", is_error: false, result: "Done", usage: { output_tokens: 5 } }))
    p.end()
    expect(p.result()).toEqual({ text: "Done", isError: false, subtype: "success", usage: { output_tokens: 5 } })
    expect(p.usageEvents()).toEqual([{ type: "rate_limit_event", rate_limit_info: { resetsAt: 1 } }, { type: "result.usage", usage: { output_tokens: 5 } }])
    expect(p.text()).toBe("Done")
  })

  it("reads an error result as an error", () => {
    const p = createClaudeStreamParser()
    p.push(line({ type: "result", subtype: "error_during_execution", is_error: true, result: "Claude AI usage limit reached|1790000000" }))
    p.end()
    expect(p.result()?.isError).toBe(true)
  })
})

describe("stripAnsi", () => {
  it("removes colour and cursor codes", () => {
    expect(stripAnsi("\x1b[1;32mHello\x1b[0m \x1b]0;title\x07there")).toBe("Hello there")
  })
})

const ANSWER = `Here is **what I found**.

<fact_proposal>{"field":"company_summary.domain","value":"We bake cakes","reason":"you said so","quote":"we bake cakes"}</fact_proposal>
- One
- Two
<action_proposal>
{"companyId":"x","commandId":"digest","label":"Weekly digest","fields":{}}
</action_proposal>
That's all.
<sources>
docs/decisions/2026-10-12-pricing.md
- notes/company/sessions/2026-11-01-call.md
</sources>`

describe("visibleAnswerText (AC23)", () => {
  it("never shows tag text at any split point, and every prefix's text is a prefix of the final", () => {
    const final = visibleAnswerText(ANSWER)
    expect(final).toBe("Here is **what I found**.\n\n- One\n- Two\n\nThat's all.")
    for (let i = 0; i <= ANSWER.length; i++) {
      const shown = visibleAnswerText(ANSWER.slice(0, i))
      expect(final.startsWith(shown), `split at ${i}: ${JSON.stringify(shown.slice(-20))}`).toBe(true)
      expect(shown).not.toMatch(/<\/?(fact|action|sour)|field"|companyId|docs\/decisions/)
    }
  })
})

describe("parseChatAnswer", () => {
  it("separates the text, the job card, the facts and the sources", () => {
    const parsed = parseChatAnswer(ANSWER)
    expect(parsed.text).toBe(visibleAnswerText(ANSWER))
    expect(parsed.action).toMatchObject({ commandId: "digest", label: "Weekly digest" })
    expect(parsed.facts).toEqual([{ field: "company_summary.domain", value: "We bake cakes", reason: "you said so", quote: "we bake cakes" }])
    expect(parsed.sources).toEqual(["docs/decisions/2026-10-12-pricing.md", "notes/company/sessions/2026-11-01-call.md"])
  })

  it("drops malformed blocks and keeps at most three facts", () => {
    const fact = (v: string) => `<fact_proposal>{"field":"a","value":"${v}","reason":"r"}</fact_proposal>`
    const parsed = parseChatAnswer(`Hi ${fact("1")}${fact("2")}<fact_proposal>{broken</fact_proposal>${fact("3")}${fact("4")}<fact_proposal>{"field":"a"}</fact_proposal>`)
    expect(parsed.facts.map((f) => f.value)).toEqual(["1", "2", "3"])
    expect(parsed.text).toBe("Hi")
    expect(parsed.action).toBeNull()
  })
})
