import { describe, it, expect } from "vitest"
import { claudeMemoryDir } from "./claude-memory"

describe("claudeMemoryDir", () => {
  it("encodes every non-alphanumeric character under HOME/.claude", () =>
    expect(claudeMemoryDir("/Users/a/b.c d", { HOME: "/h" })).toBe("/h/.claude/projects/-Users-a-b-c-d/memory"))
  it("prefers CLAUDE_CONFIG_DIR", () =>
    expect(claudeMemoryDir("/Users/a/b.c d", { CLAUDE_CONFIG_DIR: "/cfg", HOME: "/h" })).toBe("/cfg/projects/-Users-a-b-c-d/memory"))
})
