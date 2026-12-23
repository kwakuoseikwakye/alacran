import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { chatFile } from "@/lib/chat/conversation"
import { companyLevel, readSelection, resolveSelection, saveSelectionImpl, VERIFIED_LEVELS, type AgentChoice } from "./selection"

const CLAUDE: AgentChoice = {
  agentId: "claude-code",
  label: "Claude Code",
  version: "2.1.341",
  levels: ["ask"],
  models: [
    { id: "opus", label: "Opus 5.5", efforts: ["low", "medium", "high", "xhigh", "max"], suggested: true, supportsAuto: true },
    { id: "sonnet", label: "Sonnet 5.5", efforts: ["low", "high"], suggested: true, supportsAuto: true },
    { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5", efforts: [], suggested: false, supportsAuto: false },
  ],
}
const OTHER: AgentChoice = { agentId: "other-agent", label: "Other", version: null, levels: ["ask", "auto-edits"], models: [{ id: "m1", label: "M1", efforts: [], suggested: true, supportsAuto: false }] }
const REF = { companyId: "acme", chatId: "cccccccc-2222-4333-8444-555555555555" }

let dataDir: string
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-selection-"))
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})
const agents = async () => [{ id: "acme" }]

// v99: a guard outlives the configuration that makes it unreachable. This one array is what keeps the floors the
// higher levels still lack out of reach, so widening it fails here first.
describe("VERIFIED_LEVELS", () => {
  it("offers Full access and Auto on every agent, and Ask on Claude Code and Antigravity", () => {
    expect(
      VERIFIED_LEVELS,
      "Auto (`auto-edits`) is Claude Code's own auto mode, like the owner's Terminal (2026-12-12): the floors, protected config and " +
        "memory-after-outside-text still hold in decide(). Full access asks nothing (owner, 2026-12-23). Before Approve for me is added, its live check must pass."
    ).toEqual({ "claude-code": ["ask", "auto-edits", "full-access"], codex: ["auto-edits", "full-access"], "google-antigravity": ["ask", "auto-edits", "full-access"] })
  })
})

describe("resolveSelection", () => {
  it("a removed model falls back to the first suggested at high", () => {
    expect(resolveSelection({ agentId: "claude-code", model: "gone", effort: "max", level: "ask" }, [CLAUDE])).toEqual({ agentId: "claude-code", model: "opus", effort: "max", level: "ask" })
    expect(resolveSelection({ agentId: "claude-code", model: "gone" }, [CLAUDE])).toEqual({ agentId: "claude-code", model: "opus", effort: "high", level: "ask" })
  })

  it("an uninstalled agent falls back to the first catalog", () => {
    expect(resolveSelection({ agentId: "antigravity", model: "x", level: "ask" }, [CLAUDE, OTHER])).toMatchObject({ agentId: "claude-code", model: "opus" })
  })

  it("an unverified level falls back to ask", () => {
    expect(resolveSelection({ agentId: "claude-code", model: "opus", level: "full-access" }, [CLAUDE])?.level).toBe("ask")
    expect(resolveSelection({ agentId: "other-agent", model: "m1", level: "auto-edits" }, [CLAUDE, OTHER])?.level).toBe("auto-edits")
  })

  it("a Codex choice saved before its levels were grouped keeps its model and its level", () => {
    const CODEX: AgentChoice = { agentId: "codex", label: "Codex CLI", version: null, levels: ["auto-edits"], models: [{ id: "gpt-5.6-luna", label: "5.6 Luna", efforts: ["low", "high"], suggested: true, supportsAuto: true }, { id: "gpt-6-luna", label: "6 Luna", efforts: ["low", "medium", "high"], suggested: true, supportsAuto: true }] }
    expect(resolveSelection({ agentId: "codex", model: "gpt-6-luna[low]", level: "auto-edits" }, [CODEX])).toEqual({ agentId: "codex", model: "gpt-6-luna", effort: "low", level: "auto-edits" })
  })

  it("a model with no efforts drops effort", () => {
    expect(resolveSelection({ agentId: "claude-code", model: "claude-haiku-4-5-20251001", effort: "high" }, [CLAUDE])).toEqual({ agentId: "claude-code", model: "claude-haiku-4-5-20251001", level: "ask" })
  })

  it("nothing installed is null", () => {
    expect(resolveSelection(null, [])).toBeNull()
  })
})

