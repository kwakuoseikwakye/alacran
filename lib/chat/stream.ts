/**
 * Reads Claude Code's `--output-format stream-json --verbose
 * --include-partial-messages` output, one JSON event per line.
 *
 * The flags are listed by the installed 2.1.317; the live event shape is a
 * parked check, so this reads defensively: any line that is not JSON is
 * ignored, partial `text_delta`s are the answer as it is written, and the
 * finished `assistant` messages stand in only when no delta ever arrived.
 *
 * Usage and rate-limit events are KEPT rather than dropped; lib/chat/ai-limits.ts
 * reads the `rate_limit_event`s among them into the AI menu's usage reading.
 */
export type ClaudeResult = { text?: string; isError: boolean; subtype?: string; usage?: unknown }

export type ClaudeStreamParser = {
  push: (chunk: string) => void
  end: () => void
  /** The answer so far. */
  text: () => string
  result: () => ClaudeResult | null
  usageEvents: () => unknown[]
  /** An `mcp__` tool_use block appeared: a connected tool ran (or was tried) during this answer. */
  usedMcpTool: () => boolean
}

type Event = { type?: string; event?: { type?: string; content_block?: { type?: string; name?: unknown }; delta?: { type?: string; text?: unknown } }; message?: { content?: unknown }; result?: unknown; is_error?: unknown; subtype?: unknown; usage?: unknown }

export function createClaudeStreamParser(): ClaudeStreamParser {
  let buffer = ""
  let deltas = ""
  let sawDelta = false
  let newBlock = false
  const assistantTexts: string[] = []
  let result: ClaudeResult | null = null
  const usage: unknown[] = []
  let usedMcp = false
  const isMcpUse = (b: { type?: string; name?: unknown } | undefined) => b?.type === "tool_use" && typeof b.name === "string" && b.name.startsWith("mcp__")

  const read = (line: string) => {
    let o: Event
    try {
      o = JSON.parse(line) as Event
    } catch {
      return
    }
    if (!o || typeof o !== "object") return
    if (typeof o.type === "string" && /rate.?limit|usage/i.test(o.type)) usage.push(o)
    if (o.type === "stream_event" && o.event) {
      const ev = o.event
      if (ev.type === "message_start" || ev.type === "content_block_start") newBlock = true
      if (ev.type === "content_block_start" && isMcpUse(ev.content_block)) usedMcp = true
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && typeof ev.delta.text === "string") {
        // A second text block (after a tool call, say) starts a new paragraph.
        if (newBlock && deltas.trim() && !deltas.endsWith("\n\n")) deltas += "\n\n"
        newBlock = false
        deltas += ev.delta.text
        sawDelta = true
      }
    } else if (o.type === "assistant" && Array.isArray(o.message?.content)) {
      if ((o.message.content as Array<{ type?: string; name?: unknown }>).some(isMcpUse)) usedMcp = true
      const text = (o.message.content as Array<{ type?: string; text?: unknown }>)
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("")
      if (text.trim()) assistantTexts.push(text)
    } else if (o.type === "result") {
      result = {
        ...(typeof o.result === "string" ? { text: o.result } : {}),
        isError: o.is_error === true,
        ...(typeof o.subtype === "string" ? { subtype: o.subtype } : {}),
        ...(o.usage !== undefined ? { usage: o.usage } : {}),
      }
      if (o.usage !== undefined) usage.push({ type: "result.usage", usage: o.usage })
    }
  }

  const drain = (all: boolean) => {
    const lines = buffer.split("\n")
    buffer = all ? "" : (lines.pop() ?? "")
    for (const line of lines) if (line.trim()) read(line.trim())
  }

  return {
    push(chunk) {
      buffer += chunk
      drain(false)
    },
    end() {
      drain(true)
    },
    text() {
      if (sawDelta) return deltas
      if (assistantTexts.length > 0) return assistantTexts.join("\n\n")
      return result?.text ?? ""
    },
    result: () => result,
    usageEvents: () => usage,
    usedMcpTool: () => usedMcp,
  }
}

/** Colour and cursor codes a CLI prints for a terminal; meaningless in a chat bubble. */
export function stripAnsi(text: string): string {
  return text.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b[@-Z\\-_]/g, "")
}
