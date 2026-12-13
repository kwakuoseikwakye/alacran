import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { acquireLock, releaseLock } from "@/lib/file-lock"
import { appendTurn, chatLockFile, chatMarksFile, chatMarksLockFile, chatTitle, type ChatRef } from "./conversation"
import { readSelection, saveSelectionImpl, type AgentChoice } from "@/lib/chat-engine/selection"
import type { ChatTurn } from "./thread"
import { readMeta, renameChat, writeMeta, takeReactedSince, toggleReaction, togglePin } from "./meta"

const REF: ChatRef = { companyId: "acme", chatId: "11111111-2222-4333-8444-555555555555" }
const U1 = "00000001-2222-4333-8444-555555555555"
const A1 = "0000000a-2222-4333-8444-555555555555"
const A2 = "0000000b-2222-4333-8444-555555555555"
const C0 = `${A1}#0`
const C1 = `${A1}#1`
let dataDir: string
let deps: { dataDir: string }

const user: ChatTurn = { v: 1, id: U1, role: "user", text: "q", at: "2026-12-11T00:00:00Z" }
const ans = (id: string, text: string, breaks?: number[]): ChatTurn =>
  ({ v: 1, id, role: "assistant", replyTo: U1, status: "finished", text, breaks, sources: [], cards: [], executorId: "claude-code", at: "2026-12-11T00:00:01Z" })

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "alacran-meta-"))
  deps = { dataDir }
  await appendTurn(REF, user, deps)
  await appendTurn(REF, ans(A1, "one\n\ntwo", [5]), deps)
})
afterEach(() => rm(dataDir, { recursive: true, force: true }))

describe("renameChat", () => {
  it("stores a cleaned title that the sidebar reads, keeps reactions, and an empty title goes back to the first message", async () => {
    await toggleReaction(REF, C0, "👍", deps)
    expect(await renameChat(REF, "  Launch   plan  ", deps)).toMatchObject({ ok: true, message: "Chat renamed." })
    expect(await chatTitle(REF, deps)).toBe("Launch plan")
    expect((await readMeta(REF, deps)).reactions[C0]).toEqual(["👍"])
    expect((await renameChat(REF, "x".repeat(200), deps)).ok).toBe(true)
    expect(await chatTitle(REF, deps)).toHaveLength(60)
    expect(await renameChat(REF, "   ", deps)).toMatchObject({ ok: true, message: "Chat name reset." })
    expect(await chatTitle(REF, deps)).toBe("q")
  })

  it("refuses hidden characters, a chat that isn't there and a malformed id", async () => {
    expect((await renameChat(REF, "a\u202Eb", deps)).ok).toBe(false)
    expect((await renameChat({ ...REF, chatId: "99999999-2222-4333-8444-555555555555" }, "x", deps)).ok).toBe(false)
    expect((await renameChat({ ...REF, chatId: "../x" }, "x", deps)).ok).toBe(false)
    expect(await chatTitle(REF, deps)).toBe("q")
  })
})