describe("readSelection and saveSelectionImpl", () => {
  it("chat choice wins over company default; company default wins over fallback", async () => {
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toEqual({ selection: { agentId: "claude-code", model: "opus", effort: "high", level: "ask" }, source: "fallback" })
    await writeFile(path.join(dataDir, "chat-models.json"), JSON.stringify({ acme: "sonnet" }))
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toMatchObject({ selection: { model: "sonnet" }, source: "company" })
    expect(await saveSelectionImpl({ ...REF, chatId: "dddddddd-2222-4333-8444-555555555555" }, { agentId: "claude-code", model: "opus", effort: "low", level: "ask" }, "chat+company", { dataDir, agents })).toEqual({ ok: true })
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toMatchObject({ selection: { model: "opus", effort: "low" }, source: "company" })
    expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "sonnet", effort: "high", level: "ask" }, "chat", { dataDir, agents })).toEqual({ ok: true })
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toMatchObject({ selection: { model: "sonnet", effort: "high" }, source: "chat" })
  })

  it("saving chat+company never touches ai-executors.json", async () => {
    const file = path.join(dataDir, "ai-executors.json")
    await writeFile(file, '{"acme":"claude-code"}')
    const before = await readFile(file)
    expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat+company", { dataDir, agents })).toEqual({ ok: true })
    expect(await readFile(file)).toEqual(before)
  })

  it("an unreadable meta file reads as no choice, never throws", async () => {
    const meta = chatFile(REF, { dataDir }).replace(/\.jsonl$/, ".meta.json")
    await mkdir(path.dirname(meta), { recursive: true })
    await writeFile(meta, "{not json")
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toMatchObject({ source: "fallback" })
  })

  it("refuses an unverified level, an unknown agent, a flag-shaped model and an unknown company", async () => {
    expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "approve-for-me" }, "chat", { dataDir, agents })).toEqual({ ok: false, message: "That approval level isn't available for this AI yet." })
    expect((await saveSelectionImpl(REF, { agentId: "nope", model: "opus", level: "ask" }, "chat", { dataDir, agents })).ok).toBe(false)
    expect((await saveSelectionImpl(REF, { agentId: "claude-code", model: "--dangerously-skip-permissions", level: "ask" }, "chat", { dataDir, agents })).ok).toBe(false)
    expect(await saveSelectionImpl({ ...REF, companyId: "ghost" }, { agentId: "claude-code", model: "opus", level: "ask" }, "chat", { dataDir, agents })).toEqual({ ok: false, message: "I can't find that company." })
  })
})

describe("Full access is the default (2026-12-23)", () => {
  const FULL: AgentChoice = { ...CLAUDE, levels: ["ask", "auto-edits", "full-access"] }
  it("a chat nobody chose a level for runs at Full access", async () => {
    expect(await readSelection(REF, [FULL], { dataDir })).toMatchObject({ selection: { level: "full-access" }, source: "fallback" })
  })
  it("an Auto stored before it was the default's choice moves to Full access; an Auto chosen now is kept", async () => {
    const meta = chatFile(REF, { dataDir }).replace(/\.jsonl$/, ".meta.json")
    await mkdir(path.dirname(meta), { recursive: true })
    await writeFile(meta, JSON.stringify({ v: 1, selection: { agentId: "claude-code", model: "opus", level: "auto-edits" } }))
    expect(await readSelection(REF, [FULL], { dataDir })).toMatchObject({ selection: { model: "opus", level: "full-access" }, source: "chat" })
    expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "auto-edits" }, "chat", { dataDir, agents })).toEqual({ ok: true })
    expect(await readSelection(REF, [FULL], { dataDir })).toMatchObject({ selection: { level: "auto-edits" }, source: "chat" })
  })
})

