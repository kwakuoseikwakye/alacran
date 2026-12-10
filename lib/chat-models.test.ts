import { describe, it, expect } from "vitest"
import { AI_EXECUTORS, listAiExecutors, type AiExecutorBuildArgsInput } from "./ai-executors"

const CLAUDE_DEFAULT = [
  "-p", "PROMPT",
  "--allowedTools", "Read,Grep,Glob,Edit(.alacran-never-written/**)",
  "--disallowedTools", "Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Read(./notes/company/messages/**),Read(./notes/company/email-checks/**),Read(./secrets/**)",
  "--permission-mode", "manual",
  "--output-format", "stream-json", "--verbose",
  "--include-partial-messages", "--no-session-persistence",
  "--strict-mcp-config",
  "--restricted", "--permission-prompts", "none",
]
const INPUT: AiExecutorBuildArgsInput = { prompt: "P", editScopePattern: "notes/**", bashPatterns: [] }

// AC9: two required, nullable answers per executor.
describe("chat models and usage source are answered by every executor", () => {
  it("every executor carries both fields, as its own key", () => {
    for (const e of listAiExecutors()) {
      expect(Object.hasOwn(e, "chatModels"), e.id).toBe(true)
      expect(Object.hasOwn(e, "chatUsageSource"), e.id).toBe(true)
    }
  })

  it("Claude Code lists the measured aliases and reads its rate-limit events; the other four are null", () => {
    expect(AI_EXECUTORS["claude-code"].chatModels?.map((m) => m.id)).toEqual(["fable", "opus", "sonnet"])
    expect(AI_EXECUTORS["claude-code"].chatUsageSource).toBe("claude-rate-limit-event")
    for (const id of ["kiro", "kimi", "codex", "google-antigravity"] as const) {
      expect(AI_EXECUTORS[id].chatModels, id).toBeNull()
      expect(AI_EXECUTORS[id].chatUsageSource, id).toBeNull()
    }
    expect(listAiExecutors().flatMap((e) => e.chatModels ?? []).map((m) => m.id)).not.toContain("default")
  })
})

// AC7, AC8: --model only when a listed alias is chosen, and only on Claude Code's chat.
describe("the chat's model choice reaches argv only where it should", () => {
  const claude = AI_EXECUTORS["claude-code"].chatArgs!

  it("Claude Code: a chosen alias is the last two tokens; Default is byte-identical to today", () => {
    expect(claude("PROMPT", { model: "opus" })).toEqual([...CLAUDE_DEFAULT, "--model", "opus"])
    expect(claude("PROMPT")).toEqual(CLAUDE_DEFAULT)
    expect(claude("PROMPT", {})).toEqual(CLAUDE_DEFAULT)
  })

  it("an alias Claude Code doesn't list, or anything shaped like a second argument, adds nothing", () => {
    for (const model of ["haiku", "opus; x", "--dangerously-skip-permissions", ""]) expect(claude("PROMPT", { model })).toEqual(CLAUDE_DEFAULT)
  })

  it("buildArgs, streamingRunArgs and routineModelArgs are unchanged", () => {
    const c = AI_EXECUTORS["claude-code"]
    expect(c.buildArgs(INPUT)).not.toContain("--model")
    expect(c.streamingRunArgs!(INPUT)).not.toContain("--model")
    expect(c.routineModelArgs).toEqual(["--model", "haiku"])
  })

  it("Kiro and Codex ignore a model: their chat argv is byte-identical", () => {
    for (const id of ["kiro", "codex"] as const) {
      const args = AI_EXECUTORS[id].chatArgs!
      expect(args("P", { model: "opus" }), id).toEqual(args("P"))
      expect(args("P", { model: "opus" }), id).not.toContain("--model")
    }
  })
})