describe("chat meta", () => {
  it("toggleReaction adds, then removes; reactedSince follows", async () => {
    let r = await toggleReaction(REF, C0, "👍", deps)
    expect(r.ok).toBe(true)
    expect(r.meta!.reactions[C0]).toEqual(["👍"])
    expect(r.meta!.reactedSince).toHaveLength(1)
    r = await toggleReaction(REF, C0, "👍", deps)
    expect(r.meta!.reactions[C0]).toBeUndefined()
    expect(r.meta!.reactedSince).toHaveLength(0)
    expect((await togglePin(REF, C1, deps)).meta!.pins).toEqual([C1])
    expect((await togglePin(REF, C1, deps)).meta!.pins).toEqual([])
  })

  it("refuses unknown emoji, malformed ids and cards not in the chat", async () => {
    expect((await toggleReaction(REF, C0, "💩", deps)).ok).toBe(false)
    expect((await toggleReaction(REF, "nope", "👍", deps)).ok).toBe(false)
    expect((await toggleReaction(REF, `${A1}#2`, "👍", deps)).ok).toBe(false)
    expect((await toggleReaction(REF, `${A2}#0`, "👍", deps)).ok).toBe(false)
  })

  it("succeeds while the chat lock is held", async () => {
    expect(await acquireLock(chatLockFile(REF, deps))).toBe(true)
    expect((await toggleReaction(REF, C0, "🎉", deps)).ok).toBe(true)
    await releaseLock(chatLockFile(REF, deps))
  })

  it("two marks at once both land", async () => {
    await Promise.all([toggleReaction(REF, C0, "👍", deps), toggleReaction(REF, C1, "❤️", deps)])
    const m = await readMeta(REF, deps)
    expect(Object.keys(m.reactions).sort()).toEqual([C0, C1])
  })

  it("retries the meta lock briefly, then refuses with a sentence", async () => {
    await acquireLock(chatMarksLockFile(REF, deps))
    const t = Date.now()
    const r = await toggleReaction(REF, C0, "👍", deps)
    expect(r.ok).toBe(false)
    expect(r.message).toBeTruthy()
    expect(Date.now() - t).toBeLessThan(1500)
    await releaseLock(chatMarksLockFile(REF, deps))
  })

  it("the write is atomic: a failed rename leaves no partial file", async () => {
    const r = await toggleReaction(REF, C0, "👍", { ...deps, rename: async () => { throw new Error("boom") } })
    expect(r.ok).toBe(false)
    expect((await readdir(path.dirname(chatMarksFile(REF, deps)))).filter((n) => n.includes(".marks"))).toEqual([])
  })

  it("takeReactedSince returns the entries still on and clears them", async () => {
    await toggleReaction(REF, C0, "👍", deps)
    await toggleReaction(REF, C1, "🙏", deps)
    await toggleReaction(REF, C1, "🙏", deps)
    expect(await takeReactedSince(REF, deps)).toEqual([{ cardId: C0, emoji: "👍" }])
    expect(await takeReactedSince(REF, deps)).toEqual([])
    expect((await readMeta(REF, deps)).reactions[C0]).toEqual(["👍"])
  })

  it("marks on a replaced answer are dropped on the next write", async () => {
    await toggleReaction(REF, C0, "👍", deps)
    await togglePin(REF, C0, deps)
    await appendTurn(REF, ans(A2, "fresh"), deps)
    const r = await toggleReaction(REF, `${A2}#0`, "👀", deps)
    expect(r.meta!.reactions).toEqual({ [`${A2}#0`]: ["👀"] })
    expect(r.meta!.pins).toEqual([])
    expect(r.meta!.reactedSince.map((e) => e.cardId)).toEqual([`${A2}#0`])
  })
})

describe("chat meta title", () => {
  it("a reaction toggle keeps a stored title", async () => {
    await writeMeta(REF, { v: 1, title: "Kept", reactions: {}, pins: [], reactedSince: [] }, deps)
    await toggleReaction(REF, C0, "👍", deps)
    expect((await readMeta(REF, deps)).title).toBe("Kept")
  })
})

// The chat's AI choice (selection.ts) has its own file beside the marks; neither side may rewrite the other.
describe("marks and the chat's AI choice", () => {
  const CATALOG: AgentChoice[] = [{ agentId: "claude-code", label: "Claude Code", version: null, levels: ["ask", "auto-edits"], models: [{ id: "opus", label: "Opus", efforts: [], suggested: true, supportsAuto: true }] }]
  const agents = async () => [{ id: "acme" }]

  it("a reaction keeps a chat set to Ask", async () => {
    expect((await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat", { ...deps, agents })).ok).toBe(true)
    expect((await toggleReaction(REF, C0, "👍", deps)).ok).toBe(true)
    expect(await readSelection(REF, CATALOG, deps)).toMatchObject({ source: "chat", selection: { level: "ask" } })
  })

  it("saving a choice keeps the reactions", async () => {
    await toggleReaction(REF, C0, "👍", deps)
    await saveSelectionImpl(REF, { agentId: "claude-code", model: "opus", level: "ask" }, "chat", { ...deps, agents })
    expect((await readMeta(REF, deps)).reactions[C0]).toEqual(["👍"])
  })
})