describe("an agent without Full access defaults to Auto", () => {
  const AUTO: AgentChoice = { ...CLAUDE, levels: ["ask", "auto-edits"] }
  it("a chat nobody chose a level for runs at Auto-accept edits", async () => {
    expect(resolveSelection(null, [AUTO])?.level).toBe("auto-edits")
    expect(await readSelection(REF, [AUTO], { dataDir })).toMatchObject({ selection: { level: "auto-edits" }, source: "fallback" })
  })
  it("an Ask stored before 1.2 was never a choice, so it takes the default", async () => {
    const meta = chatFile(REF, { dataDir }).replace(/\.jsonl$/, ".meta.json")
    await mkdir(path.dirname(meta), { recursive: true })
    await writeFile(meta, JSON.stringify({ v: 1, selection: { agentId: "claude-code", model: "opus", level: "ask" } }))
    expect(await readSelection(REF, [AUTO], { dataDir })).toMatchObject({ selection: { model: "opus", level: "auto-edits" }, source: "chat" })
  })
  it("an Ask chosen now is kept, for the chat and as the company default", async () => {
    expect(await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat+company", { dataDir, agents })).toEqual({ ok: true })
    expect(await readSelection(REF, [AUTO], { dataDir })).toMatchObject({ selection: { level: "ask" }, source: "chat" })
    const other = { ...REF, chatId: "eeeeeeee-2222-4333-8444-555555555555" }
    expect(await readSelection(other, [AUTO], { dataDir })).toMatchObject({ selection: { level: "ask" }, source: "company" })
  })
})

describe("following the company's default", () => {
  it("\"default\" drops the chat's own choice, so the chat reads the company's default again", async () => {
    const opus = { agentId: "claude-code", model: "opus", effort: "high", level: "ask" as const }
    const sonnet = { agentId: "claude-code", model: "sonnet", effort: "low", level: "ask" as const }
    expect(await saveSelectionImpl(REF, opus, "chat+company", { dataDir, agents })).toEqual({ ok: true })
    expect(await saveSelectionImpl(REF, sonnet, "chat", { dataDir, agents })).toEqual({ ok: true })
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toEqual({ selection: sonnet, source: "chat" })
    expect(await saveSelectionImpl(REF, null, "default", { dataDir, agents })).toEqual({ ok: true })
    expect(await readSelection(REF, [CLAUDE], { dataDir })).toEqual({ selection: opus, source: "company" })
    // Twice is fine, and an unknown company is refused.
    expect(await saveSelectionImpl(REF, null, "default", { dataDir, agents })).toEqual({ ok: true })
    expect(await saveSelectionImpl({ ...REF, companyId: "ghost" }, null, "default", { dataDir, agents })).toEqual({ ok: false, message: "I can't find that company." })
  })
})

describe("readSelection: Claude Code's default mode", () => {
  const claude: AgentChoice = { ...CLAUDE, levels: ["ask", "auto-edits"] }
  const read = (level: "ask" | "auto-edits" | null) => async () => level
  it("with no chat or company choice, the level follows Claude Code's default mode", async () => {
    const r = await readSelection(REF, [claude], { dataDir, rootPath: "/co", readClaudeDefaultLevel: read("ask") })
    expect(r?.source).toBe("fallback")
    expect(r?.selection.level).toBe("ask")
  })
  it("a chat's own choice and the company default still win over it", async () => {
    await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "auto-edits" }, "chat+company", { dataDir, agents })
    const r = await readSelection(REF, [claude], { dataDir, rootPath: "/co", readClaudeDefaultLevel: read("ask") })
    expect(r?.source).toBe("chat")
    expect(r?.selection.level).toBe("auto-edits")
    const other = { companyId: "acme", chatId: "dddddddd-2222-4333-8444-555555555555" }
    const c = await readSelection(other, [claude], { dataDir, rootPath: "/co", readClaudeDefaultLevel: read("ask") })
    expect(c?.source).toBe("company")
    expect(c?.selection.level).toBe("auto-edits")
  })
  it("no rootPath given: unchanged (DEFAULT_LEVEL)", async () => {
    const r = await readSelection(REF, [claude], { dataDir, readClaudeDefaultLevel: read("ask") })
    expect(r?.selection.level).toBe("auto-edits")
  })
  it("a mapped level the agent doesn't offer is ignored", async () => {
    const r = await readSelection(REF, [CLAUDE], { dataDir, rootPath: "/co", readClaudeDefaultLevel: read("auto-edits") })
    expect(r?.selection.level).toBe("ask")
  })
  it("only applies when the fallback agent is Claude Code", async () => {
    const r = await readSelection(REF, [OTHER, claude], { dataDir, rootPath: "/co", readClaudeDefaultLevel: read("ask") })
    expect(r?.selection.agentId).toBe("other-agent")
    expect(r?.selection.level).toBe("auto-edits")
  })
})

// Reviews belong to the company, so whether a finished run's diff saves itself follows the level a chat with nothing
// saved would run at. Same two calls as readSelection, so the two can't drift.
describe("companyLevel", () => {
  const offered: AgentChoice = { ...CLAUDE, levels: VERIFIED_LEVELS["claude-code"] }
  const same = async (readClaudeDefaultLevel: () => Promise<"ask" | "auto-edits" | null>) => {
    const deps = { dataDir, rootPath: "/co", readClaudeDefaultLevel }
    expect(await companyLevel("acme", "/co", deps)).toBe((await readSelection(REF, [offered], deps))!.selection.level)
  }
  it("equals a fresh chat's level: fallback, Claude Code's default mode, and the company default", async () => {
    await same(async () => null)
    expect(await companyLevel("acme", "/co", { dataDir, readClaudeDefaultLevel: async () => null })).toBe("full-access")
    await same(async () => "ask")
    expect(await companyLevel("acme", "/co", { dataDir, readClaudeDefaultLevel: async () => "ask" })).toBe("ask")
    await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat+company", { dataDir, agents })
    const other = { ...REF, chatId: "ffffffff-2222-4333-8444-555555555555" }
    expect(await companyLevel("acme", "/co", { dataDir, readClaudeDefaultLevel: async () => "auto-edits" })).toBe((await readSelection(other, [offered], { dataDir, rootPath: "/co", readClaudeDefaultLevel: async () => "auto-edits" }))!.selection.level)
    expect(await companyLevel("acme", "/co", { dataDir, readClaudeDefaultLevel: async () => "auto-edits" })).toBe("ask")
  })
  it("never throws: a broken reader means Ask", async () => {
    expect(await companyLevel("acme", "/co", { dataDir, readClaudeDefaultLevel: async () => { throw new Error("x") } })).toBe("ask")
  })
})
